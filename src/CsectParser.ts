import * as vscode from 'vscode';
import { getInstruction } from './suppportedInstructions';  //Obtain the instructions that are supported.
import {    //Import the objects from ParserInterfaces
    Instruction,
    InstructionSpec,
    CodeLine,
    Operand,
    OperandType,
    UsingEntry,
    DSinterface,
    LiteralEntry
} from '././ParserInterfaces';
import IMachineState, { RegisterName } from './IMachineState'; //Import the registers and their names.
import { asciiToEbcdic } from './Ebcdic';
import { dsect_parser } from './DsectParser';
import { packDecimal } from './Packed';

// Statements that don't generate anything and so never advance the location counter - assembler
// directives, listing controls, and the macros this interpreter treats as inert. Everything NOT in
// here either encodes a machine instruction (advancing by its format's byte length) or reserves
// storage (DS/DC, advancing by the data's own size).
const NO_CODE_DIRECTIVES = new Set([
    'CSECT', 'START', 'DSECT', 'USING', 'DROP', 'EQU', 'AMODE', 'RMODE',
    'DCBD', 'LTORG', 'END', 'TITLE', 'YREGS', 'SPACE', 'EJECT', 'PRINT',
    'ICTL', 'ISEQ', 'PUNCH', 'REPRO',
]);

// A literal (`=F'0'`, `=C'Hello'`, `=X'00FF'`, ...) as written in the source. Real HLASM doesn't
// treat these as immediate values at all: it collects them, emits each distinct one ONCE as a
// constant in a literal pool, and rewrites every reference into an ordinary base-displacement
// address pointing at it. Matched with `CL\d+` ahead of bare `C` so an explicit-length character
// literal isn't mistaken for a zero-length one followed by junk.
const LITERAL_PATTERN = /=(?:CL\d+|C|X|B|F|H|P)'[^']*'/;
const LITERAL_SCAN = new RegExp(LITERAL_PATTERN.source, 'g');

