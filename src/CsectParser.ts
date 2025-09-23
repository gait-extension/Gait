import { getInstruction } from './suppportedInstructions';  //Obtain the instructions that are supported.
import {    //Import the objects from ParserInterfaces
    Instruction,
    InstructionSpec,
    CodeLine,
    Operand,
    OperandType
} from '././ParserInterfaces';
import IMachineState, { RegisterName } from './IMachineState'; //Import the registers and their names.

export function csectParser(codeSegment: string[], machineState: IMachineState){
    let inError = 0;
    let errorLine = 0;
    let parsedCodeLines: Instruction[] = [];
    let curUsing = '';
    // let codeLineRegex = /(\s+|[A-Za-z0-9]+)?\s+([A-Z]+)\s+([A-Za-z0-9]+),?([A-Za-z0-9]+)?,?([A-Za-z0-9]+)?/;
    let codeLineRegex = /^(?<label>\S+)?\s+(?<instr>\w+)\s+(?<op1>(?:R\d+|\d+\(\d+,R\d+\)|TEXT=\w+|\w+))(?:,(?<op2>(?:R\d+|\d+(?:\(R\d+\))|=C'[^']+'|C'\d+'|=F'[^']+'|F'\d+'|\w+)))?/;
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
                console.log("Skipping blank line ", i);
                continue;
            }
            console.log("BROKE ON LINE", thisLine);
            return;
        }
        let parsedGroups = parsedStrs.groups;
        if(!parsedGroups){
            console.log("BROKE ON GROUPS", thisLine, parsedStrs);
            return;
        }

        if (parsedGroups.instr === 'USING') {
            curUsing = parsedGroups.op2;
            machineState.registers[parsedGroups.op2 as RegisterName] = machineState.dsectParsed[0].offset;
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
            //TODO: Rework to get better error message output
            console.error("Unsupported instruction '%s' used on line %d.",parsedGroups.instr,errorLine);
            continue;
        }
        // Code is valid instruction, now check operands
        if(thisInstruction.format.operandTypes.length !== currOperandCount){
            //TODO: Rework to get better error message output
            console.error("Instruction '%s' requires %d operands, but %d were used.", parsedGroups.instr, 
                thisInstruction.format.operandTypes.length, currOperandCount);
            inError = 1;
            errorLine = i+1;
            continue;
        }
        let op1 = parseOperand(parsedGroups.op1, machineState, curUsing); //Obtains the parsed operand 
        let op2 = parseOperand(parsedGroups.op2, machineState, curUsing);

        if (!op1) {
            console.log('BAD OPERANDS: ', parsedGroups);
            continue;
        }
        let codeOperands: Operand[];
        let operandString: string = "";
        if(thisInstruction.format.operandTypes.length > 1){
            if(!op2){
                console.log('BAD OPERANDS: ', parsedGroups);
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
        console.error("Errors found in code. Exiting...");
    }
    machineState.parsedCode = parsedCodeLines;
    return;
}

function parseOperand(operand: string, machine: IMachineState, curUsing: string): Operand | null {
    if(!operand) return null;
    // Need to validate each operand is valid
    let regRegex = /^(?<reg>R\d+)/;
    let mvcRegex = /^(?<displace>\d+)\((?<length>\d+),(?<reg>R\d+)\)/;
    let dispReg = /^(?<displace>\d+)\((?<reg>R\d+)\)/;
    let inlineConstStr = /^=C'(?<constStr>[^']+)'/;
    let inlineConstNum = /^=(?<prefix>[BFX])'(?<constNum>[^']+)'/;
    let literalCReg = /^C'(?<char>\d+)'/;
    let immediateVal = /^(?<immediate>\d+)/;
    let wtoDsect = /^TEXT=(?<dsect>\w+)/;
    let dsectVal = /^(?<dsect>\w+)/;
    let regexArr: [RegExp, OperandType][] = [
        [regRegex, "register"],
        [mvcRegex, "base-displacement"],
        [dispReg, "base-displacement-length"],
        [inlineConstStr, "inline-const-str"],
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
        info.constStr = operand1.groups?.constVal; 
    } else if (operand1.groups?.constNum){
        info.baseReg = 'R0' as RegisterName;
        if(operand1.groups?.prefix === "B"){
            // Binary format (Base 2)
            info.immediate = parseInt(operand1.groups?.constNum ?? '0',2);
        } else if (operand1.groups?.prefix === "F"){
            // Fixed point (Base 10)
            info.immediate = parseInt(operand1.groups?.constNum ?? '0',10);
        } else {
            // Hexadecimal (Base 16)
            info.immediate = parseInt(operand1.groups?.constNum ?? '0',16);
        }
    } else if (operand1.groups?.dsect) {
        // do dsect processing
        let fields = machine.dsectParsed;
        let name = operand1.groups.dsect;
        let found = false;
        for (let field of fields) {
            if (field.Name === name) {
                info.baseReg = curUsing as RegisterName;
                info.displacement = field.offset;
                info.length = field.bytelength;
                found = true;
            }
        }

        if(!found){
            //May be a JUMP Label, need to store in special
            info.baseReg = 'R0' as RegisterName;
            info.constStr = name;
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