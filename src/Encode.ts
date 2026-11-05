import { Instruction, Operand } from './ParserInterfaces';
import { RegisterNames } from './IMachineState';

// Assembles parsed instructions into machine code, so a CSECT's code region holds real object
// code. Runs after the second pass, since the encoding is packed from the resolved base/
// displacement fields.
//
// Display-only: the interpreter executes the parsed Instruction objects, never these bytes, so a
// bad encoding is cosmetic. Two limits - displacements are masked to the 12 bits the hardware
// field has (which discards an operand that resolved to an absolute address instead), and macros
// show only the SVC they reduce to, not their parameter-list expansion.

/** Register number behind an operand's base/index field ('R12' -> 12). */
function regNum(reg: string | undefined): number {
    const index = RegisterNames.indexOf(reg as typeof RegisterNames[number]);
    return index === -1 ? 0 : index;
}

/** The 12-bit displacement + 4-bit base pair every storage operand encodes to. */
function baseDisp(op: Operand): [number, number] {
    const disp = (op.displacement + op.immediate) & 0xFFF;
    return [(regNum(op.baseReg) << 4) | (disp >> 8), disp & 0xFF];
}

/** A declared field length, encoded as length-1 in the 4/8-bit length field. */
function lengthCode(length: number): number {
    return Math.max(0, Math.min(255, length - 1));
}

/**
 * @param loadAddress  the CSECT's load address, for computing a relative branch's offset
 * @returns the bytes, or null when there's nothing to emit (data, or no opcode mapped).
 */
export function encodeInstruction(instr: Instruction, loadAddress: number): number[] | null {
    const format = instr.spec.format.formatName;
    const [op1, op2, op3] = instr.operands;
    // Opcode widths vary by format - see InstructionSpec.opcode.
    const opcode = instr.spec.opcode;
    if (opcode === undefined) return null;
    // Only set for branches whose mask comes from the mnemonic rather than an operand.
    const mask = (instr.spec.conditionMask ?? 0) & 0xF;

    switch (format) {
        case 'RR': {
            return [opcode, (regNum(op1?.baseReg) << 4) | regNum(op2?.baseReg)];
        }
        case 'RRE': {
            return [opcode >> 8, opcode & 0xFF, 0x00, (regNum(op1?.baseReg) << 4) | regNum(op2?.baseReg)];
        }
        case 'RX-a':
        case 'RX-b': {
            // RX-b (BC) puts a condition mask where RX-a puts R1; op1 is parsed as a register
            // either way, so its register number is the field value.
            if (!op2) return null;
            const [bd1, bd2] = baseDisp(op2);
            return [opcode, (regNum(op1?.baseReg) << 4) | regNum(op2.indexReg), bd1, bd2];
        }
        case 'RS-a': {
            // Shifts: no R3 field, the count is an ordinary base+displacement.
            if (!op2) return null;
            const [bd1, bd2] = baseDisp(op2);
            return [opcode, regNum(op1?.baseReg) << 4, bd1, bd2];
        }
        case 'RS-a-range': {
            // STM/LM - register range R1 through R3, address in op3.
            if (!op3) return null;
            const [bd1, bd2] = baseDisp(op3);
            return [opcode, (regNum(op1?.baseReg) << 4) | regNum(op2?.baseReg), bd1, bd2];
        }
        case 'SS-a': {
            // One length, from op1, shared by both operands.
            if (!op1 || !op2) return null;
            const [a1, a2] = baseDisp(op1);
            const [b1, b2] = baseDisp(op2);
            return [opcode, lengthCode(op1.length), a1, a2, b1, b2];
        }
        case 'SS-b': {
            // Two independent 4-bit lengths packed into one byte.
            if (!op1 || !op2) return null;
            const [a1, a2] = baseDisp(op1);
            const [b1, b2] = baseDisp(op2);
            const lengths = ((lengthCode(op1.length) & 0xF) << 4) | (lengthCode(op2.length) & 0xF);
            return [opcode, lengths, a1, a2, b1, b2];
        }
        case 'RI-a': {
            // 12-bit opcode: high byte leads, low nibble shares byte 2 with R1.
            if (!op2) return null;
            const imm = op2.immediate & 0xFFFF;
            return [(opcode >> 4) & 0xFF, (regNum(op1?.baseReg) << 4) | (opcode & 0xF), imm >> 8, imm & 0xFF];
        }
        case 'My-Branch': {
            // BR is BCR with the mask fixed by the mnemonic.
            return [opcode, (mask << 4) | regNum(op1?.baseReg)];
        }
        case 'RX-b-ext': {
            // An extended branch mnemonic - BC's encoding with the mask from the mnemonic instead
            // of from an operand, so the lone operand is the target address.
            if (!op1) return null;
            const [bd1, bd2] = baseDisp(op1);
            return [opcode, (mask << 4) | regNum(op1.indexReg), bd1, bd2];
        }
        case 'My-Jump': {
            // BRC: signed halfword count relative to its own address. 12-bit opcode with the mask
            // between its halves; op1 holds the target label's resolved address.
            if (!op1) return null;
            const target = op1.displacement;
            if (!target) return null;   // label never resolved to an address
            const relative = ((target - (loadAddress + instr.offset)) / 2) & 0xFFFF;
            return [(opcode >> 4) & 0xFF, (mask << 4) | (opcode & 0xF), relative >> 8, relative & 0xFF];
        }
        case 'RIL-a': {
            // SLFI - 32-bit immediate, opcode laid out like RI-a's.
            if (!op2) return null;
            const imm = op2.immediate >>> 0;
            return [(opcode >> 4) & 0xFF, (regNum(op1?.baseReg) << 4) | (opcode & 0xF),
                    (imm >>> 24) & 0xFF, (imm >>> 16) & 0xFF, (imm >>> 8) & 0xFF, imm & 0xFF];
        }
        case 'RXY-a': {
            // LLC - split opcode (high byte leads, low byte trails) around a 20-bit displacement
            // carried as a low 12 bits plus a high 8.
            if (!op2) return null;
            const disp = (op2.displacement + op2.immediate) & 0xFFFFF;
            return [opcode >> 8, (regNum(op1?.baseReg) << 4) | regNum(op2.indexReg),
                    (regNum(op2.baseReg) << 4) | ((disp & 0xFFF) >> 8), disp & 0xFF,
                    (disp >> 12) & 0xFF, opcode & 0xFF];
        }
        case 'E': {
            // Two-byte opcode, no operand fields.
            return [opcode >> 8, opcode & 0xFF];
        }
        case 'WTO':
        case 'Macro-IO':
        case 'Macro-Obtain': {
            // Macro - its opcode IS the SVC it reduces to.
            return [opcode >> 8, opcode & 0xFF];
        }
        default:
            // 'Dummy' (DS/DC) generates data; its bytes come from the storage layout.
            return null;
    }
}