// Assembles one literal into the bytes a real assembler would emit for it. Returns null for a form
// that isn't modeled, which leaves the reference to fall back to its old immediate-value handling
// rather than silently resolving to the wrong address.
function encodeLiteral(text: string): number[] | null {
    const match = text.match(/^=(CL\d+|C|X|B|F|H|P)'([^']*)'$/);
    if (!match) return null;
    const [, type, value] = match;

    if (type.startsWith('CL')) {
        // Explicit length: blank-padded (or truncated) to exactly that many bytes, per HLASM -
        // blanks, deliberately not zeros, which is what makes `=CL8'CUSP    '` compare correctly
        // against a blank-padded field.
        const width = parseInt(type.slice(2), 10);
        return Array.from({ length: width }, (_, i) => asciiToEbcdic(value.codePointAt(i) ?? 0x20));
    }
    if (type === 'C') {
        // Character data is held in memory as EBCDIC, same as every other byte this interpreter
        // stores (see Ebcdic.ts) - the panels decode it back for display.
        return [...value].map(ch => asciiToEbcdic(ch.codePointAt(0)!));
    }
    if (type === 'X') {
        const hex = value.length % 2 ? '0' + value : value;
        const bytes: number[] = [];
        for (let i = 0; i < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
        return bytes.length ? bytes : null;
    }
    if (type === 'B') {
        const bits = value.padStart(Math.ceil(value.length / 8) * 8, '0');
        const bytes: number[] = [];
        for (let i = 0; i < bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
        return bytes.length ? bytes : null;
    }
    if (type === 'F' || type === 'H') {
        const width = type === 'F' ? 4 : 2;
        const parsed = parseInt(value, 10);
        if (Number.isNaN(parsed)) return null;
        // Two's complement in the constant's own width, big-endian - exactly how readFullword and
        // readHalfword will interpret these bytes back out again.
        let raw = BigInt.asUintN(width * 8, BigInt(parsed));
        const bytes = new Array<number>(width);
        for (let i = width - 1; i >= 0; i--) { bytes[i] = Number(raw & 0xFFn); raw >>= 8n; }
        return bytes;
    }
    if (type === 'P') {
        const parsed = parseInt(value, 10);
        if (Number.isNaN(parsed)) return null;
        // A packed literal is sized to just fit its own digits plus the sign nibble, which is what
        // HLASM does when no explicit length is given.
        const digits = value.replace('-', '').length;
        return packDecimal(BigInt(parsed), Math.floor(digits / 2) + 1).bytes;
    }
    return null;
}

// What one CSECT's location counter produced for its whole body - the result of the assembler's
// first pass, before any operand can be resolved (a symbol's own address usually isn't known until
// the entire section has been scanned, since data is conventionally declared BELOW the code that
// references it).
export interface CsectLayout {
    // codeSegment line index -> that statement's byte offset within the CSECT. What makes the
    // second pass able to stamp each instruction with a real address without re-deriving (and
    // risking disagreeing about) the counter.
    lineOffsets: Map<number, number>;
    // Symbol name -> its byte offset within the CSECT. Covers BOTH code labels (branch targets,
    // and the target of a `LA reg,LABEL`) and DS/DC storage labels, exactly as one symbol table
    // does in a real assembler - they share one address space, so they share one table.
    labelOffsets: Map<string, number>;
    // This CSECT's own DS/DC storage, offsets already relative to the CSECT's start (i.e. past
    // the code), ready to be addressed through whatever `USING *,reg` establishes.
    selfStorageFields: DSinterface[];
    // Every distinct literal this CSECT references, keyed by its source text, each placed in a
    // literal pool at its LTORG (or at the end of the section if there wasn't one).
    literals: Map<string, LiteralEntry>;
    codeLength: number;
    totalLength: number;
}

// The assembler's FIRST PASS over one CSECT: walk every statement in order, advancing a location
// counter, and record where each statement and each label lands. Deliberately needs nothing but
// each line's mnemonic - no operand resolution at all - which is exactly what makes it able to run
// before the second pass, and therefore what lets a reference to a symbol declared later in the
// section (the normal case for storage at the bottom of a CSECT) resolve to a real address.
export function computeCsectLayout(codeSegment: string[]): CsectLayout {
    const lineOffsets = new Map<number, number>();
    const labelOffsets = new Map<string, number>();
    const selfStorageFields: DSinterface[] = [];
    const literals = new Map<string, LiteralEntry>();
    let locationCounter = 0;
    let codeLength = 0;

    // Literals referenced since the last pool was written out. LTORG emits everything accumulated
    // so far and starts a fresh batch, so a module with several LTORGs gets several pools - each
    // holding only the literals used above it, which is what keeps every pool within a 12-bit
    // displacement of the code that references it in real HLASM.
    let pendingLiterals: string[] = [];
    const writeLiteralPool = () => {
        for (const text of pendingLiterals) {
            // Deduplicated across ALL pools, not just within one. Real HLASM would emit a fresh
            // copy in this pool, since the earlier pool's copy may be too far away to reach with a
            // 12-bit displacement - a limit this interpreter doesn't impose, so reusing the one
            // copy is always addressable here and keeps the pool smaller.
            if (literals.has(text)) continue;
            const bytes = encodeLiteral(text);
            if (bytes === null) continue;
            literals.set(text, { text, offset: locationCounter, bytelength: bytes.length, bytes });
            locationCounter += bytes.length;
        }
        pendingLiterals = [];
    };

    for (let i = 0; i < codeSegment.length; i++) {
        const line = codeSegment[i];
        if (!line.trim() || line[0] === '*') continue;
        // Same lenient tokenizer the rest of the parser uses - third token captures the remainder
        // of the line so a quoted DC value keeps its internal spaces (see dsect_parser).
        const tokens = (line.match(/^(\S+)?\s+(\S+)(?:\s+(.+))?/) || []).slice(1);
        const label = tokens[0];
        const instr = tokens[1];
        if (!instr) continue;

        lineOffsets.set(i, locationCounter);
        // A label takes the location counter's CURRENT value - before this statement advances it -
        // whatever kind of statement carries it. That single rule is what makes `MAIN DS 0H` (a
        // zero-length marker) name the instruction that follows it, and `SAVE DS 18F` name its own
        // reserved bytes. EQU is the one exception: `RETURN EQU *` genuinely names this location,
        // but `R1 EQU 1` defines a plain numeric constant that has nothing to do with any address
        // (and is picked up by buildEquates instead) - registering the latter here would turn every
        // `R1` in the module into an address.
        if (label && (instr !== 'EQU' || tokens[2]?.trim() === '*')) {
            labelOffsets.set(label, locationCounter);
        }

        // Note every literal this statement references, to be emitted at the next pool. Scanned
        // over the operand field only (tokens[2] holds the rest of the line), which is the one
        // place a literal can legally appear.
        for (const found of (tokens[2] ?? '').match(LITERAL_SCAN) ?? []) {
            if (!pendingLiterals.includes(found)) pendingLiterals.push(found);
        }

        if (instr === 'LTORG') {
            // LTORG is precisely a "write the literal pool HERE" directive - the one statement
            // whose whole purpose is placing data, even though it generates no code of its own.
            writeLiteralPool();
            continue;
        }

        if (NO_CODE_DIRECTIVES.has(instr)) continue;

        if (instr === 'DS' || instr === 'DC') {
            // Reuse the DSECT field parser for the type/length rules (CL8, XL64, F, H, D, PL...) -
            // a CSECT's own storage declarations follow exactly the same syntax as a DSECT's.
            const field = dsect_parser(line, locationCounter);
            // A zero-length DS (`MAIN DS 0H`, `FIB DS 0H`) reserves nothing - it's purely a
            // location marker naming whatever follows it, virtually always a branch target. It's
            // already in labelOffsets above like any other label; keeping it OUT of the storage
            // field list is what lets it resolve as a code label (which preserves the operand's
            // constStr, and so keeps label-based branches like `J FIB` working) rather than as a
            // base-register-relative data field.
            if (field.Name && !(!field.isDC && field.bytelength === 0)) selfStorageFields.push(field);
            locationCounter += field.bytelength;
            continue;
        }

        // A real machine instruction: advances by however many bytes its format encodes to.
        // `STORAGE` is spelled differently in the source than in the instruction table (where it's
        // registered as STORAGE_OBTAIN, since csectParser reads its OBTAIN/RELEASE keyword operands
        // itself) - mapped here so this pass advances the counter by exactly the length csectParser
        // will then stamp onto the instruction, instead of falling back to the table's default.
        locationCounter += getInstruction(instr === 'STORAGE' ? 'STORAGE_OBTAIN' : instr).format.length;
        // Tracked separately from the running counter so trailing DS/DC storage isn't counted as
        // branchable code - resolveCodeAddress uses this boundary to tell "returned past the last
        // instruction" apart from "branched into the data region".
        codeLength = locationCounter;
    }

    // No LTORG anywhere (or literals used after the last one): HLASM writes whatever is still
    // outstanding as a final pool at the end of the section.
    writeLiteralPool();

    return { lineOffsets, labelOffsets, selfStorageFields, literals, codeLength, totalLength: locationCounter };
}

// Resolves a register operand TOKEN to its numeric index (0-15) the way real HLASM determines a
// register: a plain decimal number (`2`), or a name EQU'd to one (`R1 EQU 1`, then `R1`). There is
// deliberately no special case for a literal `R<n>` form - "R1" is just a symbol like any other,
// and only resolves to a register if something actually equated it to one. Returns null if the
// token doesn't resolve to a valid register at all.
function resolveRegisterToken(token: string, equates: Map<string, number>): number | null {
    if (/^\d+$/.test(token)) {
        const n = parseInt(token, 10);
        if (n >= 0 && n <= 15) return n;
    }
    if (equates.has(token)) {
        const n = equates.get(token)!;
        if (Number.isInteger(n) && n >= 0 && n <= 15) return n;
    }
    return null;
}

// Resolves a D(L,B) length TOKEN to a byte count: a plain number, a plain-numeric EQU (from
// buildEquates), or a DSECT field name. For a field name, an EQU line inside a DSECT (e.g.
// `DSA_LEN EQU *-DSA`) is recorded by dsect_parser as that field's `offset` - the running byte
// count at that point in the DSECT, which is exactly what `*-<DSECT start label>` computes - so
// that's used for an EQUATES-type field; a real data field's own declared length (`bytelength`)
// is used otherwise. Returns null if the token doesn't resolve to a length at all.
function resolveLengthToken(token: string, equates: Map<string, number>, machine: IMachineState): number | null {
    if (/^\d+$/.test(token)) {
        return parseInt(token, 10);
    }
    if (equates.has(token)) {
        return equates.get(token)!;
    }
    for (const dsect of machine.dsectParsed) {
        const field = dsect.find(f => f.Name === token);
        if (field !== undefined) {
            return field.DStype === 'EQUATES' ? field.offset : field.bytelength;
        }
    }
    return null;
}

// Scans for simple `NAME EQU <number>` lines (the form register aliases use, e.g. `R1 EQU 1`) to
// build a symbol table of names to their equated numeric value. Doesn't attempt to evaluate more
// involved EQU expressions (like `LEN EQU *-DSA`) - those aren't register aliases, and this table
// is only ever consulted when an operand needs to resolve to a register number.
function buildEquates(lines: string[]): Map<string, number> {
    const equates = new Map<string, number>();
    const equRegex = /^(?<name>\S+)\s+EQU\s+(?<value>\d+)\b/;
    for (const line of lines) {
        if (line[0] === '*') continue;
        const match = line.match(equRegex);
        if (match?.groups) {
            equates.set(match.groups.name, parseInt(match.groups.value, 10));
            continue;
        }
        // YREGS is a real HLASM system macro (from SYS1.MACLIB) that expands to exactly the
        // register-name equates (R0 EQU 0 ... R15 EQU 15) several demo files already write out
        // by hand at the top of the module - recognized directly here rather than needing a real
        // macro-expansion pass, since producing those equates is all it does for this
        // interpreter's purposes (a naming convenience with no runtime effect of its own).
        const tokens = (line.match(/^(\S+)?\s+(\S+)(?:\s+(.+))?/) || []).slice(1);
        if (tokens[1] === 'YREGS') {
            for (let n = 0; n <= 15; n++) equates.set(`R${n}`, n);
        }
    }
    return equates;
}

// Thin wrapper around resolveRegisterToken that hands back the `R<n>` form the rest of the
// interpreter already works with, used by the USING/DROP handling below (which - unlike normal
// instruction operands - resolves its register directly rather than through parseOperand).
function registerTokenToName(token: string, equates: Map<string, number>): RegisterName | null {
    const n = resolveRegisterToken(token, equates);
    return n === null ? null : (`R${n}` as RegisterName);
}

// Parses one CSECT's own preCode+codeSegment (see AsmViewProvider.interpret_code, which now calls
// this once per discovered CSECT rather than once for the whole file) and returns that CSECT's
// own parsed instructions and equate table, rather than writing machineState.parsedCode/equates
// directly - the caller decides where each CSECT's result goes. USING/DROP side effects (base
// register writes via loadDSECTOffset) still apply straight to machineState, since those are
// meant to establish that CSECT's own addressability on the shared, real register file.
//
// This is the assembler's SECOND PASS: `layout` is the first pass's result (see
// computeCsectLayout) and `loadAddress` is where this CSECT actually got loaded, so every symbol
// resolves to a genuine byte address in the same address space the data lives in.
export function csectParser(preCode: string[], codeSegment: string[], machineState: IMachineState, csectAddresses: Map<string, number> = new Map(), layout: CsectLayout = computeCsectLayout(codeSegment), loadAddress: number = 0): { parsedCode: Instruction[], equates: Map<string, number> } {
    let inError = 0;
    let errorLine = 0;
    let parsedCodeLines: Instruction[] = [];
    let curUsings: UsingEntry[] = [];
    let csectsFound: string[] = [];
    // Real HLASM sees the whole program before generating code, so a register equate is typically
    // declared once at the top (in what ends up as this CSECT's own preCode) and used throughout -
    // scan both halves before parsing any operands.
    let equates = buildEquates([...preCode, ...codeSegment]);
    // op1/op2's catch-all (`-?\w+`) and each typed literal (`=?[FP]'-?\d+'`) allow a leading minus,
    // so signed forms like `LHI R1,-5` or `A R4,=F'-2'` capture as op2 correctly - since op2 is
    // optional, a non-matching literal would otherwise leave it silently undefined instead of
    // failing the match outright. op3 (also optional) is only used by 3-operand instructions like
    // STM - `\d+\(\w+\)` matches a D(B) address (no explicit R prefix needed on the base
    // register, same as parseOperand's own dispReg), falling back to a bare word/DSECT field name.
    // op1's D(L,B) alternative (`\d+\(\w+,\w+\)`) allows a symbolic length (e.g. `0(DSA_LEN,R1)`),
    // not just a numeric one - resolved later via resolveLengthToken. op2's own D(B) alternative
    // (`\d+\(\w+\)`) matches op1/op3's exact same flexibility - it used to require a literal `R`
    // prefix on the base register (`\(R\d+\)`), so a bare-number base like `ST 13,4(15)` fell
    // through to the `-?\w+` catch-all, which (since `\w+` doesn't include parens) only captured
    // "4" and silently dropped "(15)" - the displacement got used as the WHOLE address instead of
    // an offset from R15, corrupting whatever real address 4 happened to collide with. op2's
    // `\d+\(,\w+\)` handles D(,B) with the index omitted (e.g. `4(,R1)`), a common way to write a
    // plain base+displacement address for an RX-format instruction's second operand - checked
    // ahead of the D(B) alternative in the list below, but no ambiguity either way since `\w+`
    // (D(B)'s pattern) can never match a leading comma. op1's `'[^']*'` alternative is WTO's own
    // inline-message form (`WTO 'HELLO, WORLD!'`, real z/OS syntax) - an unprefixed quoted
    // string, unlike every other quoted operand form here which needs a type letter (C/X/B/F/P)
    // right before the quote. The comma inside "HELLO, WORLD!" doesn't get mistaken for the
    // op1/op2 delimiter since `[^']*` consumes everything up to the FIRST closing quote, comma
    // included, before the op2 group ever gets a chance to match.
    // op2's literal alternatives allow an explicit character length (`=CL8'CUSP    '`) and the
    // halfword form (`=H'5'`), and accept lowercase hex - all real HLASM literal syntax that the
    // literal pool now assembles (see LITERAL_PATTERN/encodeLiteral).
    let codeLineRegex = /^(?<label>\S+)?\s+(?<instr>\w+)\s+(?<op1>(?:R\d+|\d+\(\w+,\w+\)|TEXT=\w+|'[^']*'|-?\w+|\*))(?:,(?<op2>(?:R\d+|\d+\(,\w+\)|\d+\(\w+\)|=?CL?\d*['"][^'"]*['"]|=?X'[0-9A-Fa-f]+'|=?B'[01]+'|=?[FH]'-?\d+'|=?P'-?\d+'|-?\w+)))?(?:,(?<op3>\d+\(\w+\)|-?\w+))?/;
    for(let j = 0; j < preCode.length;j++){
        // Loop through code prior to selection to build USING list for highlighted code section
        let thisLine: string = preCode[j];
        if(thisLine[0] === '*'){
            // Skip comments
            continue;
        }
        let parsedStrs = thisLine.match(codeLineRegex);
        if(!parsedStrs){
            // codeLineRegex always requires an operand, but a bare CSECT (labeled or not) never
            // has one - fall back to a lenient tokenizer (third token optional, label optional)
            // just to catch that case, same as the codeSegment loop below.
            let bareTokens = (thisLine.match(/^(\S+)?\s+(\S+)(?:\s+(\S+))?/) || []).slice(1);
            if (bareTokens[1] === 'CSECT' || bareTokens[1] === 'START') {
                csectsFound.push(bareTokens[0] || '');
            }
            continue;
        }
        let parsedGroups = parsedStrs.groups;
        if(!parsedGroups){
            // Didn't match the Regex groups, continue
            continue;
        }
        if(parsedGroups.instr === 'USING'){
            let usingReg = registerTokenToName(parsedGroups.op2, equates);
            if (usingReg === null) {
                inError = 1;
                errorLine = j+1;
                showError(new Error(`Line ${errorLine}: '${parsedGroups.op2}' is not a valid register.`));
                continue;
            }
            // Add this USING to the USING list
            let rc = addUsing(curUsings, parsedGroups.op1, usingReg, csectsFound);
            if(rc === 1){
                //It is a CSECT name, continue
                continue;
            }
            // Should this loadDSECTOffset be removed in future, and require a user to do the LA for it, or do we already do that???
            rc = loadDSECTOffset(parsedGroups.op1, usingReg, machineState);
            if(rc === 1){
                // Store current line in register
                machineState.registers[usingReg] = BigInt(j);

            } else if (rc === -1){
                inError = 1;
                errorLine = j+1;
                showError(new Error(`Line ${errorLine}: No Parsed DSECT ${parsedGroups.op1} found`));
            }
        } else if (parsedGroups.instr === 'DROP') {
            let dropReg = registerTokenToName(parsedGroups.op1, equates);
            if (dropReg !== null) {
                dropUsing(curUsings, dropReg);
            }
        }
    }
    for(let i = 0; i < codeSegment.length;i++){
        let thisLine: string = codeSegment[i];
        if(thisLine[0] === '*'){
            // Skip comments
            continue;
        }
        // Match to see if code line is valid
        let parsedStrs = thisLine.match(codeLineRegex);
        if(!parsedStrs){
            // /^\s*$/ matches a truly empty line too, unlike /\s+/ (which requires at least one
            // whitespace character and misses a zero-length line).
            if(/^\s*$/.test(thisLine)){
                // Parse failed, but line is blank
                console.log("Skipping blank line", i);
                continue;
            }
            // codeLineRegex always requires an operand, but a bare `CSECT` (labeled or not) never
            // has one - it would otherwise show a false "could not parse" error on every load,
            // since a CSECT's own header line is always the first line of its own codeSegment.
            const bareTokens = (thisLine.match(/^(\S+)?\s+(\S+)(?:\s+(\S+))?/) || []).slice(1);
            if (bareTokens[1] === 'CSECT' || bareTokens[1] === 'START') {
                csectsFound.push(bareTokens[0] || '');
                continue;
            }
            if (bareTokens[1] === 'TITLE') {
                // Pure listing directive, no runtime effect - its quoted string operand always
                // starts with a quote character, which never matches codeLineRegex's op1 (hence
                // landing here instead of the main instr-dispatch chain below, where AMODE/RMODE/
                // DCBD are skipped the same way).
                continue;
            }
            if (bareTokens[1] === 'YREGS') {
                // A bare macro call, no operand at all - buildEquates already expanded it into
                // the R0-R15 equates above; nothing left to do with the line itself.
                continue;
            }
            if (bareTokens[1] === 'LTORG') {
                // Marks where the assembler should place pending literal pool constants (the
                // `=C'...'`/`=F'...'` operands used throughout) - this interpreter resolves each
                // literal inline wherever it's referenced instead of pooling them at assembly
                // time, so LTORG itself has nothing left to do at this point.
                continue;
            }
            showError(new Error(`Line ${i+1}: Could not parse '${thisLine.trim()}' as a valid instruction. Skipping this line.`));
            continue;
        }
        let parsedGroups = parsedStrs.groups;
        if(!parsedGroups){
            showError(new Error(`Line ${i+1}: Internal parse error on '${thisLine.trim()}'. Skipping this line.`));
            continue;
        }
        if(parsedGroups.instr === 'CSECT'){
            csectsFound.push(parsedGroups.op1);
            continue;
        } else if (parsedGroups.instr === 'START') {
            // Begins a named CSECT with a starting-address operand this interpreter doesn't model
            // relocation for - findCsectRegions already used the label to carve out this CSECT's
            // boundary, so by the time this line is reached here there's nothing left to do but
            // register the name for USING <name>,<reg> (same as a plain CSECT statement).
            csectsFound.push(parsedGroups.label || '');
            continue;
        } else if (parsedGroups.instr === 'AMODE' || parsedGroups.instr === 'RMODE' || parsedGroups.instr === 'DCBD' || parsedGroups.instr === 'LTORG' || parsedGroups.instr === 'END') {
            // Pure assembler directives, no runtime effect at all - harmless to skip. Every
            // CSECT's own body is now always parsed in full (see AsmViewProvider.interpret_code),
            // so these always show up here rather than sometimes living outside a
            // manually-highlighted selection the way they used to. DCBD (DEVD=DA-style operand)
            // declares a DASD data control block layout for real I/O access - this interpreter
            // has no I/O model at all, so it's just as inert here as AMODE/RMODE. LTORG normally
            // takes no operand at all (see the bareTokens fallback above, which catches a truly
            // bare `LTORG`) - it lands HERE instead whenever it has a trailing inline comment
            // (e.g. `LTORG                  Literal pool`), since codeLineRegex's op1 is
            // mandatory and greedily matches the comment's first word as if it were one. END
            // (with its entry-point operand, e.g. `END HELLO`) is otherwise only ever recognized
            // as a sentinel inside dsect_parser's own DSECT-field scanning - a completely separate
            // pass from this one - so it had no handling at all here despite being the standard
            // last statement of virtually every real HLASM module.
            continue;
        } else if (parsedGroups.instr === 'STORAGE') {
            // Unlike AMODE/RMODE, STORAGE is a real GETMAIN/FREEMAIN macro, not an inert
            // directive - OBTAIN actually allocates memory and returns its address in R1 (real
            // STORAGE OBTAIN convention), so it can't just be skipped or the register it returns
            // the address in would stay stale/zero for every instruction after it. Its
            // LENGTH=(Rn)/ADDR=(Rn) keyword syntax doesn't fit the normal operand tokenizer at
            // all, so it's extracted directly from the raw line here instead.
            if (parsedGroups.op1 === 'OBTAIN') {
                const lengthMatch = thisLine.match(/LENGTH=\((\w+)\)/);
                if (!lengthMatch) {
                    inError = 1;
                    errorLine = i+1;
                    showError(new Error(`Line ${errorLine}: STORAGE OBTAIN requires LENGTH=(register).`));
                    continue;
                }
                const lengthOperand = parseOperand(lengthMatch[1], machineState, curUsings, equates, 'register');
                if (!lengthOperand) {
                    inError = 1;
                    errorLine = i+1;
                    showError(new Error(`Line ${errorLine}: '${lengthMatch[1]}' is not a valid register for STORAGE OBTAIN's LENGTH.`));
                    continue;
                }
                let thisCodeLine: CodeLine = {
                    lineNum: i,
                    label: parsedGroups.label,
                    operation: 'STORAGE_OBTAIN',
                    operands: lengthMatch[1],
                    rawCode: thisLine
                };
                let thisCodeInstr: Instruction = {
                    codeLine: thisCodeLine,
                    spec: getInstruction('STORAGE_OBTAIN'),
                    operands: [lengthOperand],
                    // Its real location, same as any other statement. Left hardcoded at 0 this
                    // would put every STORAGE statement at the CSECT's own entry address, so a
                    // branch to that address could resolve to one of them instead of the first
                    // real instruction (resolveCodeAddress matches on offset).
                    offset: layout.lineOffsets.get(i) ?? 0,
                    bytelength: getInstruction('STORAGE_OBTAIN').format.length
                };
                parsedCodeLines.push(thisCodeInstr);
            }
            // STORAGE RELEASE (FREEMAIN) is a no-op - this interpreter doesn't model memory
            // deallocation at all, so there's nothing for it to actually do.
            continue;
        } else if (parsedGroups.instr === 'USING') {
            let usingReg = registerTokenToName(parsedGroups.op2, equates);
            if (usingReg === null) {
                inError = 1;
                errorLine = i+1;
                showError(new Error(`Line ${errorLine}: '${parsedGroups.op2}' is not a valid register.`));
                continue;
            }
            // `USING *,reg` promises that `reg` holds the address of THIS point in the code - the
            // location counter's value right here (USING itself generates nothing, so it hasn't
            // advanced). Recording that offset is what lets a symbol reference below encode as a
            // real displacement from the register, the same arithmetic a real assembler does.
            let rc = addUsing(curUsings, parsedGroups.op1, usingReg, csectsFound, layout.lineOffsets.get(i) ?? 0);
            if(rc === 1){
                //It is a CSECT name, continue
                continue;
            }
            rc = loadDSECTOffset(parsedGroups.op1, usingReg, machineState);
            if (rc === -1){
                inError = 1;
                errorLine = i+1;
                showError(new Error(`Line ${errorLine}: No Parsed DSECT ${parsedGroups.op1} found`));
            }
            continue;
        } else if (parsedGroups.instr === 'DROP') {
            let dropReg = registerTokenToName(parsedGroups.op1, equates);
            if (dropReg !== null) {
                dropUsing(curUsings, dropReg);
            }
            continue;
        }
        let currOperandCount = 0;
        if(parsedGroups.op1){
            currOperandCount++;
        }
        if(parsedGroups.op2){
            currOperandCount++;
        }
        if(parsedGroups.op3){
            currOperandCount++;
        }
        // Layout of parsed instruction:
        // Label group (If there is one)
        // Instruction group
        // Op1 group
        // Op2 group (If there is one)
        // Op3 group (If there is one - 3-operand instructions only, e.g. STM)
        let thisInstruction: InstructionSpec = getInstruction(parsedGroups.instr);
        if(thisInstruction.mnemonic === ""){
            inError = 1;
            errorLine = i+1;
            showError(new Error(`Unsupported instruction '${parsedGroups.instr}' used on line ${errorLine}.`));
        }
        // Code is valid instruction, now check operands
        if(thisInstruction.format.operandTypes.length !== currOperandCount){
            inError = 1;
            errorLine = i+1;
            showError(new Error(`Instruction '${parsedGroups.instr}' requires ${thisInstruction.format.operandTypes.length} operands, but ${currOperandCount} were used.`));
            continue;
        }
        const symbols: SymbolContext = { layout, loadAddress };
        let op1 = parseOperand(parsedGroups.op1, machineState, curUsings, equates, thisInstruction.format.operandTypes[0], csectAddresses, symbols); //Obtains the parsed operand
        let op2 = parseOperand(parsedGroups.op2, machineState, curUsings, equates, thisInstruction.format.operandTypes[1], csectAddresses, symbols);
        let op3 = parseOperand(parsedGroups.op3, machineState, curUsings, equates, thisInstruction.format.operandTypes[2], csectAddresses, symbols);

        if (!op1) {
            showError(new Error(`BAD OPERAND 1: ${parsedGroups.op1}`));
            continue;
        }
        let codeOperands: Operand[];
        let operandString: string = "";
        if(thisInstruction.format.operandTypes.length > 2){
            if(!op2){
                showError(new Error(`BAD OPERAND 2: ${parsedGroups.op2}`));
                continue;
            }
            if(!op3){
                showError(new Error(`BAD OPERAND 3: ${parsedGroups.op3}`));
                continue;
            }
            codeOperands = [
                op1,
                op2,
                op3
            ];
            operandString = parsedGroups.op1+" "+parsedGroups.op2+" "+parsedGroups.op3;
        }
        else if(thisInstruction.format.operandTypes.length > 1){
            if(!op2){
                showError(new Error(`BAD OPERAND 2: ${parsedGroups.op2}`));
                continue;
            }
            codeOperands = [
                op1,
                op2
            ];
            operandString = parsedGroups.op1+" "+parsedGroups.op2;
        }
        else{
            codeOperands = [
                op1
            ];
            operandString = parsedGroups.op1;
        }
        let thisCodeLine: CodeLine = {
            lineNum: i,
            label: parsedGroups.label,
            operation: parsedGroups.instr,
            operands: operandString,
            rawCode: thisLine
        };
        let thisCodeInstr: Instruction = {
            codeLine: thisCodeLine,
            spec: thisInstruction,
            operands: codeOperands,
            // The real byte offset the first pass's location counter assigned this statement -
            // added to the CSECT's load address, this IS the instruction's address (see
            // IMachineState.instructionAddress/resolveCodeAddress, which branch resolution uses to
            // map register-held addresses back to an instruction).
            offset: layout.lineOffsets.get(i) ?? 0,
            bytelength: thisInstruction.format.length
        };
        parsedCodeLines.push(thisCodeInstr);
    }
    if(inError === 1){
        //TODO: Rework to get better error message output
        showError(new Error("Errors found in code. Affected lines were skipped."));
    }
    return { parsedCode: parsedCodeLines, equates };
}

// What the enclosing CSECT's own first pass worked out - needed to turn a bare symbol into a real
// address (see the dsectVal handling below).
interface SymbolContext {
    layout: CsectLayout;
    loadAddress: number;
}

// Forms the base-register + displacement pair a real assembler would encode for something sitting
// at CSECT-relative `offset` - a field in the CSECT's own storage, or a constant in its literal
// pool. The active `USING` recorded which register the programmer promised would hold the address
// of the USING's own location, so the displacement is just how far past that point this sits; at
// runtime baseDisplacement() adds the register back and the two halves cancel to the real address.
function csectRelativeAddress(offset: number, curUsings: UsingEntry[], symbols?: SymbolContext): { baseReg: RegisterName, displacement: number } {
    const selfUsing = curUsings.find(entry => entry.dsectName === '*');
    if (selfUsing !== undefined) {
        return { baseReg: selfUsing.usingReg, displacement: offset - (selfUsing.baseOffset ?? 0) };
    }
    // No USING covering the CSECT itself. Real HLASM rejects the reference outright ("no active
    // USING"), but the absolute address is known regardless, so resolving it directly keeps a
    // module that never established a base register running instead of failing to assemble.
    return { baseReg: 'R0' as RegisterName, displacement: (symbols?.loadAddress ?? 0) + offset };
}

function parseOperand(operand: string, machine: IMachineState, curUsings: UsingEntry[], equates: Map<string, number>, expectedType?: OperandType, csectAddresses: Map<string, number> = new Map(), symbols?: SymbolContext): Operand | null {
    if(!operand) return null;

    // When the instruction's format says this operand IS a register, resolve it as one directly -
    // this is how real HLASM decides an operand is a register (from the instruction itself, not
    // from the operand text needing a special "R" prefix). Covers a plain number (`LR 1,2`), a
    // name EQU'd to one (`LR BASEREG,2`), and the literal `R<n>` form some code still uses.
    if (expectedType === 'register') {
        const regNum = resolveRegisterToken(operand.trim(), equates);
        if (regNum === null) return null;
        return {
            operandStr: operand,
            operandType: 'register',
            baseReg: `R${regNum}` as RegisterName,
            indexReg: 'R0',
            displacement: 0,
            length: 0,
            immediate: 0,
            mask: 0
        };
    }

    // A literal (`=F'0'`, `=C'Hello'`, `=CL8'CUSP    '`, ...). Real HLASM assembles these into a
    // literal pool and addresses them like any other storage, which is what this resolves to now -
    // so a storage-to-storage instruction (CLC, CP, PACK, or A/S/M/D reading a fullword) genuinely
    // reads the constant out of memory instead of needing its own special case for it. Only
    // literals the pool actually assembled take this path; an unmodelled form falls through to the
    // immediate-value handling further down, exactly as before.
    const literalRef = operand.match(LITERAL_PATTERN);
    const pooled = literalRef && symbols ? symbols.layout.literals.get(literalRef[0]) : undefined;
    if (literalRef && pooled) {
        const { baseReg, displacement } = csectRelativeAddress(pooled.offset, curUsings, symbols);
        return {
            operandStr: operand,
            // Character literals keep `inline-const-str` (and their text) as well as their real
            // address. MVC deliberately still copies from the text: its length comes from the
            // TARGET field, so a short literal would otherwise drag in whatever bytes happen to
            // follow it in the pool - which is what real hardware does, but is essentially never
            // what the programmer meant, and would turn a WTO message into trailing garbage.
            operandType: literalRef[0].startsWith('=C') ? 'inline-const-str' : 'base-displacement-length',
            constStr: literalRef[0].startsWith('=C') ? literalRef[0].replace(/^=CL?\d*'|'$/g, '') : undefined,
            baseReg,
            indexReg: 'R0',
            displacement,
            length: pooled.bytelength,
            // Deliberately 0: baseDisplacement() sums displacement AND immediate, so leaving the
            // constant's value here too would corrupt the address it computes.
            immediate: 0,
            mask: 0
        };
    }

    // Need to validate each operand is valid
    let regRegex = /^(?<reg>R\d+)/;
    // The base register inside D(B) / D(L,B) addressing is captured generically here (not
    // restricted to literal R<n>) so it can equally be a plain number or an EQU'd name - resolved
    // via resolveRegisterToken below, same as a direct register operand. The length is captured
    // generically too (not just digits), so a symbolic length like `0(DSA_LEN,R1)` matches -
    // resolved via resolveLengthToken below.
    let mvcRegex = /^(?<displace>\d+)\((?<length>\w+),(?<reg>\w+)\)/;
    let dispReg = /^(?<displace>\d+)\((?<reg>\w+)\)/;
    // D(,B) - the index/length field left empty (e.g. `4(,R1)`), a common way to write a plain
    // base+displacement address. Without this, neither mvcRegex nor dispReg matches at all (both
    // require a non-empty first field), so it fell through to immediateVal and only "4" got used,
    // silently dropping the base register entirely.
    let dispRegNoIndex = /^(?<displace>\d+)\(,(?<reg>\w+)\)/;
    let inlineConstStr = /^=C["'](?<constStr>[^']+)["']/;
    // WTO's own inline-message form (real z/OS syntax: `WTO 'HELLO, WORLD!'`) - an unprefixed
    // quoted string, unlike inlineConstStr above which needs a leading `=C`. Reuses the same
    // `constStr` named group so it's picked up by the exact same handling below with no
    // additional branch needed - execute.ts's WTO case just checks operandType for this.
    let wtoInlineStr = /^'(?<constStr>[^']*)'/;
    let inlineConstNum = /^=(?<prefix>[BFXP])'(?<constNum>[^']+)'/;
    let literalCReg = /^C'(?<char>\d+)'/;
    // Allows a leading minus so plain signed immediates (e.g. `AHI R2,-3`) resolve correctly -
    // parseInt already handles the sign once the regex actually captures it.
    let immediateVal = /^(?<immediate>-?\d+)/;
    let wtoDsect = /^TEXT=(?<dsect>\w+)/;
    let dsectVal = /^(?<dsect>\w+)/;
    let regexArr: [RegExp, OperandType][] = [
        [regRegex, "register"],
        [mvcRegex, "base-displacement"],
        [dispRegNoIndex, "base-displacement-length"],
        [dispReg, "base-displacement-length"],
        [inlineConstStr, "inline-const-str"],
        [wtoInlineStr, "inline-const-str"],
        [inlineConstNum, "inline-const-num"],
        [literalCReg, "immediate"],
        [immediateVal, "immediate"],
        [wtoDsect, "base-displacement"],
        [dsectVal, "base-displacement-length"]
    ];
    let operand1;
    let type;

    for(let expression of regexArr){
        operand1 = operand.match(expression[0]);
        type = expression[1];
        if(operand1) break;
    }

    if(!operand1 || !type) return null;
    let info: Operand = {
        operandStr: '',
        operandType: type,
        baseReg: 'R0',
        indexReg: 'R0',
        displacement: 0,  //Needs to be updated
        length: 0,  //Needs to be updated
        immediate: 0,  //Needs to be updated/optional?
        mask: 0
    };

    if (operand1.groups?.constStr) {
        info.baseReg = 'R0' as RegisterName;
        info.constStr = operand1.groups?.constStr; 
    } else if (operand1.groups?.constNum){
        info.baseReg = 'R0' as RegisterName;
        if(operand1.groups?.prefix === "B"){
            // Binary format (Base 2)
            info.immediate = parseInt(operand1.groups?.constNum ?? '0',2);
        } else if (operand1.groups?.prefix === "F"){
            // Fixed point (Base 10)
            info.immediate = parseInt(operand1.groups?.constNum ?? '0',10);
        } else if (operand1.groups?.prefix === "P"){
            // Packed literal, e.g. =P'-45' - value stays a plain signed decimal in `immediate`;
            // execute.ts reads it via BigInt(op.immediate), same as =F'...'.
            info.operandType = 'inline-const-packed';
            info.immediate = parseInt(operand1.groups?.constNum ?? '0',10);
        } else {
            // Hexadecimal (Base 16)
            info.immediate = parseInt(operand1.groups?.constNum ?? '0',16);
        }
    } else if (operand1.groups?.dsect) {
        // do dsect processing
        let name = operand1.groups.dsect;
        // THIS CSECT's own DS/DC storage is checked first, straight from its own first-pass
        // layout: dsectParsed is module-wide (and holds a display copy of every CSECT's
        // self-storage), so an identically-named field in a sibling CSECT could otherwise win.
        const selfField = symbols?.layout.selfStorageFields.find(field => field.Name === name);

        let dsectField = undefined;
        if (selfField === undefined) {
            for(let ind = 0; ind < machine.dsectParsed.length; ind++){
                dsectField = machine.dsectParsed[ind].find(field => field.Name === name);
                if(dsectField !== undefined){
                    break;
                }
            }
        }

        if (selfField !== undefined) {
            // A field in this CSECT's own storage, addressed through `USING *,reg` - now resolved
            // exactly the way a real assembler does it. The USING recorded which register the
            // programmer promised would hold the address of the USING's own location; the
            // displacement is simply how far this field sits past that point. At runtime
            // baseDisplacement() then computes reg + (field - usingBase), and since a preceding
            // `BALR reg,0` really did leave (loadAddress + usingBase) in that register, the two
            // halves cancel to the field's true address. Code and data being one address space is
            // what makes this work - the same reason it works on real hardware.
            const resolved = csectRelativeAddress(selfField.offset, curUsings, symbols);
            info.baseReg = resolved.baseReg;
            info.displacement = resolved.displacement;
            info.length = selfField.bytelength;
        } else if(dsectField === undefined && csectAddresses.has(name)){
            // Another discovered CSECT's own name (e.g. `LA R15,HELPER` / `L R15,=A(HELPER)` in
            // real HLASM) - resolves to that CSECT's real load address, exactly what a link-edit
            // would resolve the address constant to. execute.ts's BR/BASR map it straight back to
            // that CSECT's first instruction via resolveCodeAddress.
            info.baseReg = 'R0' as RegisterName;
            info.displacement = csectAddresses.get(name)!;
        } else if (dsectField === undefined && symbols?.layout.labelOffsets.has(name)) {
            // A label in this CSECT's own code (a branch target, or the operand of a
            // `LA reg,LABEL` taking its address). Resolves to a genuine instruction address now
            // that the first pass assigns one - so `LA R2,CONTINUE` followed by `BALR R14,R2`
            // actually reaches CONTINUE, rather than both operands quietly collapsing to 0 the way
            // they did when a bare label carried no address at all. constStr is still set
            // alongside it, since the label-matching branches (J/JZ/JNZ/BAS) resolve by NAME
            // through jump() rather than by address.
            info.baseReg = 'R0' as RegisterName;
            info.displacement = symbols.loadAddress + symbols.layout.labelOffsets.get(name)!;
            info.constStr = name;
        } else if(dsectField === undefined && equates.has(name)){
            // A plain `NAME EQU <number>` constant used as an operand value - a numeric symbol,
            // not an address, so it needs no base register (same shape as a DSECT EQUATES field).
            info.baseReg = 'R0' as RegisterName;
            info.displacement = equates.get(name)!;
        } else if(dsectField === undefined){
            //May be a JUMP Label, need to store in constStr0
            info.baseReg = 'R0' as RegisterName;
            info.constStr = name;
        } else if (dsectField.DStype === 'EQUATES') {
            // A DSECT-internal EQU (e.g. `DSA_LEN EQU *-DSA`) is a plain numeric constant, not a
            // real base-register-relative field - it doesn't need (and shouldn't require) an
            // active USING to resolve, unlike a genuine DS/DC field below. Keeping baseReg at R0
            // and putting the value in displacement gives the same result through
            // baseDisplacement() without needing a base register at all.
            info.baseReg = 'R0' as RegisterName;
            info.displacement = dsectField.offset;
        } else {
            let reg = findUsing(curUsings, name, machine);
            if(reg === null){
                throw new Error(`No active USING for DSECT ${name}`);
            }
            info.baseReg = reg;
            info.displacement = dsectField.offset;
            info.length = dsectField.bytelength;
        }
    } else {
        // Only regRegex/mvcRegex/dispReg matches capture a `reg` group at all - literalCReg and
        // immediateVal have no base register, so `info.baseReg` just keeps its R0 default for
        // those. When a reg WAS captured, resolve it the same general way a direct register
        // operand is (plain number, EQU'd name, or literal R<n>), failing the whole operand
        // rather than silently falling back to R0 if it doesn't resolve to a real register.
        if (operand1.groups?.reg !== undefined) {
            const regNum = resolveRegisterToken(operand1.groups.reg, equates);
            if (regNum === null) return null;
            info.baseReg = `R${regNum}` as RegisterName;
        }
        info.displacement = parseInt(operand1.groups?.displace ?? '0', 10);
        // Only mvcRegex matches capture a `length` group at all (dispReg/regRegex don't have a
        // length position) - resolved the same way a register token is: fail the whole operand
        // rather than silently defaulting to 0 if a symbolic length doesn't resolve to anything.
        if (operand1.groups?.length !== undefined) {
            const resolvedLength = resolveLengthToken(operand1.groups.length, equates, machine);
            if (resolvedLength === null) return null;
            info.length = resolvedLength;
        } else {
            info.length = 0;
        }
        if (operand1.groups?.char) {
            console.log('Interpreting as char');
            // C'x' is a character constant like =C'...' - needs its EBCDIC value, not ASCII,
            // since e.g. `AHI R6,C'0'` results get stored to memory and later read back as EBCDIC.
            info.immediate = asciiToEbcdic(operand1.groups.char.codePointAt(0)!);
        } else {
            console.log('as integer');
            info.immediate = parseInt(operand1.groups?.immediate ?? '0', 10);
        }
    }

    return info;
}

