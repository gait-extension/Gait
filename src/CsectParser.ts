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
import { DCB_LENGTH, DcbSpec } from './Datasets';
import { IO_MACROS, IO_MACRO_LENGTH, MacroInfo, operandField, parseCloseOperands, parseDcb, parseGetPutOperands, parseOpenOperands, statementParts } from './IoMacros';

// Statements that generate nothing and so never advance the location counter. Everything else
// either encodes an instruction (advancing by its format's length) or reserves storage (DS/DC,
// advancing by the data's size).
const NO_CODE_DIRECTIVES = new Set([
    'CSECT', 'START', 'DSECT', 'USING', 'DROP', 'EQU', 'AMODE', 'RMODE',
    'DCBD', 'LTORG', 'END', 'TITLE', 'YREGS', 'SPACE', 'EJECT', 'PRINT',
    'ICTL', 'ISEQ', 'PUNCH', 'REPRO',
]);

// A literal (`=F'0'`, `=C'Hello'`, ...). HLASM doesn't treat these as immediate values: it emits
// each distinct one once as a constant in a literal pool and rewrites references into ordinary
// base-displacement addresses. `CL\d+` is matched ahead of bare `C` so an explicit-length
// character literal isn't read as a zero-length one followed by junk.
const LITERAL_PATTERN = /=(?:CL\d+|C|X|B|F|H|P)'[^']*'/;
const LITERAL_SCAN = new RegExp(LITERAL_PATTERN.source, 'g');

// Assembles one literal into its bytes. Returns null for an unmodelled form, leaving the reference
// to fall back to immediate-value handling rather than resolving to a wrong address.
function encodeLiteral(text: string): number[] | null {
    const match = text.match(/^=(CL\d+|C|X|B|F|H|P)'([^']*)'$/);
    if (!match) return null;
    const [, type, value] = match;

    if (type.startsWith('CL')) {
        // Explicit length: BLANK-padded (not zero-padded) to that width, per HLASM - what makes
        // `=CL8'CUSP    '` compare correctly against a blank-padded field.
        const width = parseInt(type.slice(2), 10);
        return Array.from({ length: width }, (_, i) => asciiToEbcdic(value.codePointAt(i) ?? 0x20));
    }
    if (type === 'C') {
        // Character data lives in memory as EBCDIC, like every other byte here (see Ebcdic.ts).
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
        // Two's complement at the constant's width, big-endian - how readFullword/readHalfword
        // will read these bytes back.
        let raw = BigInt.asUintN(width * 8, BigInt(parsed));
        const bytes = new Array<number>(width);
        for (let i = width - 1; i >= 0; i--) { bytes[i] = Number(raw & 0xFFn); raw >>= 8n; }
        return bytes;
    }
    if (type === 'P') {
        const parsed = parseInt(value, 10);
        if (Number.isNaN(parsed)) return null;
        // Sized to fit its digits plus the sign nibble, as HLASM does with no explicit length.
        const digits = value.replace('-', '').length;
        return packDecimal(BigInt(parsed), Math.floor(digits / 2) + 1).bytes;
    }
    return null;
}

// Result of the assembler's first pass over one CSECT - where everything in it landed.
export interface CsectLayout {
    // codeSegment line index -> that statement's byte offset. Lets the second pass stamp each
    // instruction with its address instead of re-deriving (and risking disagreeing about) the count.
    lineOffsets: Map<number, number>;
    // Symbol name -> byte offset within the CSECT. Covers code labels AND DS/DC storage labels in
    // one table, since they share one address space.
    labelOffsets: Map<string, number>;
    // This CSECT's own DS/DC storage, offsets relative to the CSECT's start (i.e. past the code).
    selfStorageFields: DSinterface[];
    // Distinct literals it references, keyed by source text, placed at their LTORG (or at the end).
    literals: Map<string, LiteralEntry>;
    codeLength: number;
    totalLength: number;
    // DCB macros in this CSECT: where each sits (relative to the CSECT's start) and its keywords.
    dcbs: { spec: DcbSpec, offset: number }[];
}

