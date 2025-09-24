import IMachineState, { nextRegister, RegisterName } from "./IMachineState";
import * as vscode from 'vscode';
import { Operand } from "./ParserInterfaces";

/**
 * Encode a value to store in a register or memory according to a specific
 * bit-width. More specifically, adjust for overflows, and twos complement of negative numbers.
 * 
 * @param realValue value calculated by JS arithmetic
 * @param bits desired number of bits in result
 * @returns integer corrected to value between [0, 2**bits)
 */
function encodeNumber(realValue: number, bits: number) {
    const maxValue = Math.pow(2, bits) - 1;
    return (realValue & maxValue) >>> 0;
}

/**
 * Convert a twos complement binary number into a JS number 
 * Only necessary for signed operations
 * 
 * @param value value from memory/register
 * @param bits bit width
 * @returns a JS number
 */
function decodeNumber(value: number, bits: number) {
    const maxSigned = Math.pow(2, bits - 1) - 1;

    if (value > maxSigned) {
        value -= Math.pow(2, bits);
    }
    return value;
}


export function execute(machine: IMachineState): boolean {
    if (machine.psw === machine.parsedCode.length) {
        return false;
    }
    let op = machine.parsedCode[machine.psw].operands;
    let instr = machine.parsedCode[machine.psw].codeLine.operation;



    if (instr === "MVC") {

        let length = op[0].length ?? 1;

        for (let i = 0; i < length; i++) {
            let char;
            if (op[1].operandType === 'inline-const-str') {
                char = (op[1].constStr || '                                                         ').codePointAt(i);
            } else {
                let addr = machine.registers[op[1].baseReg] + (op[1].displacement || 0) + i;
                char = machine.memory.readByte(addr);
            }
            // console.log
            let addr = machine.registers[op[0].baseReg] + (op[0].displacement || 0) + i;
            machine.memory.writeByte(addr, char || 0);
        }

        machine.psw++;
    } else if (instr === "XC") {

        let length = op[0].length ?? 1;

        for (let i = 0; i < length; i++) {
            let char;
            if (op[1].operandType === 'inline-const-str') {
                char = (op[1].constStr || '                                                         ').codePointAt(i);
            } else {
                let addr = machine.registers[op[1].baseReg] + (op[1].displacement || 0) + i;
                char = machine.memory.readByte(addr);
            }

            let addr = machine.registers[op[0].baseReg] + (op[0].displacement || 0) + i;
            let cur = machine.memory.readByte(addr);
            cur = cur ^ (char || 0);
            machine.memory.writeByte(addr, cur);
        }

        machine.psw++;
    } else if (instr === "ST") {

        //get register
        let fromregister = machine.registers[op[0].baseReg];

        //load fullword register into address in operand 1
        let toregister = machine.registers[op[1].baseReg];
        let tempdisplace = op[1].displacement || 0;
        let offsetvalue = toregister + tempdisplace;



        //write the fullword
        machine.memory.writeFullword(offsetvalue, fromregister);



        machine.psw++;
    } else if (instr === "LR") {

        //set register in operand 0 to register in operand 1
        machine.registers[op[0].baseReg] = machine.registers[op[1].baseReg];

        machine.psw++;
    } else if (instr === "STH") {


        //get register
        let fromregister = machine.registers[op[0].baseReg];

        //load fullword register into address in operand 1
        let toregister = machine.registers[op[1].baseReg];
        let tempdisplace = op[1].displacement || 0;
        let offsetvalue = toregister + tempdisplace;

        //write the fullword
        machine.memory.writeHalfword(offsetvalue, fromregister);

        machine.psw++;
    } else if (instr === "STC") {


        //get register
        let fromregister = machine.registers[op[0].baseReg];

        //load fullword register into address in operand 1
        let toregister = machine.registers[op[1].baseReg];
        let tempdisplace = op[1].displacement || 0;
        let offsetvalue = toregister + tempdisplace;


        //write the fullword
        machine.memory.writeByte(offsetvalue, fromregister);

        machine.psw++;
    } else if (instr === "C") {

        //get register
        let registerval = machine.registers[op[0].baseReg];

        //load fullword register into address in operand 1
        let toregister = machine.registers[op[1].baseReg];
        let tempdisplace = op[1].displacement || 0;
        let offsetvalue = toregister + tempdisplace;

        let tempcompval = machine.memory.readFullword(offsetvalue);
        machine.statusBits = registerval - tempcompval;

        machine.psw++;
    } else if (instr === "CR") {
        //get register
        let registerval1 = machine.registers[op[0].baseReg];
        let registerval2 = machine.registers[op[1].baseReg];


        machine.statusBits = registerval1 - registerval2;
        machine.psw++;
    } else if (instr === "JZ") {
        if (machine.statusBits === 0)
            jump(machine);
        else
            machine.psw++;
    } else if (instr === "JNZ") {
        if (machine.statusBits !== 0)
            jump(machine);
        else
            machine.psw++;

    } else if (instr === "J") {
        jump(machine);

    } else if (instr === "BR") {
        machine.psw = machine.registers[op[0].baseReg];

    } else if (instr === "BAS") {
        machine.registers[op[0].baseReg] = machine.psw + 1;
        op[0].constStr = op[1].constStr;
        jump(machine);

    } else if (instr === "XR") {
        let temp = machine.registers[op[1].baseReg] ^ machine.registers[op[0].baseReg];
        machine.registers[op[0].baseReg] = temp;
        machine.psw++;
    } else if (instr === "A") {
        let literalVal;
        if (op[1].operandType === "inline-const-num") {
            literalVal = op[1].immediate;
        } else {
            //If its a label within the dsect, you must get the dxbaddress.
            //load fullword register into address in operand 1
            let toregister = machine.registers[op[1].baseReg];
            let tempdisplace = op[1].displacement || 0;
            let offsetvalue = toregister + tempdisplace;

            literalVal = machine.memory.readFullword(offsetvalue);
        }

        let testval = machine.registers[op[0].baseReg];
        testval = decodeNumber(testval, 32);
        literalVal = decodeNumber(literalVal, 32);
        testval += literalVal;
        machine.registers[op[0].baseReg] = encodeNumber(testval, 32);
        //Sets the condition code.
        if (testval === 0) {
            machine.statusBits = 0;
        } else if (testval < 0) {
            machine.statusBits = 1;
        } else if (testval > 0) {
            machine.statusBits = 2;
        } else {
            //Instruction overloaded, other cases
            //not met.
            machine.statusBits = 3;
        }
        machine.psw++;
    } else if (instr === "S") {
        let literalVal;
        if (op[1].operandType === "inline-const-num") {
            literalVal = op[1].immediate;
        } else {
            //If its a label within the dsect, you must get the dxbaddress.
            //load fullword register into address in operand 1
            let toregister = machine.registers[op[1].baseReg];
            let tempdisplace = op[1].displacement || 0;
            let offsetvalue = toregister + tempdisplace;
            literalVal = machine.memory.readFullword(offsetvalue);
        }

        let testval = machine.registers[op[0].baseReg];
        testval = decodeNumber(testval, 32);
        literalVal = decodeNumber(literalVal, 32);
        testval -= literalVal;
        machine.registers[op[0].baseReg] = encodeNumber(testval, 32);

        //Sets the condition code.
        if (testval === 0) {
            machine.statusBits = 0;
        } else if (testval < 0) {
            machine.statusBits = 1;
        } else if (testval > 0) {
            machine.statusBits = 2;
        } else {
            //Instruction overloaded, other cases
            //not met.
            machine.statusBits = 3;
        }
        machine.psw++;
    } else if (instr === "M") {
        let literalVal;
        if (op[1].operandType === "inline-const-num") {
            literalVal = op[1].immediate;
        } else {
            //If its a label within the dsect, you must get the dxbaddress.
            //load fullword register into address in operand 1
            let toregister = machine.registers[op[1].baseReg];
            let tempdisplace = op[1].displacement || 0;
            let offsetvalue = toregister + tempdisplace;
            literalVal = machine.memory.readFullword(offsetvalue);
        }

        let reg1 = op[0].baseReg;
        let reg2 = nextRegister(reg1);
        let testval = machine.registers[reg1];
        testval = decodeNumber(testval, 32);
        literalVal = decodeNumber(literalVal, 32);
        testval *= literalVal;
        let encoded = encodeNumber(testval, 64);
        let mask = Math.pow(2, 32) - 1;
        machine.registers[reg1] = encoded & mask;
        machine.registers[reg2] = (encoded & (mask << 32)) >> 32;

        //Sets the condition code.
        if (testval === 0) {
            machine.statusBits = 0;
        } else if (testval < 0) {
            machine.statusBits = 1;
        } else if (testval > 0) {
            machine.statusBits = 2;
        } else {
            //Instruction overloaded, other cases
            //not met.
            machine.statusBits = 3;
        }
        machine.psw++;
    } else if (instr === "D") {
        let literalVal;

        let dividend, divisor, quotient, remainder;

        let evenReg = op[0].baseReg;
        let oddReg = nextRegister(evenReg);

        if (op[1].operandType === "inline-const-num") {
            literalVal = op[1].immediate;
        } else {
            //If its a label within the dsect, you must get the dxbaddress.
            //load fullword register into address in operand 1
            let toregister = machine.registers[op[1].baseReg];
            let tempdisplace = op[1].displacement || 0;
            let offsetvalue = toregister + tempdisplace;

            literalVal = machine.memory.readFullword(offsetvalue);
        }
        dividend = (machine.registers[evenReg] << 32) + machine.registers[oddReg];
        divisor = literalVal;
        quotient = Math.floor(dividend / divisor);
        remainder = dividend % divisor - 1; //Off by 1 sometimes???   

        machine.registers[evenReg] = remainder;
        machine.registers[oddReg] = quotient;
        //Does not set the condition code.
        machine.psw++;
    } else if (instr === "AHI") {
        let temp = 0;

        temp = machine.registers[op[0].baseReg];

        let temp2 = op[1].immediate || 0;

        machine.registers[op[0].baseReg] = temp + temp2;

        machine.psw++;
    } else if (instr === "DR") {
        let evenReg = op[0].baseReg;
        let oddReg = nextRegister(evenReg);

        let dividend = (machine.registers[evenReg] << 32) + machine.registers[oddReg];
        let divisor = machine.registers[op[1].baseReg];
        let quotient = Math.floor(dividend / divisor);
        let remainder = dividend % divisor;

        machine.registers[evenReg] = remainder;
        machine.registers[oddReg] = quotient;
        machine.psw++;
    } else if (instr === "BC") {
        let conditionMask = op[0].immediate || 0;   //First operand = condition mask
        let targetAddress = 0;

        //Calc target address (base reg + displacement)
        if (op[1].baseReg) {
            let baseReg = machine.registers[op[1].baseReg] || 0;
            let displacement = op[1].displacement || 0;
            targetAddress = baseReg + displacement;
        } else {
            targetAddress = op[1].displacement || 0;
        }

        //check if branch condition is met 
        let shouldBranch = (conditionMask & (1 << (3 - machine.statusBits))) !== 0;  // Changed === to !==
        if (shouldBranch) {
            //Branch: set psw to target address
            machine.psw = targetAddress;
        } else {
            //No branch: continue to next instruction
            machine.psw++;
        }
    } else if (instr === "LLC") {

        //get register

        //load fullword register into address in operand 1
        let toregister = machine.registers[op[1].baseReg];
        let tempdisplace = op[1].displacement || 0;
        let offsetvalue = toregister + tempdisplace;


        //write the fullword
        machine.registers[op[0].baseReg] = machine.memory.readByte(offsetvalue);

        machine.psw++;
    } else if (instr === "SLFI") {

        //get value from register
        let tempreg = machine.registers[op[0].baseReg];

        //subtract immediate value and save into temp var
        tempreg = tempreg - (op[1].immediate || 1);

        //set register to new value
        console.log("Result: %d", tempreg);
        console.log("Encode: %d", encodeNumber(tempreg, 32));
        machine.registers[op[0].baseReg] = encodeNumber(tempreg, 32);
        machine.psw++;
    } else if (instr === "LTR") {

        //load register from op 1 into register from op 2
        machine.registers[op[0].baseReg] = machine.registers[op[1].baseReg];
        //get value to test
        let testval = machine.registers[op[0].baseReg];

        //set status bit depending on testval
        if (testval > 0) {
            machine.statusBits = 2;
        } else if (testval === 0) {
            machine.statusBits = 0;
        } else {
            machine.statusBits = 1;
        }
        machine.psw++;
    } else if (instr === "WTO") {

        //load fullword register into address in operand 1
        let toregister = machine.registers[op[0].baseReg];
        let tempdisplace = op[0].displacement || 0;
        let offsetvalue = toregister + tempdisplace;

        //read length from first 2 bytes of displacemet
        let length = machine.memory.readHalfword(offsetvalue);
        let textoffset = offsetvalue + 2;
        let i = 0;
        let savestring = "";

        while (i < length) {
            let readbyte = machine.memory.readByte(textoffset + i);
            if (readbyte === 0) {
                break;
            }
            savestring = savestring.concat(String.fromCharCode(readbyte));
            i++;
        }
        machine.wto += savestring + '\n';
        machine.psw++;
    } else if (instr === "MR") {
        let temp1 = machine.registers[op[0].baseReg];
        let temp2 = machine.registers[op[1].baseReg];

        //Multiply first register by the second register
        machine.registers[op[0].baseReg] = temp1 * temp2;

        //Condition code
        let result = machine.registers[op[0].baseReg];
        if (result === 0) {
            machine.statusBits = 0;
        } else if (result < 0) {
            machine.statusBits = 1;
        } else {
            machine.statusBits = 2;
        }
        machine.psw++;
    } else if (instr === "SR") {
        // Get register values using the same pattern as MR
        let temp1 = machine.registers[op[0].baseReg];
        let temp2 = machine.registers[op[1].baseReg];

        // Perform subtraction (R1 = R1 - R2)
        machine.registers[op[0].baseReg] = temp1 - temp2;

        // Condition code - identical structure to MR
        let result = machine.registers[op[0].baseReg];
        if (result === 0) {
            machine.statusBits = 0;  // Zero
        } else if (result < 0) {
            machine.statusBits = 1;  // Negative
        } else {
            machine.statusBits = 2;  // Positive
        }
        machine.psw++;
    } else if (instr === "AR") {
        let temp1 = machine.registers[op[0].baseReg];
        let temp2 = machine.registers[op[0].baseReg];

        //Add second register to the first register 
        machine.registers[op[0].baseReg] = temp1 + temp2;

        //Condition code
        let result = machine.registers[op[0].baseReg];
        if (result === 0) {
            machine.statusBits = 0;
        } else if (result < 0) {
            machine.statusBits = 1;
        } else {
            machine.statusBits = 2;
        }
        machine.psw++;
    } else if (instr === "OR") {
        // Get register values 
        const R1 = op[0].baseReg;
        const R2 = op[1].baseReg;

        // Perform bitwise OR
        machine.registers[R1] = machine.registers[R1] | machine.registers[R2];

        // Set condition code 
        const result = machine.registers[R1];
        if (result === 0) {
            machine.statusBits = 0;  // Zero
        } else if (result < 0) {    // Check sign bit
            machine.statusBits = 1; // Negative
        } else {
            machine.statusBits = 2; // Positive
        }

        // Debug output
        console.log(`OR: R${R1} | R${R2} = ${result.toString(16).toUpperCase()}h, CC=${machine.statusBits}`);

        machine.psw++;
    } else if (instr === "BAL") {
        // Save return address in R1 (R1 = address of next instruction)
        machine.registers[op[0].baseReg] = machine.psw + 1;

        // Calculate branch target (current PSW + displacement)
        let displacement = op[1].displacement || 0;
        let targetAddress = machine.psw + displacement;

        // Validate target address
        if (targetAddress < 0 || targetAddress >= machine.parsedCode.length) {
            throw new Error(`BAL: Invalid target address ${targetAddress}`);
        }

        // Debug output
        console.log(`BAL: Saving return PSW ${machine.psw + 1} in R${op[0].baseReg}, ` +
            `branching to ${targetAddress} (displacement: ${displacement})`);

        // Set PSW to target address
        machine.psw = targetAddress;
    } else if (instr === "CLC") {
        // Calculate addresses (base + displacement for both operands)
        const addr1 = (machine.registers[op[0].baseReg] + (op[0].displacement || 0)) & 0xFFFFFFFF;
        const addr2 = (machine.registers[op[1].baseReg] + (op[1].displacement || 0)) & 0xFFFFFFFF;
        const length = op[0].length; // Comparison length in bytes

        let cc = 0; // Default to equal
        for (let i = 0; i < length; i++) {
            const byte1 = machine.memory.readByte(addr1 + i);
            const byte2 = machine.memory.readByte(addr2 + i);

            if (byte1 !== byte2) {
                cc = (byte1 < byte2) ? 1 : 2; // 1=low, 2=high
                break;
            }
        }

        machine.statusBits = cc;

        // Debug output
        console.log(`CLC: [${addr1.toString(16)}:${length}] vs [${addr2.toString(16)}] → CC=${cc}`);

        machine.psw++;
    } else if (instr === "BCR") {
        const mask = op[0].immediate & 0xF; // 4-bit mask
        const targetRegister = op[1].baseReg;
        const targetAddress = machine.registers[targetRegister];

        // Check if current CC matches mask (bitwise AND)
        const shouldBranch = (mask & (1 << machine.statusBits)) !== 0;

        // Debug output
        console.log(`BCR: CC=${machine.statusBits}, Mask=${mask.toString(2).padStart(4, '0')}, ` +
            `TargetReg=R${targetRegister}(${targetAddress}), Branch=${shouldBranch}`);

        if (shouldBranch) {
            if (targetAddress < 0 || targetAddress >= machine.parsedCode.length) {
                throw new Error(`BCR: Invalid target address ${targetAddress}`);
            }
            machine.psw = targetAddress;
        } else {
            machine.psw++; // Continue sequentially
        }
    } else if (instr === "SPM") {
        const sourceReg = op[0].baseReg;

        // Only bits 0-3 of the register are used (CC + program mask)
        const newMask = machine.registers[sourceReg] & 0xF;

        // Save current PSW bits 0-3
        const oldMask = machine.psw & 0xF;

        // Update PSW condition code and mask bits (bits 0-3)
        machine.psw = (machine.psw & 0xFFFFFFF0) | newMask;

        // Debug output
        console.log(`SPM: R${sourceReg}=${newMask.toString(2).padStart(4, '0')} ` +
            `(Old PSW mask=${oldMask.toString(2).padStart(4, '0')})`);

        machine.psw++; // To increment PSW
    } else if (instr === "LTDR") {
        // Get the source register value
        let sourceValue = machine.registers[op[1].baseReg];

        // Load the value into the destination register
        machine.registers[op[0].baseReg] = sourceValue;

        // Test the value and set condition code
        if (sourceValue === 0) {
            machine.statusBits = 0; // Zero
        } else if (sourceValue < 0) {
            machine.statusBits = 1; // Negative
        } else {
            machine.statusBits = 2; // Positive
        }

        machine.psw++;
    } else if (instr === "SLR") {
        // Get the values from both registers
        let minuend = machine.registers[op[0].baseReg];    // First operand (what we subtract from)
        let subtrahend = machine.registers[op[1].baseReg]; // Second operand (what we subtract)

        // Perform unsigned subtraction
        let result = minuend - subtrahend;

        // Store result in the first register
        machine.registers[op[0].baseReg] = result;

        // Set condition code based on the result
        if (result === 0) {
            machine.statusBits = 0; // Zero/Equal
        } else if (minuend < subtrahend) {
            machine.statusBits = 1; // Borrow occurred (first < second)
        } else {
            machine.statusBits = 2; // No borrow (first > second)
        }

        machine.psw++;
    } else if (instr === "BCTR") {
        // Get the count register and branch address register
        let countReg = op[0].baseReg;
        let branchReg = op[1].baseReg;

        // Decrement the count register
        machine.registers[countReg] = machine.registers[countReg] - 1;

        // Check if count register is not zero
        if (machine.registers[countReg] !== 0) {
            // Branch: set PSW to the address in the branch register
            machine.psw = machine.registers[branchReg];
        } else {
            // Count reached zero, continue to next instruction
            machine.psw++;
        }

    } else if (instr === "CLR") {
        // Get the values from both registers
        let firstValue = machine.registers[op[0].baseReg];
        let secondValue = machine.registers[op[1].baseReg];

        // Perform unsigned (logical) comparison
        let result;
        if (firstValue === secondValue) {
            result = 0; // Equal
        } else if (firstValue < secondValue) {
            result = 1; // Low (first < second)
        } else {
            result = 2; // High (first > second)
        }

        // Set condition code based on comparison
        machine.statusBits = result;

        machine.psw++;
    } else if (instr === "BASR") {
        // BASR R1,R2
        // Stores return address in R1 and branches to address in R2

        // 1. Save return address (current PSW + 1) in first operand register
        const returnAddress = machine.psw + 1;
        machine.registers[op[0].baseReg] = returnAddress;

        // 2. Get branch target from second operand register
        const branchTarget = machine.registers[op[1].baseReg];

        // 3. Validate branch target
        if (branchTarget < 0 || branchTarget >= machine.parsedCode.length) {
            throw new Error(`Invalid branch target in register R${op[1].baseReg} at PSW ${machine.psw}`);
        }

        // 4. Perform the branch by updating PSW
        machine.psw = branchTarget;

        // Optional: Handle special string if needed for debugging
        if (op[0].constStr) {
            op[0].constStr = `R${op[1].baseReg}`; // Indicate source register
        }
    } else if (instr === "CLGR") {  //64-BIT INSTRUCTION
        // CLGR R1,R2 - Compare Logical 

        // Get values 
        const val1 = BigInt(machine.registers[op[0].baseReg]) & 0xFFFFFFFFFFFFFFFFn;
        const val2 = BigInt(machine.registers[op[1].baseReg]) & 0xFFFFFFFFFFFFFFFFn;

        // Perform comparison and set condition code
        if (val1 === val2) {
            machine.statusBits = 0;  // Equal
        } else if (val1 > val2) {
            machine.statusBits = 2;  // First operand is higher
        } else {
            machine.statusBits = 1;  // First operand is lower
        }

        machine.psw++;
    }
    else if (instr === "LHI") {
        const reg = op[0].baseReg;
        const value = op[1].immediate;
        const maskedValue = value & 0xFFFFFFFF;  // Proper 32-bit unsigned wraparound
        machine.registers[reg] = maskedValue;
        console.log(`LHI: ${reg} = ${maskedValue.toString(16).toUpperCase().padStart(8, '0')}`);
        machine.psw++;
    } else if (instr === "LA") {

        //get register
        let dest = op[0].baseReg;
        let src = machine.registers[op[1].baseReg];
        src += op[1].immediate || 0;
        src += op[1].displacement || 0;

        machine.registers[dest] = src;

        //is the second field of LA supposed to be parsed as an immediate?

        machine.psw++;
    } else if (instr === "L") {

        //L   R8,TEST_DC1

        let regval = op[0].baseReg;

        //load fullword register into address in operand 1
        let srcAddr = machine.registers[op[1].baseReg];
        let srcDisp = op[1].displacement || 0;
        let offsetvalue = srcAddr + srcDisp;

        let numtoload = machine.memory.readFullword(offsetvalue);

        //console.log(numtoload, "here");

        machine.registers[regval] = numtoload;



        machine.psw++;


    } else if (instr === "DS") {
        machine.psw++;
        return execute(machine);
    } else if (instr === "AGR") {

        machine.registers[op[0].baseReg] = machine.registers[op[0].baseReg] + machine.registers[op[1].baseReg];

        let testval = machine.registers[op[0].baseReg];

        if (testval === 0) {
            machine.statusBits = 0;
        } else if (testval < 0) {
            machine.statusBits = 1;
        } else if (testval > 0) {
            machine.statusBits = 2;
        } else {
            machine.statusBits = 3;
        }

        machine.psw++;

    } else if (instr === "SGR") {

        machine.registers[op[0].baseReg] = machine.registers[op[0].baseReg] - machine.registers[op[1].baseReg];

        let testval = machine.registers[op[0].baseReg];

        if (testval === 0) {
            machine.statusBits = 0;
        } else if (testval < 0) {
            machine.statusBits = 1;
        } else if (testval > 0) {
            machine.statusBits = 2;
        } else {
            machine.statusBits = 3;
        }

        machine.psw++;

    } else if (instr === "CGR") {

        //get register
        let registerval1 = machine.registers[op[0].baseReg];
        let registerval2 = machine.registers[op[1].baseReg];


        if (registerval1 === registerval2) {
            machine.statusBits = 0;
        } else if (registerval1 < registerval2) {
            machine.statusBits = 1;
        } else if (registerval1 > registerval2) {
            machine.statusBits = 2;
        } else {//The condition code cannot be set to 3

            //No change to condition code
            //need to maintain current state of
            //condition code for next instruction
            machine.statusBits = machine.statusBits;
        }

        console.log(machine.statusBits, "CGR");

        machine.psw++;
    } else if (instr === "NGR") {

        /* 
          This performs the logical operation AND. The operations between pairs
          of bits produce a result depending only on the values of the two
          bits participating in the operation. Within the logic of this instruction
          specifically, if both registers contain a value that is not null,
          then the condition code is 1, if either one is null, then the 
          condition code is 0.
    
          AND 0 1
            0 0 0
            1 0 1
    
           2 0010
           3 0011
           0010 => 2 => initlize op[0] with 2
    
        */


        //Value within registers are translated into binary representation.
        //Binary representations are compared by bits
        //Based on logical operation, bits are manipulated

        let binaryMap = new Map();

        binaryMap.set(0, '0000'),
            binaryMap.set(1, '0001'),
            binaryMap.set(2, '0010'),
            binaryMap.set(3, '0011'),
            binaryMap.set(4, '0100'),
            binaryMap.set(5, '0101'),
            binaryMap.set(6, '0110'),
            binaryMap.set(7, '0111'),
            binaryMap.set(8, '1000'),
            binaryMap.set(9, '1001'),
            binaryMap.set(10, '1010'),
            binaryMap.set(11, '1011'),
            binaryMap.set(12, '1100'),
            binaryMap.set(13, '1101'),
            binaryMap.set(14, '1110'),
            binaryMap.set(15, '1111');

        let numMap = new Map();

        numMap.set('0000', 0),
            numMap.set('0001', 1),
            numMap.set('0010', 2),
            numMap.set('0011', 3),
            numMap.set('0100', 4),
            numMap.set('0101', 5),
            numMap.set('0110', 6),
            numMap.set('0111', 7),
            numMap.set('1000', 8),
            numMap.set('1001', 9),
            numMap.set('1010', 10),
            numMap.set('1011', 11),
            numMap.set('1100', 12),
            numMap.set('1101', 13),
            numMap.set('1110', 14),
            numMap.set('1111', 15);


        let registerval1 = machine.registers[op[0].baseReg];
        let registerval2 = machine.registers[op[1].baseReg];

        let binaryval1, binaryval2;

        if (binaryMap.has(registerval1)) {
            binaryval1 = binaryMap.get(registerval1);
        }

        if (binaryMap.has(registerval2)) {
            binaryval2 = binaryMap.get(registerval2);
        }

        let getBits = [];

        let binaryArray: string[][] = [
            [binaryval1[0], binaryval2[0]],
            [binaryval1[1], binaryval2[1]],
            [binaryval1[2], binaryval2[2]],
            [binaryval1[3], binaryval2[3]],
        ];


        for (let it = 0; it < binaryArray.length; it++) {
            for (let jt = 0; jt < binaryArray[it].length - 1; jt++) {

                if (binaryArray[it][jt] === '0' && binaryArray[it][jt + 1] === '0') {
                    getBits.push(0);
                } else if (binaryArray[it][jt] === '1' && binaryArray[it][jt + 1] === '1') {
                    getBits.push(1);
                } else if (binaryArray[it][jt] === '0' && binaryArray[it][jt + 1] === '1') {
                    getBits.push(0);
                } else if (binaryArray[it][jt] === '1' && binaryArray[it][jt + 1] === '0') {
                    getBits.push(0);
                } else {
                    continue;
                }
            }
        }

        console.log("LOGICAL OPERAND AND");

        console.log(registerval1, binaryval1, "Binary Representation of op[0]");

        console.log(registerval2, binaryval2, "Binary Representation of op[1]");

        console.log(getBits.join(''), "=> Binary Representation after Logical Operation");

        let BinaryVal = getBits.join('');

        let numVal;

        if (numMap.has(BinaryVal)) {
            numVal = numMap.get(BinaryVal);
        }

        console.log(numVal, "Binary to Numeric Representation");

        machine.registers[op[0].baseReg] = numVal;


        //If value isn't zero
        if (numVal !== 0) {
            machine.statusBits = 1;
        } else { //If the value is zero
            machine.statusBits = 0;
        }


        console.log(machine.statusBits, "NGR");

        machine.psw++;
    } else if (instr === "OGR") {

        /*
          This performs the logical operation OR. The operations between pairs
          of bits produce a result depending only on the values of the two
          bits participating in the operation.
    
          OR 0 1
           0 0 1
           1 1 1
    
           2 0010
           3 0011
             0011 => 3 op[0] is initialize with 3
    
        */

        /*
        I'm attempting to figure out how I could represent base ten
        numerical values into their binary representations without
        having to create a huge map. Not every binary representation
        is going to be four bits. 
        */

        let binaryMap = new Map();

        binaryMap.set(0, '0000'),
            binaryMap.set(1, '0001'),
            binaryMap.set(2, '0010'),
            binaryMap.set(3, '0011'),
            binaryMap.set(4, '0100'),
            binaryMap.set(5, '0101'),
            binaryMap.set(6, '0110'),
            binaryMap.set(7, '0111'),
            binaryMap.set(8, '1000'),
            binaryMap.set(9, '1001'),
            binaryMap.set(10, '1010'),
            binaryMap.set(11, '1011'),
            binaryMap.set(12, '1100'),
            binaryMap.set(13, '1101'),
            binaryMap.set(14, '1110'),
            binaryMap.set(15, '1111');

        let numMap = new Map();

        numMap.set('0000', 0),
            numMap.set('0001', 1),
            numMap.set('0010', 2),
            numMap.set('0011', 3),
            numMap.set('0100', 4),
            numMap.set('0101', 5),
            numMap.set('0110', 6),
            numMap.set('0111', 7),
            numMap.set('1000', 8),
            numMap.set('1001', 9),
            numMap.set('1010', 10),
            numMap.set('1011', 11),
            numMap.set('1100', 12),
            numMap.set('1101', 13),
            numMap.set('1110', 14),
            numMap.set('1111', 15);



        let registerval1 = machine.registers[op[0].baseReg];
        let registerval2 = machine.registers[op[1].baseReg];

        console.log(registerval1, "op[0]");

        console.log(registerval2, "op[1]");

        //Splitting the binary values into a character
        //array will eliminate the need to hardcode
        //the initialization of the 2d array.

        let binaryval1, binaryval2;

        if (binaryMap.has(registerval1)) {
            binaryval1 = binaryMap.get(registerval1);
        }


        console.log("binaryval1 below");

        //Attempting to split the binary values
        //into sperate values.
        let binArray1 = binaryval1.split("");

        console.log(binaryval1);


        if (binaryMap.has(registerval2)) {
            binaryval2 = binaryMap.get(registerval2);
        }

        console.log("binaryval2 below");

        //Attempting to split the binary values into
        //seperate values.
        let binArray2 = binaryval2.split("");

        console.log(binaryval2);
        /* 
             for(let it = 0; it <= binArray1.length; it++) {
                for(let jt = 0; jt <= binArray2.length; jt++) {
        
        
                }
             }
            */

        //Declare the 2d array that will be initilized
        let binaryArray: number[][] = [];

        //Trying to initilize the 2d array, but unfortunatly
        //the instruction doesn't execute.
        for (let it = 0; it <= binaryval1.length; it++) {
            binaryArray[it][0] = binaryval1[it];
            console.log("binary array:", binaryArray);
        }

        console.log("final binary array:", binaryArray);

        /*   
          // let getBits = [];
       
          /*  let binaryArray: string[][] = ;
       
           for(let it = 0; it <= binArray1.length; it++) {
       
             binaryArray[it][0] = it;
           
           } */



        //let binaryArray;
        /* 
            let jt = 0, it = 0;
        
            while(binaryval1 !== null) {
              while(binaryval2 !== null) {  
                binaryArray: string[][] = [
                  [binaryval1[it], binaryval2[jt]]
                ];
                it++;
              }
              jt++;
            }
        
        
              for(let it = 0; it < binaryArray.length; it++) {
                for(let jt = 0; jt < binaryArray[it].length - 1; jt++) {
              
                  if (binaryArray[it][jt] === '0' && binaryArray[it][jt + 1] === '0') {
                    getBits.push(0);
                  } else if (binaryArray[it][jt] === '1' && binaryArray[it][jt + 1] === '1') {
                    getBits.push(1);
                  } else if (binaryArray[it][jt] === '0' && binaryArray[it][jt + 1] === '1') {
                    getBits.push(1);
                  } else if (binaryArray[it][jt] === '1' && binaryArray[it][jt + 1] === '0') {
                    getBits.push(1);
                  } else {
                    continue;
                  }
                  
                }
              }
              
              
        
              console.log("LOGICAL OPERAND OR");
        
              console.log(registerval1, binaryval1, "Binary Representation of op[0]");
        
              console.log(registerval2, binaryval2, "Binary Representation of op[1]");
        
              console.log(getBits.join(''), "=> Binary Representation after Logical Operation");
        
              let BinaryVal = getBits.join('');
        
              let numVal;
        
              if (numMap.has(BinaryVal)) {
                numVal = numMap.get(BinaryVal);
              }
        
              console.log(numVal, "Binary to Numeric Representation");
        
              machine.registers[op[0].baseReg] = numVal; 
        
        
            //If value isn't zero
              if (numVal !== 0) {      
                machine.statusBits = 1;
              } else { //If the value is zero
                machine.statusBits = 0;
              }
            
          */

        console.log(machine.statusBits, "OGR");

        machine.psw++;

    } else if (instr === "XGR") {

        /*
        This performs the logical operation XOR. The operations between pairs
        of bits produce a result depending only on the values of the two
        bits participating in the operation.
    
        XOR 0 1
          0 0 1
          1 1 0
    
        */

        let binaryMap = new Map();

        binaryMap.set(0, '0000'),
            binaryMap.set(1, '0001'),
            binaryMap.set(2, '0010'),
            binaryMap.set(3, '0011'),
            binaryMap.set(4, '0100'),
            binaryMap.set(5, '0101'),
            binaryMap.set(6, '0110'),
            binaryMap.set(7, '0111'),
            binaryMap.set(8, '1000'),
            binaryMap.set(9, '1001'),
            binaryMap.set(10, '1010'),
            binaryMap.set(11, '1011'),
            binaryMap.set(12, '1100'),
            binaryMap.set(13, '1101'),
            binaryMap.set(14, '1110'),
            binaryMap.set(15, '1111');

        let numMap = new Map();

        numMap.set('0000', 0),
            numMap.set('0001', 1),
            numMap.set('0010', 2),
            numMap.set('0011', 3),
            numMap.set('0100', 4),
            numMap.set('0101', 5),
            numMap.set('0110', 6),
            numMap.set('0111', 7),
            numMap.set('1000', 8),
            numMap.set('1001', 9),
            numMap.set('1010', 10),
            numMap.set('1011', 11),
            numMap.set('1100', 12),
            numMap.set('1101', 13),
            numMap.set('1110', 14),
            numMap.set('1111', 15);

        let registerval1 = machine.registers[op[0].baseReg];
        let registerval2 = machine.registers[op[1].baseReg];

        let binaryval1, binaryval2;

        if (binaryMap.has(registerval1)) {
            binaryval1 = binaryMap.get(registerval1);
        }

        if (binaryMap.has(registerval2)) {
            binaryval2 = binaryMap.get(registerval2);
        }

        let getBits = [];

        let binaryArray: string[][] = [
            [binaryval1[0], binaryval2[0]],
            [binaryval1[1], binaryval2[1]],
            [binaryval1[2], binaryval2[2]],
            [binaryval1[3], binaryval2[3]],
        ];


        for (let it = 0; it < binaryArray.length; it++) {
            for (let jt = 0; jt < binaryArray[it].length - 1; jt++) {

                if (binaryArray[it][jt] === '0' && binaryArray[it][jt + 1] === '0') {
                    getBits.push(0);
                } else if (binaryArray[it][jt] === '1' && binaryArray[it][jt + 1] === '1') {
                    getBits.push(0);
                } else if (binaryArray[it][jt] === '0' && binaryArray[it][jt + 1] === '1') {
                    getBits.push(1);
                } else if (binaryArray[it][jt] === '1' && binaryArray[it][jt + 1] === '0') {
                    getBits.push(1);
                } else {
                    continue;
                }

            }
        }

        console.log("LOGICAL OPERAND XOR (EXCLUSIVE OR)");

        console.log(registerval1, binaryval1, "Binary Representation of op[0]");

        console.log(registerval2, binaryval2, "Binary Representation of op[1]");

        console.log(getBits.join(''), "=> Binary Representation after Logical Operation");

        let BinaryVal = getBits.join('');

        let numVal;

        if (numMap.has(BinaryVal)) {
            numVal = numMap.get(BinaryVal);
        }

        console.log(numVal, "Binary to Numeric Representation");

        machine.registers[op[0].baseReg] = numVal;


        //If value isn't zero
        if (numVal !== 0) {
            machine.statusBits = 1;
        } else { //If the value is zero
            machine.statusBits = 0;
        }

        if (registerval1 !== null && registerval2 === null) {
            machine.statusBits = 1;
        } else if (registerval1 === null && registerval2 !== null) {
            machine.statusBits = 1;
        } else { //If both registers are null or both register values exist
            //then machine status bits equals zero.
            machine.statusBits = 0;
        }

        console.log(machine.statusBits, "XGR");

        machine.psw++;

    } else if (instr === "LGR") {
        //set register in operand 0 to register in operand 1

        machine.registers[op[0].baseReg] = machine.registers[op[1].baseReg];

        machine.psw++;

    }


    /* 
    else if (instr === "SLGR") {
  
      machine.registers[op[0].baseReg] = machine.registers[op[0].baseReg] - machine.registers[op[1].baseReg];
  
      let testval = machine.registers[op[0].baseReg];
  
      if (testval > )
      
    }
   */
    //Desired Instruction psudocode below********

    /* else if (instr === "BRC") {
  
        
  
  
  
    }
  
  
    // Psuedo code below 
  
  else if (instr === "BALR") {
      // Save return address (PSW+1) in first register
      machine.registers[op[0].baseReg] = machine.psw + 1;
      
      // Branch to address in second register (0 means no branch)
      let targetAddress = op[1].baseReg !== 0 ? machine.registers[op[1].baseReg] : machine.psw + 1;
      
      // Validate target
      if (targetAddress < 0 || targetAddress >= machine.parsedCode.length) {
          throw new Error(`BALR: Invalid target address ${targetAddress}`);
      }
      
      // Debug output
      console.log(`BALR: R${op[0].baseReg}=${machine.psw+1}, ` +
                 `Target=${targetAddress} (from R${op[1].baseReg})`);
      
      machine.psw = targetAddress;
  }
  
  
  else if (instr === "TM") {
      // Get memory address from operand
      const address = (machine.registers[op[0].baseReg] + (op[0].displacement || 0)) & 0xFFFFFFFF;
      
      // Read byte from memory
      const memoryByte = machine.memory.readByte(address);
      const mask = op[1].immediate;
      
      // Perform Test Under Mask
      const testResult = memoryByte & mask;
      
      // Set condition code
      if (testResult === 0) {
          machine.statusBits = 0;  // All masked bits zero
      } else if (testResult === mask) {
          machine.statusBits = 3;  // All masked bits one
      } else {
          machine.statusBits = 1;  // Mixed ones and zeros
      }
      
      // Debug output
      console.log(`TM: Address ${address.toString(16)} = ${memoryByte.toString(2).padStart(8,'0')} ` +
                 `Mask ${mask.toString(2).padStart(8,'0')} → CC=${machine.statusBits}`);
      
      machine.psw++;
  }
  
  
  
  else if (instr === "OI") {
      // Calculate storage address (base + displacement)
      const address = (machine.registers[op[0].baseReg] + (op[0].displacement || 0)) & 0xFFFFFFFF;
      
      // Read byte, perform OR with immediate, write back
      const memoryByte = machine.memory.readByte(address);
      const result = memoryByte | (op[1].immediate & 0xFF); // Force 8-bit
      machine.memory.writeByte(address, result);
      
      // Set condition code 
      if (result === 0) {
          machine.statusBits = 0;  // Zero
      } else if (result & 0x80) { // Check sign bit
          machine.statusBits = 1; // Negative
      } else {
          machine.statusBits = 2; // Positive
      }
      
      // Debug output
      console.log(`OI: [${address.toString(16)}](${memoryByte.toString(2).padStart(8,'0')}) | ${op[1].immediate.toString(2).padStart(8,'0')} = ${result.toString(2).padStart(8,'0')}, CC=${machine.statusBits}`);
      
      machine.psw++;
  }
  
  else if (instr === "CLI") {
      // Get the byte value from memory at the specified address
      let memoryValue = machine.memory[op[0].address];
      
      // Get the immediate value (second operand)
      let immediateValue = op[1].value;
      
      // Perform unsigned comparison
      let result;
      if (memoryValue === immediateValue) {
          result = 0; // Equal
      } else if (memoryValue < immediateValue) {
          result = 1; // Low
      } else {
          result = 2; // High
      }
      
      // Set condition code based on comparison
      machine.statusBits = result;
      
      machine.psw++;
  }
  
    else if (instr === "LNR") {
      // Get the source register value
      let negativeValue = machine.registers[op[0].baseReg];
      
      let positiveValue = machine.registers[op[1].baseReg];
  
      negativeValue = positiveValue * -1;  
  
      machine.registers[op[0].baseReg] = negativeValue;
  
    
      // Set condition code based on the result
      if (negativeValue === 0) {
          machine.statusBits = 0; // Zero
      } else if (negativeValue < 0) {
          machine.statusBits = 1;
      } else if (negativeValue > 0) {
          machine.statusBits = 2;
      } else {
          machine.statusBits = 3;
      }
  
      console.log(machine.statusBits, "here");
      machine.psw++;
  }
  
  
    else if (instr === "LPR") {
      
      //Register two contains the inital negative value
      //Goal is to convert the value within register 2 to a positive value
      //then initalize that positive value in register 1.
  
      //R1,R2
      
      // Get the source register value
      let positiveValue = machine.registers[op[0].baseReg];
      
      let negativeValue = machine.registers[op[1].baseReg];
  
      positiveValue = negativeValue * -1;
      
      machine.registers[op[0].baseReg] = positiveValue;
      
      // Set condition code based on the result
      if (positiveValue === 0) {
          machine.statusBits = 0; // Zero
      } else if (positiveValue < 0) {
          machine.statusBits = 1; 
      } else if (positiveValue > 0) {
          machine.statusBits = 2;
      } else {
           machine.statusBits = 3;
      }
     
      console.log(machine.statusBits,"here");
      machine.psw++;
  }
  
  
    else if (instr === "LPER") {
      // Get the source register value
      let sourceValue = machine.registers[op[1].baseReg];
      
      // Load the absolute (positive) value into the destination register
      let positiveValue = Math.abs(sourceValue);
      machine.registers[op[0].baseReg] = positiveValue;
      
      // Set condition code based on the result
      if (positiveValue === 0) {
          machine.statusBits = 0; // Zero
      } else {
          machine.statusBits = 2; // Positive (always positive since we took absolute value)
      }
      
      
      machine.psw++;
  }
  
  
    else if (instr === "LCDR") {
      // Get the source register value
      let sourceValue = machine.registers[op[1].baseReg];
      
      // Calculate the complement (negate the value)
      let complementValue = -sourceValue;
      
      // Store the complement in the destination register
      machine.registers[op[0].baseReg] = complementValue;
      
      // Set condition code based on the result
      if (complementValue === 0) {
          machine.statusBits = 0; // Zero
      } else if (complementValue < 0) {
          machine.statusBits = 1; // Negative
      } else {
          machine.statusBits = 2; // Positive
      }
      
      machine.psw++;
  }
  
  
    else if (instr === "LPDR") {
      // Get the source register value (double precision floating point)
      let sourceValue = machine.registers[op[1].baseReg];
      
      // Load the absolute (positive) value into the destination register
      let positiveValue = Math.abs(sourceValue);
      machine.registers[op[0].baseReg] = positiveValue;
      
      // Set condition code based on the result
      if (positiveValue === 0) {
          machine.statusBits = 0; // Zero
      } else {
          machine.statusBits = 2; 
      }
     
      
      machine.psw++;
  }
  
  */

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
    machine.psw++;

}