/**
 * addUsing adds a UsingList entry to the list of active USINGs
 * 
 * @param usingList : Current list of Using's found in code
 * @param dsect     : DSECT name to be added to USING list
 * @param register  : Register used for the USING statement
 * @returns         : Zero, or 1 if it's a CSECT name
 */
function addUsing(usingList: UsingEntry[], dsect: string, register: RegisterName, csects: string[], baseOffset: number = 0){
    let foundIndex = csects.findIndex(ent => ent === dsect);
    if(foundIndex !== -1){
        // `USING <csectname>,reg` names the CSECT's own start, so it establishes addressability
        // over that section exactly like `USING *,reg` written at offset 0 would - the two forms
        // are interchangeable in real HLASM, and this is the one most modules actually use
        // (`LR R12,R15` / `USING MYCSECT,R12` on entry). Recorded under the same '*' key so the
        // CSECT's own storage and literal pool resolve through it either way. Still returns 1 so
        // the caller skips the DSECT lookup - there's no DSECT of this name to find.
        recordUsing(usingList, '*', register, 0);
        return 1;
    }
    recordUsing(usingList, dsect, register, baseOffset);
    return 0;
}

// Adds (or re-points) one USING entry. A repeat USING for the same name REPLACES the earlier one
// rather than stacking behind it - that's what re-establishing addressability on a different
// register means, and findUsing returns the first match, so an appended duplicate would otherwise
// be permanently shadowed by the stale entry it was meant to supersede.
function recordUsing(usingList: UsingEntry[], dsectName: string, register: RegisterName, baseOffset: number) {
    const existing = usingList.findIndex(ent => ent.dsectName === dsectName);
    if (existing !== -1) usingList.splice(existing, 1);
    usingList.push({ dsectName, usingReg: register, baseOffset });
}

