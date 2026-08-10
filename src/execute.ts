import IMachineState, { nextRegister, RegisterName, RegisterNames, getCurrentLineIdx, resolveCodeAddress, instructionAddress, RETURN_TO_CALLER_ADDRESS } from "./IMachineState";
import * as vscode from 'vscode';
import { Operand } from "./ParserInterfaces";
import ALU, { ALUOp } from "./ALU";
import { asciiToEbcdic, ebcdicToAscii } from "./Ebcdic";
import { packDecimal, unpackDecimal, zonedToPacked, packedToZoned } from "./Packed";
import { csectParser, computeCsectLayout } from "./CsectParser";

function baseDisplacement(machine: IMachineState, op: Operand) {
    let base = (op.baseReg === 'R0') ? 0 : Number(machine.registers[op.baseReg]);
    let index = ((op.indexReg || 'R0') === 'R0') ? 0 : Number(machine.registers[op.indexReg]);

    return base + index + op.displacement + op.immediate;;
}

// A conditional branch's 4-bit condition mask. The mask is written as the instruction's first
// operand, and both formats that carry one (BC's RX-b, BCR's RR) declare that position as a
// REGISTER - so the parser resolves `BC 8,LABEL`'s mask into baseReg 'R8', and the value is the
// register NUMBER. Reading it from `immediate` instead (as both handlers used to) always produced
// 0, which is why no BC or BCR ever branched.
function conditionMask(op: Operand): number {
    return Math.max(0, RegisterNames.indexOf(op.baseReg)) & 0xF;
}

// Whether a condition mask selects the current condition code. The mask's high bit selects CC 0,
// then 4 selects CC 1, 2 selects CC 2, and 1 selects CC 3 - so the bit to test is (3 - CC), not CC
// itself. BCR had these reversed, which inverted every mask that wasn't all-ones.
function maskSelectsConditionCode(mask: number, conditionCode: number): boolean {
    return (mask & (1 << (3 - conditionCode))) !== 0;
}

// Reads a packed decimal operand's signed value - a =P'...' literal's value is already in
// `immediate` (same as =F'...'), otherwise unpacks `op.length` bytes from memory.
function readPackedOperand(machine: IMachineState, op: Operand): bigint {
    if (op.operandType === 'inline-const-packed') {
        return BigInt(op.immediate);
    }
    const addr = baseDisplacement(machine, op);
    const bytes: number[] = [];
    for (let i = 0; i < op.length; i++) {
        bytes.push(Number(machine.memory.readByte(addr + i)));
    }
    return unpackDecimal(bytes);
}

// Packs `value` into `op.length` bytes and writes it to op's memory field. Returns whether the
// value overflowed that field (high-order digits were dropped), so callers can set CC 3.
function writePackedOperand(machine: IMachineState, op: Operand, value: bigint): boolean {
    const addr = baseDisplacement(machine, op);
    const { bytes, overflow } = packDecimal(value, op.length);
    for (let i = 0; i < bytes.length; i++) {
        machine.memory.writeByte(addr + i, bytes[i]);
    }
    return overflow;
}

