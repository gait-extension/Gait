import { Instruction, Operand } from './ParserInterfaces';
import { RegisterNames } from './IMachineState';

// Assembles a parsed instruction into the actual machine-code bytes a real assembler would emit
// for it, so a CSECT's code region holds genuine object code rather than zeros. This is the last
// step of the second pass: it can only run once operands have been resolved to base register +
// displacement, since those ARE the fields that get packed into the encoding.
//
// Deliberately display-only. The interpreter executes the parsed Instruction objects, never these
// bytes, so an encoding that comes out wrong is a cosmetic issue in the Object tab and can't affect
// how a program runs.
//
// Two known limits, both inherent to what this interpreter models:
//   - A displacement is masked to the 12 bits the hardware field actually has. Where an operand
//     resolved to an absolute address instead (a CSECT with no USING establishing a base register -
//     see CsectParser.csectRelativeAddress), that mask throws the encoding's address field away.
//     Real HLASM would refuse to assemble such a reference at all.
//   - Macros (WTO, STORAGE) are shown as the supervisor call they reduce to, not as their full
//     parameter-list expansion, which this interpreter doesn't model.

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
 * @param instr        the resolved instruction to encode
 * @param loadAddress  its CSECT's load address, needed to compute a relative branch's offset
 * @returns the instruction's bytes, or null when there's nothing to emit (data, or a mnemonic with
 *          no opcode mapped) - the caller leaves those bytes untouched rather than guessing.
 */
export function encodeInstruction(instr: Instruction, loadAddress: number): number[] | null {
    const format = instr.spec.format.formatName;
    const [op1, op2, op3] = instr.operands;
    // Every mnemonic's opcode lives on its own entry in suppportedInstructions, which documents how
    // wide the value is for each format. No opcode means nothing to emit.
    const opcode = instr.spec.opcode;
    if (opcode === undefined) return null;

    switch (format) {
        case 'RR': {
            return [opcode, (regNum(op1?.baseReg) << 4) | regNum(op2?.baseReg)];
        }
        case 'RRE': {
            return [opcode >> 8, opcode & 0xFF, 0x00, (regNum(op1?.baseReg) << 4) | regNum(op2?.baseReg)];
        }
        case 'RX-a':
        case 'RX-b': {
            if (!op2) return null;
            // RX-b (BC) puts a condition mask where RX-a puts R1 - both come out of op1, which the
            // parser resolved as a register either way, so its register NUMBER is the field value.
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
            // STM/LM - a register RANGE (R1 through R3) plus the storage address in op3.
            if (!op3) return null;
            const [bd1, bd2] = baseDisp(op3);
            return [opcode, (regNum(op1?.baseReg) << 4) | regNum(op2?.baseReg), bd1, bd2];
        }
        case 'SS-a': {
            // One length, taken from the first operand and shared by both.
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
            // 12-bit opcode: its high byte leads, its low nibble shares byte 2 with R1.
            if (!op2) return null;
            const imm = op2.immediate & 0xFFFF;
            return [(opcode >> 4) & 0xFF, (regNum(op1?.baseReg) << 4) | (opcode & 0xF), imm >> 8, imm & 0xFF];
        }
        case 'My-Branch': {
            // BR/B are BCR with an unconditional mask, which the mnemonic implies rather than
            // storing - so the mask nibble is filled in here.
            return [opcode, 0xF0 | regNum(op1?.baseReg)];
        }
        case 'My-Jump': {
            // BRC: branches by a signed HALFWORD count relative to its own address. The opcode
            // already carries this mnemonic's fixed condition mask, so the whole first halfword is
            // fixed; op1 holds the target label's resolved address (see CsectParser's label
            // handling), making the count just the distance between them.
            if (!op1) return null;
            const target = op1.displacement;
            // A label that never resolved to a real address leaves nothing meaningful to encode.
            if (!target) return null;
            const relative = ((target - (loadAddress + instr.offset)) / 2) & 0xFFFF;
            return [opcode >> 8, opcode & 0xFF, relative >> 8, relative & 0xFF];
        }
        case 'RIL-a': {
            // SLFI - a 32-bit immediate behind a 12-bit opcode laid out like RI-a's.
            if (!op2) return null;
            const imm = op2.immediate >>> 0;
            return [(opcode >> 4) & 0xFF, (regNum(op1?.baseReg) << 4) | (opcode & 0xF),
                    (imm >>> 24) & 0xFF, (imm >>> 16) & 0xFF, (imm >>> 8) & 0xFF, imm & 0xFF];
        }
        case 'RXY-a': {
            // LLC - a SPLIT opcode (high byte leads, low byte trails the operands) around a 20-bit
            // displacement carried as a low 12 bits plus a high 8.
            if (!op2) return null;
            const disp = (op2.displacement + op2.immediate) & 0xFFFFF;
            return [opcode >> 8, (regNum(op1?.baseReg) << 4) | regNum(op2.indexReg),
                    (regNum(op2.baseReg) << 4) | ((disp & 0xFFF) >> 8), disp & 0xFF,
                    (disp >> 12) & 0xFF, opcode & 0xFF];
        }
        case 'WTO':
        case 'Macro-Obtain': {
            // A macro, not a machine instruction - its opcode IS the SVC it reduces to. The
            // parameter list a real expansion would also build isn't modeled, so only the call.
            return [opcode >> 8, opcode & 0xFF];
        }
        default:
            // 'Dummy' (DS/DC) generates data, not code - its bytes come from the storage layout.
            return null;
    }
}