// FIRST PASS over one CSECT: walk every statement, advancing a location counter, recording where
// each statement and label lands. Needs only each line's mnemonic - no operand resolution - which
// is what lets it run first, and so lets a reference to a symbol declared LOWER in the section
// (the normal case for storage at the bottom) resolve to a real address.
export function computeCsectLayout(codeSegment: string[]): CsectLayout {
    const lineOffsets = new Map<number, number>();
    const labelOffsets = new Map<string, number>();
    const selfStorageFields: DSinterface[] = [];
    const literals = new Map<string, LiteralEntry>();
    const dcbs: { spec: DcbSpec, offset: number }[] = [];
    let locationCounter = 0;
    let codeLength = 0;

    // Literals referenced since the last pool was written. LTORG emits what's accumulated and
    // starts a fresh batch, so several LTORGs give several pools, each holding only what precedes
    // it - which in real HLASM keeps every pool within a 12-bit displacement of its references.
    let pendingLiterals: string[] = [];
    const writeLiteralPool = () => {
        for (const text of pendingLiterals) {
            // Deduplicated across ALL pools. HLASM would emit a fresh copy per pool (the earlier
            // one may be out of 12-bit displacement range), a limit not imposed here.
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

        // A DCB is built on a fullword boundary, ahead of the label it names.
        if (instr === 'DCB') locationCounter = (locationCounter + 3) & ~3;

        lineOffsets.set(i, locationCounter);
        // A label takes the counter's CURRENT value, before this statement advances it - so
        // `MAIN DS 0H` names the instruction after it and `SAVE DS 18F` names its own bytes. EQU is
        // the exception: `RETURN EQU *` names this location, but `R1 EQU 1` is a numeric constant
        // (handled by buildEquates) and would otherwise turn every `R1` into an address.
        if (label && (instr !== 'EQU' || tokens[2]?.trim() === '*')) {
            labelOffsets.set(label, locationCounter);
        }

        // Literals referenced here, for the next pool. Operand field only (tokens[2] is the rest
        // of the line) - the only place a literal can legally appear.
        for (const found of (tokens[2] ?? '').match(LITERAL_SCAN) ?? []) {
            if (!pendingLiterals.includes(found)) pendingLiterals.push(found);
        }

        if (instr === 'LTORG') {
            // "Write the literal pool HERE" - generates no code of its own, but does place data.
            writeLiteralPool();
            continue;
        }

        if (NO_CODE_DIRECTIVES.has(instr)) continue;

        if (instr === 'DCB') {
            // The macro expands to a whole control block. A statement that doesn't parse still
            // takes the space, so every address after it stays right; the second pass reports it.
            const spec = parseDcb(label ?? '', tokens[2] ?? '');
            if (typeof spec !== 'string') {
                dcbs.push({ spec, offset: locationCounter });
                selfStorageFields.push({ Name: spec.label, DStype: 'DCB', bytelength: DCB_LENGTH, multiplier: 1, length: DCB_LENGTH, offset: locationCounter, isDC: false });
            }
            locationCounter += DCB_LENGTH;
            continue;
        }

        if (instr === 'DS' || instr === 'DC') {
            // A CSECT's storage declarations use the same syntax as a DSECT's, so reuse its parser
            // for the type/length rules (CL8, XL64, F, H, D, PL...).
            const field = dsect_parser(line, locationCounter);
            // A zero-length DS (`MAIN DS 0H`) reserves nothing - it's a location marker, almost
            // always a branch target. Keeping it OUT of the storage list lets it resolve as a code
            // label, which preserves the operand's constStr and so keeps `J FIB` working.
            if (field.Name && !(!field.isDC && field.bytelength === 0)) selfStorageFields.push(field);
            locationCounter += field.bytelength;
            continue;
        }

        // A real instruction, advancing by its format's length. `STORAGE` is registered as
        // STORAGE_OBTAIN in the table (csectParser reads its OBTAIN/RELEASE keywords itself), so
        // map it here to advance by the same length csectParser will stamp on the instruction.
        locationCounter += getInstruction(instr === 'STORAGE' ? 'STORAGE_OBTAIN' : instr).format.length;
        // Tracked separately so trailing DS/DC storage isn't counted as branchable code -
        // resolveCodeAddress uses this boundary to tell a return past the last instruction apart
        // from a branch into the data region.
        codeLength = locationCounter;
    }

    // Anything still outstanding (no LTORG, or literals used after the last one) goes in a final
    // pool at the end of the section, as HLASM does.
    writeLiteralPool();

    return { lineOffsets, labelOffsets, selfStorageFields, literals, codeLength, totalLength: locationCounter, dcbs };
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

// Resolves a D(L,B) length TOKEN to a byte count: a plain number, a numeric EQU, or a DSECT field
// name. For an EQUATES field, dsect_parser stored `*-<DSECT>`'s value in `offset` (the running byte
// count there), so that's used; a real data field uses its own `bytelength`. Null if unresolvable.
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
        // YREGS is a SYS1.MACLIB macro expanding to exactly the register-name equates
        // (R0 EQU 0 ... R15 EQU 15) that several demos write by hand. Recognized directly rather
        // than through a macro-expansion pass, since producing those equates is all it does.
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

// Parses one CSECT's preCode+codeSegment and RETURNS its instructions and equates rather than
// writing machineState directly, so the caller decides where each CSECT's result goes. USING/DROP
// side effects still apply straight to machineState, since those establish that CSECT's
// addressability on the shared register file.
//
// The assembler's SECOND PASS: `layout` is the first pass's result and `loadAddress` is where this
// CSECT was loaded, so every symbol resolves to a real byte address.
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
    // not just a numeric one - resolved later via resolveLengthToken. op2's `\d+\(,\w+\)`
    // handles D(,B) with the index omitted (e.g. `4(,R1)`), a common way to write a plain
    // base+displacement address for an RX-format instruction's second operand.
    // op2's D(B) alternative (`\d+\(\w+\)`) takes a bare-number base like `ST 13,4(15)`, matching
    // op1/op3; requiring a literal `R` there sent it to the `-?\w+` catch-all, which can't match
    // parens and so silently dropped the base register.
    // op1's `'[^']*'` is WTO's inline-message form (`WTO 'HELLO, WORLD!'`) - an unprefixed quoted
    // string, unlike the other quoted forms which need a type letter. Its internal comma is safe:
    // `[^']*` consumes to the first closing quote before op2 can match.
    // op2's literal alternatives cover explicit character lengths (`=CL8'...'`), the halfword form
    // (`=H'5'`), and lowercase hex - all assembled by the literal pool (see LITERAL_PATTERN).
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
        // DCB, OPEN, CLOSE, GET and PUT have operand syntax codeLineRegex can't read, so they're
        // handled from the raw statement.
        const statement = statementParts(thisLine);
        if (statement && statement.instr === 'DCB') {
            // Already laid out by the first pass; only a malformed one needs reporting here.
            const spec = parseDcb(statement.label, operandField(statement.rest));
            if (typeof spec === 'string') {
                inError = 1;
                errorLine = i+1;
                showError(new Error(`Line ${errorLine}: ${spec}`));
            }
            continue;
        }
        if (statement && IO_MACROS.has(statement.instr)) {
            const built = buildIoMacro(statement.instr as MacroInfo['kind'], statement.label, operandField(statement.rest), thisLine, i, machineState, curUsings, equates, csectAddresses, layout, loadAddress);
            if (typeof built === 'string') {
                inError = 1;
                errorLine = i+1;
                showError(new Error(`Line ${errorLine}: ${built}`));
            } else {
                parsedCodeLines.push(built);
            }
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
                // Listing directive, no runtime effect. Its quoted operand never matches
                // codeLineRegex's op1, so it lands here rather than the dispatch chain below.
                continue;
            }
            if (bareTokens[1] === 'YREGS') {
                // A bare macro call, no operand at all - buildEquates already expanded it into
                // the R0-R15 equates above; nothing left to do with the line itself.
                continue;
            }
            if (bareTokens[1] === 'LTORG') {
                // The pool itself is placed by computeCsectLayout's first pass, which advances the
                // location counter here - so there's nothing left for this pass to do.
                continue;
            }
            // A real instruction that takes no operands at all (E format, e.g. PR). codeLineRegex's
            // op1 is mandatory, so these can only be recognized here - which also picks up the
            // `PR ,` spelling, where the lone comma is just an empty-operand placeholder.
            const bareSpec = getInstruction(bareTokens[1] ?? '');
            if (bareSpec.mnemonic !== '' && bareSpec.format.operandTypes.length === 0) {
                parsedCodeLines.push({
                    codeLine: { lineNum: i, label: bareTokens[0], operation: bareSpec.mnemonic, operands: '', rawCode: thisLine },
                    spec: bareSpec,
                    operands: [],
                    offset: layout.lineOffsets.get(i) ?? 0,
                    bytelength: bareSpec.format.length,
                });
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
            // Opens a named CSECT, whose boundary findCsectRegions already carved out (its
            // starting-address operand isn't modeled) - so only the name is needed here, for
            // `USING <name>,<reg>`, same as a plain CSECT statement.
            csectsFound.push(parsedGroups.label || '');
            continue;
        } else if (parsedGroups.instr === 'AMODE' || parsedGroups.instr === 'RMODE' || parsedGroups.instr === 'DCBD' || parsedGroups.instr === 'LTORG' || parsedGroups.instr === 'END') {
            // Directives with no runtime effect. DCBD declares a DASD control block layout, inert
            // since there's no I/O model. LTORG/END normally have no operand and are caught by the
            // bareTokens fallback above; they land here when a trailing inline comment gives
            // codeLineRegex's mandatory op1 something to match (e.g. `LTORG   Literal pool`).
            continue;
        } else if (parsedGroups.instr === 'STORAGE') {
            // Unlike AMODE/RMODE, STORAGE is a real GETMAIN/FREEMAIN macro: OBTAIN allocates and
            // returns the address in R1, so it can't be skipped. Its LENGTH=(Rn)/ADDR=(Rn) keyword
            // syntax doesn't fit the normal tokenizer, so it's read straight from the raw line.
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
                    // Its real location, like any other statement. At 0 every STORAGE statement
                    // would sit at the CSECT's entry address, and resolveCodeAddress (which matches
                    // on offset) could pick one instead of the first real instruction.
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
            // `USING *,reg` promises `reg` holds the address of THIS point - the location counter
            // here (USING generates nothing, so it hasn't advanced). Recording that offset lets a
            // symbol below encode as a real displacement from the register.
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
            // The offset the first pass's location counter assigned. Plus the CSECT's load
            // address, this IS the instruction's address (see IMachineState.resolveCodeAddress).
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

// Builds one OPEN/CLOSE/GET/PUT statement into an Instruction, or returns a message describing
// what's wrong with it. Every DCB or area operand is resolved like any other storage operand, so
// a name, a D(B) address, or a register holding the address (`(R5)`) all work.
function buildIoMacro(kind: MacroInfo['kind'], label: string, operands: string, rawCode: string, lineIndex: number, machineState: IMachineState, curUsings: UsingEntry[], equates: Map<string, number>, csectAddresses: Map<string, number>, layout: CsectLayout, loadAddress: number): Instruction | string {
    const symbols: SymbolContext = { layout, loadAddress };
    let dcbTexts: string[];
    let areaText: string | undefined;
    let modes: MacroInfo['modes'];

    if (kind === 'OPEN') {
        const parsed = parseOpenOperands(operands);
        if (typeof parsed === 'string') return parsed;
        dcbTexts = parsed.dcbs;
        modes = parsed.modes;
    } else if (kind === 'CLOSE') {
        const parsed = parseCloseOperands(operands);
        if (typeof parsed === 'string') return parsed;
        dcbTexts = parsed;
    } else {
        const parsed = parseGetPutOperands(operands);
        if (typeof parsed === 'string') return `${kind}: ${parsed}`;
        dcbTexts = [parsed.dcb];
        areaText = parsed.area;
    }

    const parsedOperands: Operand[] = [];
    for (const text of [...dcbTexts, ...(areaText === undefined ? [] : [areaText])]) {
        const isDcbOperand = parsedOperands.length < dcbTexts.length;
        // A plain name for a DCB has to be one this CSECT defines. Anything else would read an
        // unrelated storage field as if it were a control block.
        if (isDcbOperand && /^\w+$/.test(text) && !layout.dcbs.some(d => d.spec.label === text)) {
            return `'${text}' is not a DCB defined in this CSECT.`;
        }
        const operand = parseOperand(text, machineState, curUsings, equates, 'base-displacement-length', csectAddresses, symbols);
        // A name that isn't any known symbol comes back as a bare label (constStr) with no address.
        if (!operand || (operand.constStr !== undefined && operand.baseReg === 'R0' && operand.displacement === 0)) {
            return `'${text}' is not a defined storage field.`;
        }
        parsedOperands.push(operand);
    }

    const macro: MacroInfo = { kind, ...(modes ? { modes } : {}) };
    return {
        codeLine: { lineNum: lineIndex, label, operation: kind, operands, rawCode },
        spec: getInstruction(kind),
        operands: parsedOperands,
        offset: layout.lineOffsets.get(lineIndex) ?? 0,
        bytelength: IO_MACRO_LENGTH,
        macro,
    };
}

// The enclosing CSECT's first-pass result, for turning a bare symbol into a real address.
interface SymbolContext {
    layout: CsectLayout;
    loadAddress: number;
}

// The base-register + displacement pair for something at CSECT-relative `offset` - a field in the
// CSECT's own storage, or a literal-pool constant. The active USING recorded which register holds
// the address of the USING's location, so the displacement is how far past that this sits; at
// runtime baseDisplacement() adds the register back and the halves cancel to the real address.
function csectRelativeAddress(offset: number, curUsings: UsingEntry[], symbols?: SymbolContext): { baseReg: RegisterName, displacement: number } {
    const selfUsing = curUsings.find(entry => entry.dsectName === '*');
    if (selfUsing !== undefined) {
        return { baseReg: selfUsing.usingReg, displacement: offset - (selfUsing.baseOffset ?? 0) };
    }
    // No USING covers the CSECT. HLASM rejects the reference outright, but the absolute address is
    // known anyway, so resolve it directly and keep the module running.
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

    // A literal (`=F'0'`, `=C'Hello'`, ...) resolves to its pool address like any other storage, so
    // storage-to-storage instructions (CLC, CP, PACK, A/S/M/D) read it from memory with no special
    // case. Only pooled literals take this path; an unmodelled form falls through to the
    // immediate-value handling below.
    const literalRef = operand.match(LITERAL_PATTERN);
    const pooled = literalRef && symbols ? symbols.layout.literals.get(literalRef[0]) : undefined;
    if (literalRef && pooled) {
        const { baseReg, displacement } = csectRelativeAddress(pooled.offset, curUsings, symbols);
        return {
            operandStr: operand,
            // Character literals keep `inline-const-str` and their text alongside the real address,
            // because MVC still copies from the text: MVC's length comes from the TARGET field, so
            // a short literal would otherwise drag in whatever follows it in the pool (what real
            // hardware does, but it would turn a WTO message into trailing garbage).
            operandType: literalRef[0].startsWith('=C') ? 'inline-const-str' : 'base-displacement-length',
            constStr: literalRef[0].startsWith('=C') ? literalRef[0].replace(/^=CL?\d*'|'$/g, '') : undefined,
            baseReg,
            indexReg: 'R0',
            displacement,
            length: pooled.bytelength,
            // Must stay 0: baseDisplacement() sums displacement AND immediate, so keeping the
            // constant's value here would corrupt the computed address.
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
    // D(,B) - index/length left empty (`4(,R1)`), a common plain base+displacement form. Neither
    // mvcRegex nor dispReg matches it (both need a non-empty first field), so without this it falls
    // through to immediateVal and the base register is silently dropped.
    let dispRegNoIndex = /^(?<displace>\d+)\(,(?<reg>\w+)\)/;
    let inlineConstStr = /^=C["'](?<constStr>[^']+)["']/;
    // WTO's inline-message form (`WTO 'HELLO, WORLD!'`) - an unprefixed quoted string, unlike
    // inlineConstStr's leading `=C`. Reuses the same `constStr` group so the handling below needs no
    // extra branch; execute.ts's WTO case just checks operandType.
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
        // THIS CSECT's own storage first, from its first-pass layout: dsectParsed is module-wide
        // (and holds a display copy of every CSECT's self-storage), so an identically-named field
        // in a sibling CSECT could otherwise win.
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
            // A field in this CSECT's own storage, addressed through `USING *,reg` (see
            // csectRelativeAddress). Works because code and data share one address space here, the
            // same reason it works on real hardware.
            const resolved = csectRelativeAddress(selfField.offset, curUsings, symbols);
            info.baseReg = resolved.baseReg;
            info.displacement = resolved.displacement;
            info.length = selfField.bytelength;
        } else if(dsectField === undefined && csectAddresses.has(name)){
            // Another CSECT's name (`LA R15,HELPER`) - its real load address, what a link-edit
            // would resolve the address constant to. execute.ts's BR/BASR map it back to that
            // CSECT's first instruction via resolveCodeAddress.
            info.baseReg = 'R0' as RegisterName;
            info.displacement = csectAddresses.get(name)!;
        } else if (dsectField === undefined && symbols?.layout.labelOffsets.has(name)) {
            // A label in this CSECT's code - a branch target, or the operand of a `LA reg,LABEL`
            // taking its address. constStr is set too, since the label-matching branches
            // (J/JZ/JNZ/BAS) resolve by NAME through jump() rather than by address.
            info.baseReg = 'R0' as RegisterName;
            info.displacement = symbols.loadAddress + symbols.layout.labelOffsets.get(name)!;
            info.constStr = name;
        } else if(dsectField === undefined && equates.has(name)){
            // A `NAME EQU <number>` constant used as a value - numeric, not an address, so no base
            // register (same shape as a DSECT EQUATES field).
            info.baseReg = 'R0' as RegisterName;
            info.displacement = equates.get(name)!;
        } else if(dsectField === undefined){
            //May be a JUMP Label, need to store in constStr0
            info.baseReg = 'R0' as RegisterName;
            info.constStr = name;
        } else if (dsectField.DStype === 'EQUATES') {
            // A DSECT-internal EQU (`DSA_LEN EQU *-DSA`) is a numeric constant, not a
            // base-register-relative field, so unlike a real DS/DC field below it needs no active
            // USING - baseReg stays R0 and the value goes in displacement.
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
        // `USING <csectname>,reg` names the CSECT's start, so it establishes addressability just
        // like `USING *,reg` at offset 0 - interchangeable in HLASM, and this is the form most
        // modules use (`LR R12,R15` / `USING MYCSECT,R12` on entry). Recorded under the same '*'
        // key so storage and literals resolve through it either way. Returns 1 so the caller skips
        // the DSECT lookup; there's no DSECT of this name.
        recordUsing(usingList, '*', register, 0);
        return 1;
    }
    recordUsing(usingList, dsect, register, baseOffset);
    return 0;
}

// Adds (or re-points) one USING entry. A repeat USING for the same name REPLACES the earlier one -
// that's what re-establishing addressability on another register means, and since findUsing returns
// the first match, an appended duplicate would stay shadowed by the entry it meant to supersede.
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
        // `USING *,reg` addresses the CSECT's own storage, and like every USING has NO runtime
        // effect - it only tells the assembler how to compute displacements. The register's value
        // comes from a real instruction (typically the `BALR reg,0` above it). All this statement
        // contributes is the base offset addUsing recorded, which parseOperand subtracts.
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