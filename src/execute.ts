import IMachineState, { nextRegister, RegisterName, RegisterNames } from "./IMachineState";
import * as vscode from 'vscode';
import { Operand } from "./ParserInterfaces";
import ALU, { ALUOp } from "./ALU";
import { asciiToEbcdic, ebcdicToAscii } from "./Ebcdic";

function baseDisplacement(machine: IMachineState, op: Operand) {
    let base = (op.baseReg === 'R0') ? 0 : Number(machine.registers[op.baseReg]);
    let index = ((op.indexReg || 'R0') === 'R0') ? 0 : Number(machine.registers[op.indexReg]);
    
    return base + index + op.displacement + op.immediate;;
}



function checkEvenOddReg(reg: RegisterName) {
    if (RegisterNames.indexOf(reg) % 2) {
        // odd register - should be even
        throw new Error("ABEND S0C1. Invalid even-odd register pair.");
    }
}
// color stuff for vscode
const myDecorationType = vscode.window.createTextEditorDecorationType({
    backgroundColor: 'rgba(78, 78, 70, 0.3)', // Light yellow background
    color: 'rgb(0, 152, 255)', // Black text color
});

let comment = 0;
let range = new vscode.Range(comment, 0, comment, 72);



export function execute(machine: IMachineState): boolean {



    if(machine.psw === 0){
        comment = 0;
    } 

    if (machine.psw === machine.parsedCode.length) {
        vscode.window.showInformationMessage('Reached End of Selected Code');
        return false;
    }
    
    let ops = machine.parsedCode[machine.psw].operands;
    let op1: Operand = ops[0] || {baseReg: 0};
    let op2: Operand = ops[1] || {baseReg: 0};
    let instr = machine.parsedCode[machine.psw].codeLine.operation;
    let alu = new ALU(machine);

    machine.didJump = false;

    
    editorHighlight(machine);
   


    if (instr === "MVC") {
        let length = op1.length;
        let toAddr = baseDisplacement(machine, op1);

        if (op2.operandType === 'inline-const-str') {
            for (let i = 0; i < length; i++) {
                let char = op2.constStr?.codePointAt(i) || 0;
                machine.memory.writeByte(toAddr + i, asciiToEbcdic(char));
            }
        } else {
             let fromAddr = baseDisplacement(machine, op2);

            for (let i = 0; i < length; i++) {
                let char = machine.memory.readByte(fromAddr + i);
                machine.memory.writeByte(toAddr + i, char);
            }
        }

    } else if (instr === "XC") {
        let length = op1.length ?? 1;
        let fromAddr = baseDisplacement(machine, op2);
        let toAddr = baseDisplacement(machine, op1);
        let isZero = true;

        for (let i = 0; i < length; i++) {
            let char = machine.memory.readByte(fromAddr + i);
            let cur = machine.memory.readByte(toAddr + i);
            cur = cur ^ char;
            isZero &&= (cur === 0n);
            machine.memory.writeByte(toAddr + i, cur);
        }

        if (isZero) {
            machine.conditionCode = 0;
        } else {
            machine.conditionCode = 1;
        }

    } else if (instr === "ST") {
        //get register
        let fromregister = machine.registers[op1.baseReg];
        let addr = baseDisplacement(machine, op2);
        //write the fullword
        machine.memory.writeFullword(addr, fromregister);

    } else if (instr === "LR") {
        //set register in operand 0 to register in operand 1
        machine.registers[op1.baseReg] = machine.registers[op2.baseReg];

    } else if (instr === "STH") {
        //get register
        let fromregister = machine.registers[op1.baseReg];
        let addr = baseDisplacement(machine, op2);
        //write the halfword
        machine.memory.writeHalfword(addr, fromregister);

    } else if (instr === "STC") {
        //get register
        let fromregister = machine.registers[op1.baseReg];
        let addr = baseDisplacement(machine, op2);
        //write the byte
        machine.memory.writeByte(addr, fromregister);

    } else if (instr === "C") {
        //get register
        let registerval = machine.registers[op1.baseReg];
        let memval = machine.memory.readFullword(baseDisplacement(machine, op2));
        alu.doOperation(ALUOp.CMP, registerval, memval);

    } else if (instr === "CR") {
        //get register
        let registerval1 = machine.registers[op1.baseReg];
        let registerval2 = machine.registers[op2.baseReg];
        alu.doOperation(ALUOp.CMP, registerval1, registerval2);

    } else if (instr === "JZ") {
        if (machine.conditionCode === 0)
            jump(machine);

    } else if (instr === "JNZ") {
        if (machine.conditionCode !== 0)
            jump(machine);

    } else if (instr === "J") {
        jump(machine);

    } else if (instr === "BR") {
        machine.psw = Number(machine.registers[op1.baseReg]);
        machine.didJump = true;

    } else if (instr === "BAS") {
        machine.registers[op1.baseReg] = BigInt(machine.psw + 1);
        op1.constStr = op2.constStr;
        jump(machine);

    } else if (instr === "XR") {
        let v1 = machine.registers[op1.baseReg];
        let v2 = machine.registers[op2.baseReg];
        let result = alu.doOperation(ALUOp.XOR, v1, v2);

        machine.registers[op1.baseReg] = result;

    } else if (instr === "A") {
        let memval = 0n;
        if (op2.operandType === "inline-const-num") {
            memval = BigInt(op2.immediate);
        } else {
            let addr = baseDisplacement(machine, op2);
            memval = machine.memory.readFullword(addr);
        }

        let regval = machine.registers[op1.baseReg];
        let result = alu.doOperation(ALUOp.ADD, regval, memval);
        machine.registers[op1.baseReg] = result;
   
    } else if (instr === "S") {
        let memval = 0n;
        if (op2.operandType === "inline-const-num") {
            memval = BigInt(op2.immediate);
        } else {
            let addr = baseDisplacement(machine, op2);
            memval = machine.memory.readFullword(addr);
        }

        let regval = machine.registers[op1.baseReg];
        let result = alu.doOperation(ALUOp.SUB, regval, memval);
        machine.registers[op1.baseReg] = result;

    } else if (instr === "M") {
        let memval = 0n;
        checkEvenOddReg(op1.baseReg);

        if (op2.operandType === "inline-const-num") {
            memval = BigInt(op2.immediate);
        } else {
            let addr = baseDisplacement(machine, op2);
            memval = machine.memory.readFullword(addr);
        }

        let r1e = op1.baseReg;
        let r1o = nextRegister(op1.baseReg);
        let regval = machine.registers[r1e];
        let result = alu.doOperation(ALUOp.MUL, regval, memval);
        let mask32 = (2n**32n) - 1n;
        machine.registers[r1e] = (result >> 32n) & mask32;
        machine.registers[r1o] = result & mask32;
        
    } else if (instr === "D") {
        let memval = 0n;
        checkEvenOddReg(op1.baseReg);

        if (op2.operandType === "inline-const-num") {
            memval = BigInt(op2.immediate);
        } else {
            let addr = baseDisplacement(machine, op2);
            memval = machine.memory.readFullword(addr);
        }

        let r1e = op1.baseReg;
        let r1o = nextRegister(op1.baseReg);
        let dividend = (machine.registers[r1e] << 32n) + machine.registers[r1o]; 
        let [quotient, remainder] = alu.div(dividend, memval);
   
        machine.registers[r1e] = remainder;
        machine.registers[r1o] = quotient;

    } else if (instr === "AHI") {
        let temp = machine.registers[op1.baseReg];
        let temp2 = BigInt(op2.immediate || 0);
        temp2 = alu.toSigned(temp2, 16);
        let result = alu.doOperation(ALUOp.ADD, temp, temp2);
        machine.registers[op1.baseReg] = result;
        
    } else if (instr === "DR") {
        checkEvenOddReg(op1.baseReg);

        let r1e = op1.baseReg;
        let r1o = nextRegister(op1.baseReg);
        let divisor = machine.registers[op2.baseReg];
        let dividend = (machine.registers[r1e] << 32n) + machine.registers[r1o]; 
        let [quotient, remainder] = alu.div(dividend, divisor);
   
        machine.registers[r1e] = remainder;
        machine.registers[r1o] = quotient;

    } else if (instr === "BC") {
        let conditionMask = op1.immediate || 0;   //First operand = condition mask
        let targetAddress = 0;

        //Calc target address (base reg + displacement)
        if (op2.baseReg) {
            targetAddress = baseDisplacement(machine, op2);
        } else {
            targetAddress = op2.displacement || 0;
        }

        //check if branch condition is met 
        let shouldBranch = (conditionMask & (1 << (3 - machine.conditionCode))) !== 0;  // Changed === to !==
        if (shouldBranch) {
            //Branch: set psw to target address
            machine.psw = targetAddress;
        } else {
            //No branch: continue to next instruction
        }

    } else if (instr === "LLC") {
        let byte = machine.memory.readByte(baseDisplacement(machine, op2));
        //write the fullword
        let regval = machine.registers[op1.baseReg];
        let mask = (2n**32n) - 0x100n;
        regval = (regval & mask) | byte;
        machine.registers[op1.baseReg] = regval;

    } else if (instr === "SLFI") {
        //get value from register
        let tempreg = machine.registers[op1.baseReg];
        let immediate = BigInt(op2.immediate || 0);
        let result = alu.doOperation(ALUOp.SUB, tempreg, immediate, {signed: false});
        machine.registers[op1.baseReg] = result;

    } else if (instr === "LTR") {
        //load register from op 1 into register from op 2
        let val = machine.registers[op2.baseReg];
        machine.registers[op1.baseReg] = val;
        alu.doOperation(ALUOp.AND, val, val);

    } else if (instr === "WTO") {
        //load fullword register into address in operand 1
        let offsetvalue = baseDisplacement(machine, op1);

        //read length from first 2 bytes of displacemet
        let length = machine.memory.readHalfword(offsetvalue);
        let textoffset = offsetvalue + 2;
        let i = 0;
        let savestring = "";

        while (i < length) {
            let readbyte = machine.memory.readByte(textoffset + i);
            if (readbyte === 0n) {
                break;
            }
            savestring = savestring.concat(String.fromCharCode(ebcdicToAscii(Number(readbyte))));
            i++;
        }
        machine.wto += savestring + '\n';

    } else if (instr === "MR") {
        checkEvenOddReg(op1.baseReg);

        let r1e = op1.baseReg;
        let r1o = nextRegister(op1.baseReg);
        let regval = machine.registers[r1e];
        let reg2val = machine.registers[op2.baseReg];
        let result = alu.doOperation(ALUOp.MUL, regval, reg2val);
        let mask32 = (2n**32n) - 1n;
        machine.registers[r1e] = (result >> 32n) & mask32;
        machine.registers[r1o] = result & mask32;

    } else if (instr === "SR") {
        // Get register values using the same pattern as MR
        let temp1 = machine.registers[op1.baseReg];
        let temp2 = machine.registers[op2.baseReg];

        // Perform subtraction (R1 = R1 - R2)
        machine.registers[op1.baseReg] = alu.doOperation(ALUOp.SUB, temp1, temp2);

    } else if (instr === "AR") {
        let temp1 = machine.registers[op1.baseReg];
        let temp2 = machine.registers[op2.baseReg];

        // Perform addition (R1 = R1 + R2)
        machine.registers[op1.baseReg] = alu.doOperation(ALUOp.ADD, temp1, temp2);

    } else if (instr === "OR") {
        // Get register values 
        const R1 = machine.registers[op1.baseReg];
        const R2 = machine.registers[op2.baseReg];

        machine.registers[op1.baseReg] = alu.doOperation(ALUOp.OR, R1, R2);

    } else if (instr === "BAL") {
        // Save return address in R1 (R1 = address of next instruction)
        machine.registers[op1.baseReg] = BigInt(machine.psw + 1);

        // Calculate branch target (current PSW + displacement)
        let displacement = op2.displacement || 0;
        let targetAddress = machine.psw + displacement;

        // Validate target address
        if (targetAddress < 0 || targetAddress >= machine.parsedCode.length) {
            throw new Error(`BAL: Invalid target address ${targetAddress}`);
        }

        // Debug output
        console.log(`BAL: Saving return PSW ${machine.psw + 1} in R${op1.baseReg}, ` +
            `branching to ${targetAddress} (displacement: ${displacement})`);

        // Set PSW to target address
        machine.psw = targetAddress;

    } else if (instr === "CLC") {
        // Calculate addresses (base + displacement for both operands)
        const addr1 = baseDisplacement(machine, op1);
        const addr2 = baseDisplacement(machine, op2);
        const length = op1.length; // Comparison length in bytes

        let cc = 0; // Default to equal
        for (let i = 0; i < length; i++) {
            const byte1 = machine.memory.readByte(addr1 + i);
            const byte2 = machine.memory.readByte(addr2 + i);

            if (byte1 !== byte2) {
                cc = (byte1 < byte2) ? 1 : 2; // 1=low, 2=high
                break;
            }
        }

        machine.conditionCode = cc;

    } else if (instr === "BCR") {
        const mask = op1.immediate & 0xF; // 4-bit mask
        const targetRegister = op2.baseReg;
        const targetAddress = machine.registers[targetRegister];

        // Check if current CC matches mask (bitwise AND)
        const shouldBranch = (mask & (1 << machine.conditionCode)) !== 0;

        // Debug output
        console.log(`BCR: CC=${machine.conditionCode}, Mask=${mask.toString(2).padStart(4, '0')}, ` +
            `TargetReg=R${targetRegister}(${targetAddress}), Branch=${shouldBranch}`);

        if (shouldBranch) {
            if (targetAddress < 0 || targetAddress >= machine.parsedCode.length) {
                throw new Error(`BCR: Invalid target address ${targetAddress}`);
            }
            machine.psw = Number(targetAddress);
        }

    } else if (instr === "SLR") {
        // Get the values from both registers
        let minuend = machine.registers[op1.baseReg];    // First operand (what we subtract from)
        let subtrahend = machine.registers[op2.baseReg]; // Second operand (what we subtract)
        let result = alu.doOperation(ALUOp.SUB, minuend, subtrahend, {signed: false});

        // Store result in the first register
        machine.registers[op1.baseReg] = result;

    } else if (instr === "BCTR") {
        // Get the count register and branch address register
        let count = machine.registers[op1.baseReg];
        let branchReg = op2.baseReg;

        // Decrement the count register
        count = alu.doOperation(ALUOp.SUB, count, 1n, {setCC: false, signed: false});
        machine.registers[op1.baseReg] = count;

        // Check if count register is not zero
        if (count !== 0n) {
            // Branch: set PSW to the address in the branch register
            machine.psw = Number(machine.registers[branchReg]);
        }

    } else if (instr === "CLR") {
        // Get the values from both registers
        let firstValue = machine.registers[op1.baseReg];
        let secondValue = machine.registers[op2.baseReg];
        alu.doOperation(ALUOp.CMP, firstValue, secondValue, {signed: false});

    } else if (instr === "BASR") {
        // BASR R1,R2
        // Stores return address in R1 and branches to address in R2

        // 1. Save return address (current PSW + 1) in first operand register
        const returnAddress = machine.psw + 1;
        machine.registers[op1.baseReg] = BigInt(returnAddress);

        // 2. Get branch target from second operand register
        const branchTarget = machine.registers[op2.baseReg];

        // 3. Validate branch target
        if (branchTarget < 0 || branchTarget >= machine.parsedCode.length) {
            throw new Error(`Invalid branch target in register R${op2.baseReg} at PSW ${machine.psw}`);
        }

        // 4. Perform the branch by updating PSW
        machine.psw = Number(branchTarget);

        // Optional: Handle special string if needed for debugging
        if (op1.constStr) {
            op1.constStr = `R${op2.baseReg}`; // Indicate source register
        }

    } else if (instr === "CLGR") {  //64-BIT INSTRUCTION
        const val1 = machine.registers[op1.baseReg];
        const val2 = machine.registers[op2.baseReg];
        alu.doOperation(ALUOp.CMP, val1, val2, {bits: 64, signed: false});

    } else if (instr === "LHI") {
        const reg = machine.registers[op1.baseReg];
        const value = BigInt(op2.immediate);
        let maskedValue = reg & 0xFFFF0000n; 
        maskedValue |= value;

        machine.registers[op1.baseReg] = maskedValue;

    } else if (instr === "LA") {
        console.log("Reading ", op2);
        let value = BigInt.asUintN(32, BigInt(baseDisplacement(machine, op2)));
        console.log("value is ", value);
        machine.registers[op1.baseReg] = value;

        //is the second field of LA supposed to be parsed as an immediate?
    } else if (instr === "L") {
        let regval = op1.baseReg;
        let offsetvalue = baseDisplacement(machine, op2);
        let numtoload = machine.memory.readFullword(offsetvalue);

        machine.registers[regval] = numtoload;

    } else if (instr === "SLL") {
        // Shift Left Logical(32) - op2 is a shift COUNT computed via base+displacement
        // arithmetic (no memory access), same as real hardware; only the low 6 bits matter.
        // Zeros shift in from the right, bits shifted out the left are simply lost, and no
        // condition code is set.
        let shiftAmount = baseDisplacement(machine, op2) & 0x3F;
        let value = BigInt.asUintN(32, machine.registers[op1.baseReg]);
        machine.registers[op1.baseReg] = BigInt.asUintN(32, value << BigInt(shiftAmount));

    } else if (instr === "SRL") {
        // Shift Right Logical(32) - zeros shift in from the left, bits shifted out the right
        // are lost. No condition code is set.
        let shiftAmount = baseDisplacement(machine, op2) & 0x3F;
        let value = BigInt.asUintN(32, machine.registers[op1.baseReg]);
        machine.registers[op1.baseReg] = value >> BigInt(shiftAmount);

    } else if (instr === "SLA") {
        // Shift Left Algebraic(32) - the sign bit is preserved rather than shifted out; if a
        // significant bit disagrees with the sign as it gets shifted past that position, it's a
        // fixed-point overflow (CC=3). Shifting the true SIGNED value (not yet clipped to 32
        // bits) and handing the unclipped result to setConditionArithmetic lets its own
        // asIntN-mismatch check detect that overflow exactly, instead of manually tracking which
        // bits crossed the sign position.
        let shiftAmount = baseDisplacement(machine, op2) & 0x3F;
        let signedVal = BigInt.asIntN(32, machine.registers[op1.baseReg]);
        let fullResult = signedVal << BigInt(shiftAmount);
        alu.setConditionArithmetic(fullResult, 32);
        machine.registers[op1.baseReg] = BigInt.asUintN(32, fullResult);

    } else if (instr === "SRA") {
        // Shift Right Algebraic(32) - an arithmetic (sign-extending) right shift; BigInt's >>
        // already does this correctly for negative values, including saturating to all-sign-bits
        // for a shift count past the register's width. Right shifts can never overflow, so this
        // always lands on CC 0/1/2.
        let shiftAmount = baseDisplacement(machine, op2) & 0x3F;
        let signedVal = BigInt.asIntN(32, machine.registers[op1.baseReg]);
        let result = signedVal >> BigInt(shiftAmount);
        alu.setConditionArithmetic(result, 32);
        machine.registers[op1.baseReg] = BigInt.asUintN(32, result);

    } else if (instr === "DS") {
        machine.psw++;
        
        editorHighlight(machine);
        return execute(machine);
        }
    


    if (!machine.didJump) machine.psw++;


    return true;
}


