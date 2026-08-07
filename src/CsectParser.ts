import * as vscode from 'vscode';
import { getInstruction } from './suppportedInstructions';  //Obtain the instructions that are supported.
import {    //Import the objects from ParserInterfaces
    Instruction,
    InstructionSpec,
    CodeLine,
    Operand,
    OperandType,
    UsingEntry
} from '././ParserInterfaces';
import IMachineState, { RegisterName } from './IMachineState'; //Import the registers and their names.
import { asciiToEbcdic } from './Ebcdic';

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
export function csectParser(preCode: string[], codeSegment: string[], machineState: IMachineState, csectAddresses: Map<string, number> = new Map()): { parsedCode: Instruction[], equates: Map<string, number> } {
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
    let codeLineRegex = /^(?<label>\S+)?\s+(?<instr>\w+)\s+(?<op1>(?:R\d+|\d+\(\w+,\w+\)|TEXT=\w+|'[^']*'|-?\w+|\*))(?:,(?<op2>(?:R\d+|\d+\(,\w+\)|\d+\(\w+\)|=?C['"][^'"]+['"]|=?X'[0-9A-F]+'|=?B'[01]+'|=?F'-?\d+'|=?P'-?\d+'|-?\w+)))?(?:,(?<op3>\d+\(\w+\)|-?\w+))?/;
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
        } else if (parsedGroups.instr === 'AMODE' || parsedGroups.instr === 'RMODE' || parsedGroups.instr === 'DCBD') {
            // Pure assembler directives, no runtime effect at all - harmless to skip. Every
            // CSECT's own body is now always parsed in full (see AsmViewProvider.interpret_code),
            // so these always show up here rather than sometimes living outside a
            // manually-highlighted selection the way they used to. DCBD (DEVD=DA-style operand)
            // declares a DASD data control block layout for real I/O access - this interpreter
            // has no I/O model at all, so it's just as inert here as AMODE/RMODE.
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
                    offset: 0,
                    bytelength: 0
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
            let rc = addUsing(curUsings, parsedGroups.op1, usingReg, csectsFound);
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
        let op1 = parseOperand(parsedGroups.op1, machineState, curUsings, equates, thisInstruction.format.operandTypes[0], csectAddresses); //Obtains the parsed operand
        let op2 = parseOperand(parsedGroups.op2, machineState, curUsings, equates, thisInstruction.format.operandTypes[1], csectAddresses);
        let op3 = parseOperand(parsedGroups.op3, machineState, curUsings, equates, thisInstruction.format.operandTypes[2], csectAddresses);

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
            offset: 0, //Needs to be updated
            bytelength: 0 //Needs to be updated
        };
        parsedCodeLines.push(thisCodeInstr);
    }
    if(inError === 1){
        //TODO: Rework to get better error message output
        showError(new Error("Errors found in code. Affected lines were skipped."));
    }
    return { parsedCode: parsedCodeLines, equates };
}

function parseOperand(operand: string, machine: IMachineState, curUsings: UsingEntry[], equates: Map<string, number>, expectedType?: OperandType, csectAddresses: Map<string, number> = new Map()): Operand | null {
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
        let dsectField = undefined;
        for(let ind = 0; ind < machine.dsectParsed.length; ind++){
            dsectField = machine.dsectParsed[ind].find(field => field.Name === name);
            if(dsectField !== undefined){
                break;
            }
        }
        if(dsectField === undefined && csectAddresses.has(name)){
            // Another discovered CSECT's own name (e.g. `L R15,=A(OTHERCSECT)` in real HLASM) -
            // resolves to that CSECT's synthetic base address, a plain numeric constant like a
            // DSECT EQUATES field, needing no base register/USING of its own. execute.ts's
            // BR/BASR decode this address back into a CSECT + offset and switch to it.
            info.baseReg = 'R0' as RegisterName;
            info.displacement = csectAddresses.get(name)!;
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
function addUsing(usingList: UsingEntry[], dsect: string, register: RegisterName, csects: string[]){
    let foundIndex = csects.findIndex(ent => ent === dsect);
    if(foundIndex !== -1){
        // Using is for CSECT Name, we can skip
        return 1;
    }
    let entry: UsingEntry = {dsectName: dsect, usingReg: register};
    usingList.push(entry);
    return 0;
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
        // `USING *,reg` self-addresses the CSECT's OWN storage (see AsmViewProvider's
        // buildCsectSelfStorage) - a real table for it only exists if this CSECT actually
        // declared its own labeled DS/DC fields, registered under the name '*' the same way a
        // named DSECT's fields are registered under its own name. If it didn't, this USING was
        // never meant to address any real storage (e.g. a bare `USING *,reg` written purely to
        // demonstrate the directive) - fall through to the old "load the current line number"
        // placeholder below instead of erroring on a lookup that was never going to succeed.
        const hasSelfStorage = machine.dsectParsed.some(fields => fields[0]?.DStype === 'name field' && fields[0].Name === '*');
        if (!hasSelfStorage) return 1;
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