/**
 * dropUsing removes a UsingList entry to the list of active USINGs
 * 
 * @param usingList : Current list of Using's found in code
 * @param register  : Register used for the USING statement
 * @returns         : Zero
 */
function dropUsing(usingList: UsingEntry[], register: RegisterName){
    let entry = usingList.findIndex(ent => ent.usingReg === register);
    if(entry === -1){
        console.log(`Using for Register ${register} not found. Skipping...`);
        return 0;
    }
    usingList.splice(entry, 1);
    return 0;
}

/**
 * 
 * @param usingList  : List of active USINGs
 * @param dsectField : DSECT Field we're looking for 
 * @param machine    : Machine state
 * @returns          : Base Register for DSECT or NULL 
 */
function findUsing(usingList: UsingEntry[], dsectField: string, machine: IMachineState): RegisterName | null{
    let fieldEntry = undefined;
    let dsectName: string;
    for(let i = 0; i < machine.dsectParsed.length; i++){
        fieldEntry = machine.dsectParsed[i].find(ent => ent.Name === dsectField);
        if(fieldEntry !== undefined){
            dsectName = machine.dsectParsed[i][0].Name;
            break;
        }
    }
    if(fieldEntry === undefined){
        return null;
    }
    let entry = usingList.find(ent => ent.dsectName === dsectName);
    if(entry === undefined){
        // No USING for that DSECT name
        return null;
    }
    return entry.usingReg;
}

