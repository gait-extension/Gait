import * as vscode from 'vscode';
import { getInstruction } from './suppportedInstructions';  //Obtain the instructions that are supported.
import {    //Import the objects from ParserInterfaces
    Instruction,
    InstructionSpec,
    CodeLine,
    Operand,
    OperandType,
    UsingEntry,
    InlineConstEntry
} from '././ParserInterfaces';
import IMachineState, { RegisterName } from './IMachineState'; //Import the registers and their names.

export function csectParser(preCode: string[], codeSegment: string[], machineState: IMachineState, startline: number){
    let inError = 0;
    let errorLine = 0;
    let inlineConsts: InlineConstEntry[] = [];
    let parsedCodeLines: Instruction[] = [];
    let curUsings: UsingEntry[] = [];
    let csectsFound: string[] = [];
    let codeLineRegex = /^(?<label>\S+)?\s+(?<instr>\w+)\s+(?<op1>(?:R\d+|\d+\(\d+,R\d+\)|TEXT=\w+|\w+|\*))(?:,(?<op2>(?:R\d+|\d+(?:\(R\d+\))|=?C['"][^'"]+['"]|=?X'[0-9A-F]+'|=?B'[01]+'|=?F'\d+'|\w+)))?/;
    for(let j = 0; j < preCode.length;j++){
        // Loop through code prior to selection to build USING list for highlighted code section
        let thisLine: string = preCode[j];
        if(thisLine[0] === '*'){
            // Skip comments
            continue;
        }
        let parsedStrs = thisLine.match(codeLineRegex);
        if(!parsedStrs){
            // Use other regex to see if it's CSECT
            let csectRegex = /^(?<label>\S+)\s+(?<instr>\w+)\s+/;
            parsedStrs = thisLine.match(csectRegex);
            if(!parsedStrs){
                // Line failed or is blank, skip and continue
                continue;
            }
            let parsedGroups = parsedStrs.groups;
            if(!parsedGroups){
                // Didn't match the Regex groups, continue
                continue;
            }
            if(parsedGroups.instr === 'CSECT'){
                csectsFound.push(parsedGroups.label);
            }
            continue;
        }
        let parsedGroups = parsedStrs.groups;
        if(!parsedGroups){
            // Didn't match the Regex groups, continue
            continue;
        }
        if(parsedGroups.instr === 'USING'){
            // Add this USING to the USING list
            let rc = addUsing(curUsings, parsedGroups.op1, parsedGroups.op2 as RegisterName, csectsFound);
            if(rc === 1){
                //It is a CSECT name, continue
                continue;
            }
            // Should this loadDSECTOffset be removed in future, and require a user to do the LA for it, or do we already do that???
            rc = loadDSECTOffset(parsedGroups.op1, parsedGroups.op2 as RegisterName, machineState);
            if(rc === 1){
                // Store current line in register
                machineState.registers[parsedGroups.op2 as RegisterName] = BigInt(j);
                
            } else if (rc === -1){
                inError = 1;
                errorLine = j+1;
                showError(new Error(`Line ${errorLine}: No Parsed DSECT ${parsedGroups.op1} found`));
            }
        } else if (parsedGroups.instr === 'DROP') {
            dropUsing(curUsings, parsedGroups.op1 as RegisterName);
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
            if(thisLine.match(/\s+/)){
                // Parse failed, but line is blank
                console.log("Skipping blank line", i);
                continue;
            }
            console.log(`BROKE ON LINE ${i+1}: ${thisLine}`);
            return;
        }
        let parsedGroups = parsedStrs.groups;
        if(!parsedGroups){
            console.log("BROKE ON GROUPS", thisLine, parsedStrs);
            return;
        }
        if(parsedGroups.instr === 'CSECT'){
            csectsFound.push(parsedGroups.op1);
            continue;
        } else if (parsedGroups.instr === 'USING') {
            let rc = addUsing(curUsings, parsedGroups.op1, parsedGroups.op2 as RegisterName, csectsFound);
            if(rc === 1){
                //It is a CSECT name, continue
                continue;
            }
            rc = loadDSECTOffset(parsedGroups.op1, parsedGroups.op2 as RegisterName, machineState);
            if (rc === -1){
                inError = 1;
                errorLine = i+1;
                showError(new Error(`Line ${errorLine}: No Parsed DSECT ${parsedGroups.op1} found`));
            }
            continue;
        } else if (parsedGroups.instr === 'DROP') {
            dropUsing(curUsings, parsedGroups.op1 as RegisterName);
            continue;
        }
        let currOperandCount = 0;
        if(parsedGroups.op1){
            currOperandCount++;
        } 
        if(parsedGroups.op2){
            currOperandCount++;
        }
        // Layout of parsed instruction: 
        // Label group (If there is one)
        // Instruction group
        // Op1 group
        // Op2 group (If there is one)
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
        let op1 = parseOperand(parsedGroups.op1, machineState, curUsings, inlineConsts); //Obtains the parsed operand 
        let op2 = parseOperand(parsedGroups.op2, machineState, curUsings, inlineConsts);

        if (!op1) {
            showError(new Error(`BAD OPERAND 1: ${parsedGroups.op1}`));
            continue;
        }
        let codeOperands: Operand[];
        let operandString: string = "";
        if(thisInstruction.format.operandTypes.length > 1){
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
            relativeLine: i,
            lineNum: i + startline,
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
        showError(new Error("Errors found in code. Exiting..."));
    } else {
        // Allocate memory if there are any inline consts
        if(inlineConsts.length > 0){
            // Get each length, add up for whole space to allocate
            let allocLength = 0;
            for(let index = 0; index < inlineConsts.length; index++){
                allocLength += inlineConsts[index].length;
            }
            machineState.memory.allocateMemory(allocLength, 0); //Override address 0 for consts
            let currOffset = 0;
            for(let index = 0; index < inlineConsts.length; index++){
                let currInline = inlineConsts[index];
                if (typeof currInline.constVal === "string"){
                    for (let i = 0; i<currInline.constVal.length; i++){
                        let thisChar = currInline.constVal.codePointAt(i);
                        machineState.memory.writeByte(currOffset, thisChar ?? 0); //0 if call fails
                        currOffset++;
                    }
                } else if (typeof currInline.constVal === "number"){
                    machineState.memory.writeFullword(currOffset, currInline.constVal);
                    currOffset += currInline.length;
                }
            }
        }
    }
    machineState.parsedCode = parsedCodeLines;
    return;
}

function parseOperand(operand: string, machine: IMachineState, curUsings: UsingEntry[], constArr: InlineConstEntry[]): Operand | null {
    if(!operand) return null;
    // Need to validate each operand is valid
    let regRegex = /^(?<reg>R\d+)/;
    let mvcRegex = /^(?<displace>\d+)\((?<length>\d+),(?<reg>R\d+)\)/;
    let dispReg = /^(?<displace>\d+)\((?<reg>R\d+)\)/;
    let inlineConstStr = /^=C["'](?<constStr>[^']+)["']/;
    let inlineConstNum = /^=(?<prefix>[BFX])'(?<constNum>[^']+)'/;
    let literalCReg = /^C'(?<char>\d+)'/;
    let immediateVal = /^(?<immediate>\d+)/;
    let wtoDsect = /^TEXT=(?<dsect>\w+)/;
    let dsectVal = /^(?<dsect>\w+)/;
    let regexArr: [RegExp, OperandType][] = [
        [regRegex, "register"],
        [mvcRegex, "base-displacement"],
        [dispReg, "base-displacement-length"],
        [inlineConstStr, "base-displacement"],
        [inlineConstNum, "base-displacement-length"],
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
        let constMemoryOffset;
        if (constArr.length === 0) {
            constMemoryOffset = 0;
        } else {
            let last = constArr[constArr.length - 1];
            constMemoryOffset = last.offset + last.length;
        }

        let thisInline: InlineConstEntry = {
            constVal: operand1.groups.constStr,
            offset: constMemoryOffset,
            length: operand1.groups.constStr.length
        };

        constArr.push(thisInline);
        info.baseReg = 'R0' as RegisterName;
        info.displacement = constMemoryOffset;
        info.length = operand1.groups.constStr.length;

    } else if (operand1.groups?.constNum){
        let constMemoryOffset;
        if (constArr.length === 0) {
            constMemoryOffset = 0;
        } else {
            let last = constArr[constArr.length - 1];
            constMemoryOffset = last.offset + last.length;
        }

        info.baseReg = 'R0' as RegisterName;
        info.length = 4;
        if(operand1.groups?.prefix === "B"){
            // Binary format (Base 2)
            let thisInline: InlineConstEntry = {
                constVal: parseInt(operand1.groups?.constNum,2),
                offset: constMemoryOffset,
                length: 4 // Will need to be changed in future if larger is added
            };
            constArr.push(thisInline);
            info.displacement = constMemoryOffset;
        } else if (operand1.groups?.prefix === "F"){
            // Fixed point (Base 10)
            let thisInline: InlineConstEntry = {
                constVal: parseInt(operand1.groups?.constNum,10),
                offset: constMemoryOffset,
                length: 4 // Will need to be changed in future if larger is added
            };
            constArr.push(thisInline);
            info.displacement = constMemoryOffset;
        } else {
            // Hexadecimal (Base 16)
            let thisInline: InlineConstEntry = {
                constVal: parseInt(operand1.groups?.constNum,16),
                offset: constMemoryOffset,
                length: 4 // Will need to be changed in future if larger is added
            };
            constArr.push(thisInline);
            info.displacement = constMemoryOffset;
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
        if(dsectField === undefined){
            //May be a JUMP Label, need to store in constStr0
            info.baseReg = 'R0' as RegisterName;
            info.constStr = name;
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
        info.baseReg = (operand1.groups?.reg ?? 'R0') as RegisterName;
        info.displacement = parseInt(operand1.groups?.displace ?? '0', 10);
        info.length = parseInt(operand1.groups?.length ?? '0', 10);
        if (operand1.groups?.char) {
            console.log('Interpreting as char');
            info.immediate = operand1.groups.char.codePointAt(0)!;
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
    delete usingList[entry];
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
        return 1;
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