// ZAP/AP/SP's shared CC logic: overflow (3) takes priority over sign, since a truncated result's
// sign is meaningless.
function setPackedConditionCode(machine: IMachineState, value: bigint, overflow: boolean) {
    if (overflow) {
        machine.conditionCode = 3;
    } else if (value === 0n) {
        machine.conditionCode = 0;
    } else if (value < 0n) {
        machine.conditionCode = 1;
    } else {
        machine.conditionCode = 2;
    }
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

// Clears editorHighlight's comment-line drift compensation - called whenever code is freshly
// loaded or a different CSECT is activated, rather than inferring "fresh run" from psw === 0
// (psw's starting value now depends on where the highlighted range begins, not always 0).
export function resetExecutionState() {
    comment = 0;
}

export function execute(machine: IMachineState): boolean {

    if (machine.psw >= machine.parsedCode.length) {
        vscode.window.showInformationMessage('Reached End of Selected Code');
        return false;
    }

    // Whether the instruction about to run was reached by an explicit jump/branch, rather than
    // simply falling through from the previous one - read before it gets reset below.
    const arrivedViaJump = machine.didJump;

    const currentLine = getCurrentLineIdx(machine);
    if (currentLine === -1) {
        vscode.window.showInformationMessage('Reached End of Selected Code');
        return false;
    }

    // A branch/jump is honored even when it lands outside the highlighted range (e.g. a call to
    // a subroutine written elsewhere in the same CSECT that the user didn't highlight) - but
    // plain sequential fallthrough past the edge of what was actually selected isn't; that just
    // means whatever comes next in the file isn't part of the highlighted snippet, not that the
    // user meant to keep running it. Only the moment of leaving a still-in-range run this way
    // ends execution - once it's legitimately outside (having jumped there on purpose), it keeps
    // going normally until it falls off the CSECT's own end (caught above) or branches back.
    const inRange = currentLine >= machine.hiStart && currentLine < machine.hiEnd;
    if (!inRange && !arrivedViaJump && machine.wasInRange) {
        vscode.window.showInformationMessage('Reached End of Selected Code');
        return false;
    }
    machine.wasInRange = inRange;

    // Marks this line as part of the executed path (even if it's outside the highlighted range,
    // e.g. a subroutine reached by a branch) so the Code panel can keep syntax-highlighting it
    // permanently instead of only while it's the one currently queued.
    if (!machine.executedLines.includes(currentLine)) {
        machine.executedLines.push(currentLine);
    }

    let ops = machine.parsedCode[machine.psw].operands;
    let op1: Operand = ops[0] || {baseReg: 0};
    let op2: Operand = ops[1] || {baseReg: 0};
    let op3: Operand = ops[2] || {baseReg: 0};
    let instr = machine.parsedCode[machine.psw].codeLine.operation;
    let alu = new ALU(machine);

    machine.didJump = false;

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
        machine.psw = resolveBranchTarget(machine, Number(machine.registers[op1.baseReg]));
        machine.didJump = true;

    } else if (instr === "BAS") {
        // Real return ADDRESS, not a psw index - a matching `BR` resolves it as an address.
        machine.registers[op1.baseReg] = BigInt(returnAddress(machine));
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
        const mask = conditionMask(op1);   //First operand = condition mask
        let targetAddress = 0;

        //Calc target address (base reg + displacement)
        if (op2.baseReg) {
            targetAddress = baseDisplacement(machine, op2);
        } else {
            targetAddress = op2.displacement || 0;
        }

        //check if branch condition is met
        if (maskSelectsConditionCode(mask, machine.conditionCode)) {
            // A real address now, so it goes through the same resolution BR does. Previously this
            // assigned targetAddress straight to psw as if it were an array index - which meant a
            // label operand (carrying no address at all back then) silently branched to
            // instruction 0 instead of the label, so `BC 8,SOMELABEL` never actually worked.
            machine.psw = resolveBranchTarget(machine, targetAddress);
            machine.didJump = true;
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
        if (op1.operandType === 'inline-const-str') {
            // Real z/OS WTO's own inline-message form (`WTO 'HELLO, WORLD!'`) - the text is
            // already known from the source line itself, no WTOPARM-shaped memory to read.
            machine.wto += (op1.constStr ?? '') + '\n';
        } else {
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
        }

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
        // Save the real return address, same as BALR/BASR above.
        machine.registers[op1.baseReg] = BigInt(returnAddress(machine));

        // op2 is a normal base-displacement address operand, so its effective address IS the
        // branch target - it used to be added to psw (an array index) as though the operand were a
        // relative offset, which made a label operand branch to whatever index its displacement
        // happened to equal rather than to the label.
        machine.psw = resolveBranchTarget(machine, baseDisplacement(machine, op2));
        machine.didJump = true;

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
        const mask = conditionMask(op1); // 4-bit mask
        const targetRegister = op2.baseReg;
        const targetAddress = machine.registers[targetRegister];

        // Check if current CC matches mask (bitwise AND)
        const shouldBranch = maskSelectsConditionCode(mask, machine.conditionCode)
            // Per the architecture, R0 as the branch register means "never branch" whatever the
            // mask says - the same rule BASR/BALR/BCTR follow for their own target register.
            && targetRegister !== 'R0';

        if (shouldBranch) {
            // Register holds a real instruction address - resolveBranchTarget validates it (and
            // raises S0C1 if it names nothing), replacing the old psw-index bounds check.
            machine.psw = resolveBranchTarget(machine, Number(targetAddress));
            machine.didJump = true;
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
            // Branch to the real instruction address the branch register holds. Per the real
            // architecture, R0 as the branch register means "don't branch" regardless of the count.
            if (branchReg !== 'R0') {
                machine.psw = resolveBranchTarget(machine, Number(machine.registers[branchReg]));
                machine.didJump = true;
            }
        }

    } else if (instr === "CLR") {
        // Get the values from both registers
        let firstValue = machine.registers[op1.baseReg];
        let secondValue = machine.registers[op2.baseReg];
        alu.doOperation(ALUOp.CMP, firstValue, secondValue, {signed: false});

    } else if (instr === "BASR" || instr === "BALR") {
        // BASR/BALR R1,R2 - stores the return address in R1, then branches to the address in R2.
        // This interpreter doesn't model the one real difference between them (BASR sets the new
        // instruction address's high-order addressing-mode bit from AMODE; BALR doesn't touch
        // it) - both behave identically here.

        // 1. Save the return address - the real byte address of the next instruction, exactly what
        // a real machine's link register holds. A later `BR` back through it resolves by address,
        // so it returns here correctly whether or not this call crossed into another CSECT.
        machine.registers[op1.baseReg] = BigInt(returnAddress(machine));

        // 2. Branch to the address in the second operand register - EXCEPT when R2 names general
        // register 0 specifically (by register NUMBER, not whatever value R0 happens to hold, per
        // the real architecture's own special case). That's the standard idiom for establishing a
        // base register without actually jumping anywhere (`BALR 12,0`) - without this check, R0
        // holding its default value of 0 would resolve to psw index 0 and wrongly jump straight
        // back to the very first instruction instead of just falling through to the next one.
        if (op2.baseReg !== 'R0') {
            machine.psw = resolveBranchTarget(machine, Number(machine.registers[op2.baseReg]));
            machine.didJump = true;
        }

        // Optional: Handle special string if needed for debugging
        if (op1.constStr) {
            op1.constStr = `R${op2.baseReg}`; // Indicate source register
        }

    } else if (instr === "CLGR") {  //64-BIT INSTRUCTION
        const val1 = machine.registers[op1.baseReg];
        const val2 = machine.registers[op2.baseReg];
        alu.doOperation(ALUOp.CMP, val1, val2, {bits: 64, signed: false});

    } else if (instr === "LHI") {
        // Sign-extends the 16-bit immediate to fill the whole register.
        const signExtended = alu.toSigned(BigInt(op2.immediate), 16);
        machine.registers[op1.baseReg] = BigInt.asUintN(32, signExtended);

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
        // Logical left shift - zeros shift in, bits shifted out are lost. No CC.
        let shiftAmount = baseDisplacement(machine, op2) & 0x3F;
        let value = BigInt.asUintN(32, machine.registers[op1.baseReg]);
        machine.registers[op1.baseReg] = BigInt.asUintN(32, value << BigInt(shiftAmount));

    } else if (instr === "SRL") {
        // Logical right shift - zeros shift in, no sign extension, no CC.
        let shiftAmount = baseDisplacement(machine, op2) & 0x3F;
        let value = BigInt.asUintN(32, machine.registers[op1.baseReg]);
        machine.registers[op1.baseReg] = value >> BigInt(shiftAmount);

    } else if (instr === "SLA") {
        // Algebraic left shift - sign bit is preserved; shifting a significant bit past it is a
        // fixed-point overflow (CC=3). Shifting the unclipped signed value first lets
        // setConditionArithmetic's own asIntN-mismatch check detect that overflow directly.
        let shiftAmount = baseDisplacement(machine, op2) & 0x3F;
        let signedVal = BigInt.asIntN(32, machine.registers[op1.baseReg]);
        let fullResult = signedVal << BigInt(shiftAmount);
        alu.setConditionArithmetic(fullResult, 32);
        machine.registers[op1.baseReg] = BigInt.asUintN(32, fullResult);

    } else if (instr === "SRA") {
        // Algebraic right shift - sign-extending; BigInt's >> already does this for negatives.
        // Never overflows, so CC is always 0/1/2.
        let shiftAmount = baseDisplacement(machine, op2) & 0x3F;
        let signedVal = BigInt.asIntN(32, machine.registers[op1.baseReg]);
        let result = signedVal >> BigInt(shiftAmount);
        alu.setConditionArithmetic(result, 32);
        machine.registers[op1.baseReg] = BigInt.asUintN(32, result);

    } else if (instr === "ZAP") {
        // op1 is entirely replaced by op2's value, re-packed to op1's own length.
        const value = readPackedOperand(machine, op2);
        const overflow = writePackedOperand(machine, op1, value);
        setPackedConditionCode(machine, value, overflow);

    } else if (instr === "AP") {
        const result = readPackedOperand(machine, op1) + readPackedOperand(machine, op2);
        const overflow = writePackedOperand(machine, op1, result);
        setPackedConditionCode(machine, result, overflow);

    } else if (instr === "SP") {
        const result = readPackedOperand(machine, op1) - readPackedOperand(machine, op2);
        const overflow = writePackedOperand(machine, op1, result);
        setPackedConditionCode(machine, result, overflow);

    } else if (instr === "CP") {
        // Read-only compare; CC is 0/1/2 only (no write, so overflow can't apply).
        const val1 = readPackedOperand(machine, op1);
        const val2 = readPackedOperand(machine, op2);
        machine.conditionCode = val1 === val2 ? 0 : (val1 < val2 ? 1 : 2);

    } else if (instr === "MP") {
        // Multiplier (op2) must be 1-8 bytes and shorter than op1. No CC.
        if (op2.length > 8 || op2.length >= op1.length) {
            throw new Error("ABEND S0C6. Specification exception.", { cause: "MP requires the multiplier field to be 1-8 bytes and shorter than the multiplicand field." });
        }
        const result = readPackedOperand(machine, op1) * readPackedOperand(machine, op2);
        writePackedOperand(machine, op1, result);

    } else if (instr === "DP") {
        // Divisor (op2) must be 1-8 bytes and shorter than op1 (dividend). Quotient overwrites
        // op1's high-order bytes, remainder its low-order bytes. No CC.
        if (op2.length > 8 || op2.length >= op1.length) {
            throw new Error("ABEND S0C6. Specification exception.", { cause: "DP requires the divisor field to be 1-8 bytes and shorter than the dividend field." });
        }
        const dividend = readPackedOperand(machine, op1);
        const divisor = readPackedOperand(machine, op2);
        if (divisor === 0n) {
            throw new Error("ABEND S0C9. Decimal divide exception.", { cause: "Division by zero." });
        }
        // BigInt division truncates toward zero with the remainder taking the dividend's sign.
        const quotient = dividend / divisor;
        const remainder = dividend % divisor;
        const addr1 = baseDisplacement(machine, op1);
        const quotientLength = op1.length - op2.length;
        const { bytes: quotientBytes } = packDecimal(quotient, quotientLength);
        const { bytes: remainderBytes } = packDecimal(remainder, op2.length);
        for (let i = 0; i < quotientBytes.length; i++) {
            machine.memory.writeByte(addr1 + i, quotientBytes[i]);
        }
        for (let i = 0; i < remainderBytes.length; i++) {
            machine.memory.writeByte(addr1 + quotientLength + i, remainderBytes[i]);
        }

    } else if (instr === "PACK") {
        // Zoned decimal (op2) to packed decimal (op1). No CC.
        const fromAddr = baseDisplacement(machine, op2);
        const zonedBytes: number[] = [];
        for (let i = 0; i < op2.length; i++) {
            zonedBytes.push(Number(machine.memory.readByte(fromAddr + i)));
        }
        const packedBytes = zonedToPacked(zonedBytes, op1.length);
        const toAddr = baseDisplacement(machine, op1);
        for (let i = 0; i < packedBytes.length; i++) {
            machine.memory.writeByte(toAddr + i, packedBytes[i]);
        }

    } else if (instr === "UNPK") {
        // Packed decimal (op2) to zoned decimal (op1). No CC. Destination's last byte gets the
        // source's sign nibble as its zone (the "overpunch" - reads as a letter, not a digit).
        const fromAddr = baseDisplacement(machine, op2);
        const packedBytes: number[] = [];
        for (let i = 0; i < op2.length; i++) {
            packedBytes.push(Number(machine.memory.readByte(fromAddr + i)));
        }
        const zonedBytes = packedToZoned(packedBytes, op1.length);
        const toAddr = baseDisplacement(machine, op1);
        for (let i = 0; i < zonedBytes.length; i++) {
            machine.memory.writeByte(toAddr + i, zonedBytes[i]);
        }

    } else if (instr === "STM") {
        // Stores GR(op1) through GR(op2) as consecutive fullwords starting at op3's address,
        // wrapping from R15 back to R0 if op2's register number is lower than op1's. No CC.
        const startIdx = RegisterNames.indexOf(op1.baseReg);
        const endIdx = RegisterNames.indexOf(op2.baseReg);
        const addr = baseDisplacement(machine, op3);
        let idx = startIdx;
        let offset = 0;
        while (true) {
            machine.memory.writeFullword(addr + offset, machine.registers[RegisterNames[idx]]);
            if (idx === endIdx) break;
            idx = (idx + 1) % 16;
            offset += 4;
        }

    } else if (instr === "LM") {
        // Loads GR(op1) through GR(op2) from consecutive fullwords starting at op3's address,
        // wrapping from R15 back to R0 if op2's register number is lower than op1's. No CC.
        const startIdx = RegisterNames.indexOf(op1.baseReg);
        const endIdx = RegisterNames.indexOf(op2.baseReg);
        const addr = baseDisplacement(machine, op3);
        let idx = startIdx;
        let offset = 0;
        while (true) {
            machine.registers[RegisterNames[idx]] = machine.memory.readFullword(addr + offset);
            if (idx === endIdx) break;
            idx = (idx + 1) % 16;
            offset += 4;
        }

    } else if (instr === "STORAGE_OBTAIN") {
        // Returns its address in R1, per real STORAGE OBTAIN convention. If the length matches
        // an already-allocated DSECT's total size, reuse that DSECT's real address instead of a
        // new block - keeps it consistent with what a later USING/LR and the Fields/Memory panel
        // both point at for that DSECT. No CC.
        const length = Number(machine.registers[op1.baseReg]);
        const matchingDsect = machine.dsectParsed.find(dsect => {
            const totalSize = dsect.reduce((sum, field) => sum + field.bytelength, 0);
            return totalSize === length;
        });
        const addr = matchingDsect ? matchingDsect[0].offset : machine.memory.allocateMemory(length);
        machine.registers.R1 = BigInt(addr);

    } else if (instr === "DS" || instr === "DC") {
        // Pure storage-definition statements - their layout (offset/length) is handled entirely
        // at parse time (see AsmViewProvider's CSECT self-storage table / DsectParser for DSECT
        // fields); a DC's literal initial value isn't modeled into memory yet, so both are plain
        // no-ops here, same as a real assembler treats them as generating data, not code.
        machine.psw++;
        return execute(machine);
        }



    // Whether the instruction that just ran (BEFORE psw moves below) was itself in the
    // highlighted range - captured before it's overwritten, so the look-ahead can tell "just fell
    // through past the edge of the highlighted range" apart from "already continuing normally in
    // subroutine code that was reached by an earlier jump", exactly like the top-of-function check
    // does. Without this, a plain (non-jump) instruction anywhere inside an out-of-range
    // subroutine would look identical to the real fallthrough-past-the-edge case and wrongly end
    // the run.
    const ranFromInRange = machine.wasInRange;

    if (!machine.didJump) machine.psw++;

    // Looks ahead at the position just landed on: if it wouldn't actually run on a further step
    // either (fell off the CSECT's own end, or fell through past the highlighted range's edge
    // without a jump), finalize "reached end" right now - in the SAME step that ran the last real
    // instruction - instead of leaving one extra do-nothing step to discover it. psw resets back
    // to the run's start as of this step rather than one late - that first instruction genuinely
    // IS what a further Step/Run will execute, so it's shown as queued/highlighted like any other
    // real next instruction, not blanked out.
    const atCsectEnd = machine.psw >= machine.parsedCode.length;
    const nextLine = atCsectEnd ? -1 : getCurrentLineIdx(machine);
    const nextInRange = nextLine !== -1 && nextLine >= machine.hiStart && nextLine < machine.hiEnd;
    if (atCsectEnd || nextLine === -1 || (!nextInRange && !machine.didJump && ranFromInRange)) {
        vscode.window.showInformationMessage('Reached End of Selected Code');
        // A cross-CSECT branch (see resolveBranchTarget) can leave a different CSECT active than
        // the one this run actually started in - switch back to it (re-establishing its own
        // addressability, same as a manual CSECT-dropdown switch) before resetting psw against it.
        switchActiveCsect(machine, machine.initialCsectIndex, true);
        machine.psw = machine.initialPsw;
        machine.wasInRange = true;
        machine.lastHighlightedLine = machine.parsedCode[machine.initialPsw]?.codeLine.lineNum ?? -1;
        editorHighlight(machine);
        return false;
    }
    machine.wasInRange = nextInRange;
    machine.lastHighlightedLine = nextLine;
    editorHighlight(machine);

    return true;
}


// Re-slices moduleText for the target CSECT and re-runs csectParser purely for its DSECT/USING
// side effects (base register writes via loadDSECTOffset) - the parsedCode it returns is thrown
// away, since that CSECT's own parsedCode was already built once during the initial Load. Mirrors
// what AsmViewProvider.activateCsect does for a manual CSECT-dropdown switch; re-derives the
// preCode/codeSegment slices from moduleText instead of a cached copy, since execute.ts doesn't
// have access to AsmViewProvider's own private cache of those.
function reestablishCsectAddressing(machine: IMachineState, csectIndex: number) {
    const target = machine.csects[csectIndex];
    const moduleLines = machine.moduleText.split("\n");
    const preCodeLines = moduleLines.slice(0, target.csectStartLine);
    const codeSegmentLines = moduleLines.slice(target.csectStartLine, target.csectEndLine);
    const csectAddresses = new Map(machine.csects.map(c => [c.name, c.loadAddress]));
    try {
        // Re-derives the layout rather than caching it - it's a cheap single scan, and re-running
        // it here keeps this path from needing its own copy of every CSECT's first-pass result.
        // loadAddress is the one thing that must NOT be recomputed: re-allocating would hand back
        // a different block and orphan everything already written into this CSECT's storage.
        const layout = computeCsectLayout(codeSegmentLines);
        csectParser(preCodeLines, codeSegmentLines, machine, csectAddresses, layout, target.loadAddress);
    } catch (e) {
        vscode.window.showErrorMessage((e as Error).message);
    }
}

// Makes csects[index] the active one, mirroring its rawCode/hiStart/hiEnd/parsedCode into the
// top-level fields the rest of execute.ts and the Code panel read - a no-op if it's already
// active, so branching within the same CSECT (the overwhelmingly common case) never re-parses
// anything or touches registers.
function switchActiveCsect(machine: IMachineState, csectIndex: number, reestablishAddressing: boolean) {
    if (csectIndex === machine.activeCsectIndex) return;
    const target = machine.csects[csectIndex];
    machine.activeCsectIndex = csectIndex;
    machine.rawCode = target.rawCode;
    machine.hiStart = target.hiStart;
    machine.hiEnd = target.hiEnd;
    machine.parsedCode = target.parsedCode;
    if (reestablishAddressing) {
        reestablishCsectAddressing(machine, csectIndex);
    }
}

// Resolves a branch target ADDRESS (whatever a register or a resolved symbol actually holds) to
// the psw index execution should continue at. Every code address in this interpreter is a real
// byte address now - a CSECT's own load address plus the offset its location counter assigned the
// instruction - so this is a genuine address lookup, exactly like the hardware loading a new
// instruction address into the PSW, rather than the synthetic index encoding it replaced.
function resolveBranchTarget(machine: IMachineState, address: number): number {
    // The program's entry linkage left this in R14: branching through it returns to the caller,
    // which for this interpreter means the program is finished. Reported as "one past the last
    // instruction" so execute()'s own end-of-code handling takes it from here.
    if (address === RETURN_TO_CALLER_ADDRESS) return machine.parsedCode.length;

    const target = resolveCodeAddress(machine, address);
    if (target === null) {
        throw new Error(`ABEND S0C1. Branch to an invalid instruction address.`, {
            cause: `0x'${(address >>> 0).toString(16).toUpperCase()}' isn't the address of any instruction in a loaded CSECT.`,
        });
    }
    switchActiveCsect(machine, target.csectIndex, true);
    return target.pswIndex;
}

// The real byte address of the instruction psw+1 would run next, for the BAL/BALR/BAS/BASR family
// to save as their return address - the same value a real machine puts in the link register.
function returnAddress(machine: IMachineState): number {
    return instructionAddress(machine, machine.activeCsectIndex, machine.psw + 1) ?? RETURN_TO_CALLER_ADDRESS;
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
        throw new Error(`${machine.parsedCode[machine.psw].spec.mnemonic}: Code Label ${machine.parsedCode[machine.psw].operands[0].constStr} not found in this CSECT.`);
    }

    machine.didJump = true;
}
export function editorHighlight(machine:IMachineState){
    const editor = vscode.window.activeTextEditor;
    // codeLine.lineNum is already an absolute file line, and lastHighlightedLine already accounts
    // for the Dummy-skip/in-range freeze (see execute()) - no extra walk needed here.
    if (machine.lastHighlightedLine < 0) {
        editor?.setDecorations(myDecorationType, []);
        return '';
    }

    if(editor){
        range = new vscode.Range(machine.lastHighlightedLine+comment, 0, machine.lastHighlightedLine+comment, 72);
        let line = editor.document.getText(range);
        while(line.startsWith("*")){
            comment++;
            range = new vscode.Range(machine.lastHighlightedLine+comment, 0, machine.lastHighlightedLine+comment, 72);
            line = editor.document.getText(range);
        }
        editor.setDecorations(myDecorationType, [range]);
    }
}