/**
 * loadDSECTOffset will take in a DSECT name and add its offset to the register, if found 
 * 
 * @param dsectName : DSECT name we're looking for the address of
 * @param register  : Register for offset to be put into (From USING statement)
 * @param machine   : Machine state 
 * @returns         : Zero if DSECT is found, -1 if not found, 1 for "Load current line"
 */
function loadDSECTOffset(dsectName: string, register: RegisterName, machine: IMachineState){
    if(dsectName === "*"){
        // `USING *,reg` self-addresses the CSECT's OWN storage - and like every USING on real
        // hardware, it has NO runtime effect whatsoever. It's a pure assembly-time directive
        // telling the assembler how to compute displacements; the register's actual value always
        // comes from a real instruction (typically the `BALR reg,0` immediately above it). The
        // only thing this statement contributes is the base OFFSET recorded by addUsing, which
        // parseOperand then subtracts to form each field's displacement.
        return 0;
    }
    let dsectEntry = undefined;
    let dsectEntryFound = 0;
    for(let i = 0; i < machine.dsectParsed.length; i++){
        dsectEntry = machine.dsectParsed[i].find(ent => (ent.DStype === 'name field' && ent.Name === dsectName));
        if(dsectEntry !== undefined){
            machine.registers[register] = BigInt(dsectEntry.offset);
            dsectEntryFound = 1;
        }
    }
    if(dsectEntry === undefined && dsectEntryFound === 0){
        return -1;
    }
    return 0;
}

// Takes in an error and outputs it to user
function showError(e: Error){
    const opts: vscode.MessageOptions = {
        detail: e.cause as string,
        modal: !!e.cause,
    };
    vscode.window.showErrorMessage(e.message, opts);
}
// export function testRegister(thisOperand: string): boolean{
//     let registerRegex = /R(1[0-5]|[0-9])/;
//     return registerRegex.test(thisOperand);
// }

// export function testDSECT(thisOperand: string, machineState: IMachineState): boolean{
//     // Here, need to test if DSECT value is found in machineState
//     for(let i = 0; i<machineState.dsectParsed.length; i++){
//         if(thisOperand === machineState.dsectParsed[i].Name){
//             //Check if DSECT is being used properly??
//             return true;
//         }
//     }
//     //If not found, need to check if it's a literal
//     return testLiteral(thisOperand);
// }

// export function testLiteral(thisOperand: string): boolean{
//     //TBD
//     return false;
// }