function jump(machine: IMachineState): void {
    let i = 0;
    let found = false;
    console.log("Code Label looking for0: ", machine.parsedCode[machine.psw].operands[0].constStr);
    while (i < machine.parsedCode.length) {
        // if (machine.parsedCode[i].label === machine.parsedCode[machine.psw].label) {
        console.log("Code Label tested: ", machine.parsedCode[i].codeLine.label);
        if (machine.parsedCode[i].codeLine.label === machine.parsedCode[machine.psw].operands[0].constStr) {
            machine.psw = i;
            found = true;
            break;
        } else
            i++;
    }
    if (!found){
        throw new Error(`${machine.parsedCode[machine.psw].spec.mnemonic}: Code Label ${machine.parsedCode[machine.psw].operands[0].constStr} not found in selected section.`);
    }

    machine.didJump = true;
}
export function editorHighlight(machine:IMachineState){
    //Highlighting Text in Editor for PSW
    let temp_psw = machine.psw;
            
    while(machine.parsedCode[temp_psw].spec.format.formatName === 'Dummy') {
        if (++temp_psw >= machine.parsedCode.length) return '';
    }

    const editor = vscode.window.activeTextEditor;
    if(editor){
        const decorations: vscode.DecorationOptions[] = [];      
        let selectionstart = 0;
        const selection = editor.selection;
        if (selection && !selection.isEmpty) {
            selectionstart = selection.start.line;
        
        }
        
        range = new vscode.Range(machine.hiStart+machine.parsedCode[temp_psw].codeLine.lineNum+comment, 0, machine.hiStart+machine.parsedCode[temp_psw].codeLine.lineNum+comment, 72);
        // range = new vscode.Range(selectionstart+machine.psw+comment, 0, selectionstart+machine.psw+comment, 72);
        let line = editor.document.getText(range);
        console.log("selection start: " + selectionstart);
        console.log("code line: " + line);
        while(line.startsWith("*")){
            comment++;
            // range = new vscode.Range(selectionstart+machine.psw+comment, 0, selectionstart+machine.psw+comment, 72);
            range = new vscode.Range(machine.hiStart+machine.parsedCode[temp_psw].codeLine.lineNum+comment, 0, machine.hiStart+machine.parsedCode[temp_psw].codeLine.lineNum+comment, 72);
            line = editor.document.getText(range);
        }
            editor.setDecorations(myDecorationType, [range]);
        
    }
}