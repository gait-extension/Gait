import { InstructionSpec, InstructionFormat } from "./ParserInterfaces";

export function getInstruction(instruction: string): InstructionSpec {
    let thisInstruction: InstructionSpec = {
        mnemonic: "",
        format: formats[0]
    };
    for(let i = 0; i<supportedInstructions.length; i++){
        if(instruction === supportedInstructions[i].mnemonic){
            thisInstruction = supportedInstructions[i];
            break;
        }
    }
    return thisInstruction;
}

/*
    formatName - Instruciton Type
    operand type - What kind of instruction it is.
    length - number of bytes the instruction allocates.

    NOTE:
    
    REGARDING 32-Bit and 64-Bit instructions:

    Based on the architecture of this product, there is no difference
    between the logic of these instructions. They (may) perform the same
    functionalites. Just in case, make sure to check official IBM documentation
    to ensure the functionalities are same or different.
*/

export const formats: InstructionFormat[] = [
    {
        formatName: "RX-a",
        operandTypes:[ "register", "base-displacement-length"],
        length: 4
    },
    {
        formatName: "RX-b",
        operandTypes:["register","base-displacement-length"],
        length: 4
    },
    {
        formatName: "RR",
        operandTypes:["register", "register"],
        length: 2
    },
    {
        formatName: "RRE",
        operandTypes:["register", "register"],
        length: 4
    },
    {
        formatName: "SS-a",
        operandTypes:["base-displacement-length","base-displacement"],
        length: 6
    },
    {
        formatName: "SS-b",
        // Unlike SS-a (MVC/XC/CLC, where op2 shares op1's length), these two operands carry
        // independent field lengths, each resolving its own DSECT field's bytelength.
        operandTypes:["base-displacement-length","base-displacement-length"],
        length: 6
    },
    {
        formatName: "RI-a",
        operandTypes:["register","immediate"],
        length: 4
    },
    {
        formatName: "RIL-a",
        operandTypes:["register","immediate"],
        length: 6
    },
    {
        formatName: "RXY-a",
        operandTypes:["register","base-displacement-length"],
        length: 6
    },
    {
        formatName: "RS-a",
        // The shift instructions (SLL/SRL/SLA/SRA) - second operand is a shift COUNT computed
        // via base+displacement arithmetic, not an address that gets read from.
        operandTypes:["register","base-displacement-length"],
        length: 4
    },
    {
        formatName: "RS-a-range",
        // STM (and similarly-shaped instructions like LM) - op1/op2 are the first/last register
        // in the range (wrapping from R15 back to R0 if op2's number is lower), op3 is the D(B)
        // address to store/load them at.
        operandTypes:["register","register","base-displacement-length"],
        length: 4
    },
    {
        formatName: "My-Branch",
        operandTypes:["register"],
        // BR/B are really BCR with an unconditional mask - a 2-byte RR-format instruction. Now
        // that a CSECT's instructions get real byte addresses off its own location counter (see
        // CsectParser.computeCsectLayout), this length directly shifts every address after it,
        // so it has to match the real encoding rather than the placeholder 1 it used to carry.
        length: 2
    },
    {
        formatName: "Macro-Obtain",
        // STORAGE OBTAIN (GETMAIN) - a real macro, which in HLASM expands to a whole call sequence
        // rather than one instruction. The single operand is the register holding the byte count to
        // allocate, extracted from LENGTH=(Rn) by CsectParser's own STORAGE handling rather than the
        // normal operand tokenizer. Given one instruction's worth of length (rather than the 0 it
        // used to carry) so each STORAGE statement occupies its own distinct address in the
        // CSECT's location counter - at 0 they would all share the section's entry address.
        operandTypes:["register"],
        length: 4
    },
    {
        formatName: "My-Jump",
        operandTypes:["inline-const-str"], 
        length: 4
    },
    {
        formatName: "WTO",
        operandTypes:["base-displacement"],
        length: 4
    },
    {
        formatName: "Dummy",
        operandTypes:["immediate"],
        length: 0
    }

/* 
    {
        formatName: "SI",
        operandType:["storage-and-immediate"]
        length: 4   //Two halfwords

    }
 */
];

function findFormat(fmt: string) {
    let format = formats.find(f => f.formatName === fmt);
    if (format === undefined) {
        throw Error(`Format '${fmt}' not found`);
    }
    return format;
}

export const supportedInstructions: InstructionSpec[] = [
    {
        mnemonic: "A",
        name: "Add(32)",
        format: findFormat("RX-a"),
        opcode: 0x5A,
    },
    {
        mnemonic: "S",
        name: "Subtract(32)",
        format: findFormat("RX-a"),
        opcode: 0x5B,
    },
    {
        mnemonic: "M",
        name: "Multiply(32)",
        format: findFormat("RX-a"),
        opcode: 0x5C,
    },
    {
        mnemonic: "D",
        name: "Divide(32)",
        format: findFormat("RX-a"),
        opcode: 0x5D,
    },
    {
        mnemonic: "AHI",
        name: "Add Halfword Immediate(32<-16)",
        format: findFormat("RI-a"),
        opcode: 0xA7A,
    },
    {
        mnemonic: "C",
        name: "Compare(32)",
        format: findFormat("RX-a"),
        opcode: 0x59,
    },
    {
        mnemonic: "MVC",
        name: "Move (character)",
        format: findFormat("SS-a"),
        opcode: 0xD2,
    },
    {
        mnemonic: "L",
        name: "Load(32)",
        format: findFormat("RX-a"),
        opcode: 0x58,
    },
    {
        mnemonic: "ST",
        name: "Store(32)",
        format: findFormat("RX-a"),
        opcode: 0x50,
    },
    {
        mnemonic: "LR",
        name: "Load Register(32)",
        format: findFormat("RR"),
        opcode: 0x18,
    },
    {
        mnemonic: "LA",
        name: "Load Address",
        format: findFormat("RX-a"),
        opcode: 0x41,
    },
    {
        mnemonic: "LHI",
        name: "Load Halfword Immediate(32<-16)",
        format: findFormat("RI-a"),
        opcode: 0xA78,
    },
    {
        mnemonic: "DR",
        name: "Divide (32<-64)",
        format: findFormat("RR"),
        opcode: 0x1D,
    },
    {
        mnemonic: "LTR",
        name: "Load and Test(32)",
        format: findFormat("RR"),
        opcode: 0x12,
    },
    {
        mnemonic: "SLFI",
        name: "Subtract Logical Immediate(32)",
        format: findFormat("RIL-a"),
        opcode: 0xC25,
    },
    {
        mnemonic: "LLC",
        name: "Load Logical Character(32<-8)",
        format: findFormat("RXY-a"),
        opcode: 0xE394,
    },
    {
        mnemonic: "XC",
        name: "Exclusive OR(Character)",
        format: findFormat("SS-a"),
        opcode: 0xD7,
    },
    {
        mnemonic: "CLC",
        name: "Compare Logical(Character)",
        format: findFormat("SS-a"),
        opcode: 0xD5,
    },
    {
        mnemonic: "STH",
        name: "Store Halfword(16)",
        format: findFormat("RX-a"),
        opcode: 0x40,
    },
    {
        mnemonic: "STC",
        name: "Store Character",
        format: findFormat("RX-a"),
        opcode: 0x42,
    },
    {
        mnemonic: "CR",
        name: "Compare Registers(32)",
        format: findFormat("RR"),
        opcode: 0x19,
    },
    {
        mnemonic: "CLR",
        name: "Compare Logical Register(32)",
        format: findFormat("RR"),
        opcode: 0x15,
    },
    {
        mnemonic: "BR",
        name: "Branch(32)",
        format: findFormat("My-Branch"),
        // BR is BCR with an unconditional mask - the mask isn't stored, it's implied.
        opcode: 0x07,
    },
    {
        mnemonic: "B",
        name: "Branch(32)",
        format: findFormat("My-Branch"),
        opcode: 0x07,
    },
    {
        mnemonic: "BAS",
        name: "Branch and Save(32)",
        format: findFormat("RX-a"),
        opcode: 0x4D,
    },
    {
        mnemonic: "BASR",
        name: "Branch and Save Register",
        format: findFormat("RR"),
        opcode: 0x0D,
    },
    {
        mnemonic: "BAL",
        name: "Branch and Link",
        format: findFormat("RX-a"),
        opcode: 0x45,
    },
    {
        mnemonic: "BC",
        name: "Branch on Condition",
        format: findFormat("RX-b"),
        opcode: 0x47,
    },
    {
        mnemonic: "BCR",
        name: "Branch on Condition Register",
        format: findFormat("RR"),
        opcode: 0x07,
    },
    {
        mnemonic: "BCTR",
        name: "Branch on Count Register",
        format: findFormat("RR"),
        opcode: 0x06,
    },
    {
        mnemonic: "JZ",
        name: "Jump Zero(32)",
        format: findFormat("My-Jump"),
        // The extended jump mnemonics are all BRC (A7 x4) with a fixed condition mask in the
        // middle nibble: 8 selects CC 0 only, 7 selects everything but, F selects all.
        opcode: 0xA784,
    },
    {
        mnemonic: "JNZ",
        name: "Jump Not Zero(32)",
        format: findFormat("My-Jump"),
        opcode: 0xA774,
    },
    {
        mnemonic: "J",
        name: "Jump (32)",
        format: findFormat("My-Jump"),
        opcode: 0xA7F4,
    },
    {
        mnemonic: "XR",
        name: "Exclusive OR(32)",
        format: findFormat("RR"),
        opcode: 0x17,
    },
    {
        mnemonic: "OR",
        name: "OR Register(32)",
        format: findFormat("RR"),
        opcode: 0x16,
    },
    {
        mnemonic: "WTO",
        name: "Write to Operator",
        format: findFormat("WTO"),
        // A macro, so what it really assembles to is the supervisor call it routes through.
        opcode: 0x0A23,   // SVC 35
    },
    {
        mnemonic: "DS",
        name: "Defined Storage",
        format: findFormat("Dummy"),
    },
    {
        mnemonic: "DC",
        name: "Defined Constant",
        format: findFormat("Dummy"),
    },
    {
        mnemonic: "AGR",
        name: "Add Register (64 Bit-Registers)",
        format: findFormat("RRE"),
        opcode: 0xB908,
    },
    {
        mnemonic: "SGR",
        name: "Subtract Register (64 Bit-Registers)",
        format: findFormat("RRE"),
        opcode: 0xB909,
    },
    {
        mnemonic: "CGR",
        name: "Compare (64 Bit-Registers)",
        format: findFormat("RRE"),
        opcode: 0xB920,
    },
    {
        mnemonic: "CLGR",
        name: "Compare Logical (64 Bit-Registers)",
        format: findFormat("RRE"),
        opcode: 0xB921,
    },
    {
        mnemonic: "NGR",
        name: "AND Register (64 Bit-Registers)",
        format: findFormat("RRE"),
        opcode: 0xB980,
    },
    {
        mnemonic: "OGR",
        name: "OR Register (64 Bit-Registers)",
        format: findFormat("RRE"),
        opcode: 0xB981,
    },
    {
        mnemonic: "XGR",
        name: "XOR Register (64 Bit-Registers)",
        format: findFormat("RRE"),
        opcode: 0xB982,
    },
    {
        mnemonic: "LGR",
        name: "Load Register (64 Bit-Registers)",
        format: findFormat("RRE"),
        opcode: 0xB904,
    },
    {
        mnemonic: "SR",
        name: "Subtract Register",
        format: findFormat("RR"),
        opcode: 0x1B,
    },
    {
        mnemonic: "SLR",
        name: "Subtract Logical Register(32)",
        format: findFormat("RR"),
        opcode: 0x1F,
    },
    {
        mnemonic: "MR",
        name: "Multiply Register",
        format: findFormat("RR"),
        opcode: 0x1C,
    },
    {
        mnemonic: "AR",
        name: "Add Register",
        format: findFormat("RR"),
        opcode: 0x1A,
    },
    {
        mnemonic: "SLL",
        name: "Shift Left Logical(32)",
        format: findFormat("RS-a"),
        opcode: 0x89,
    },
    {
        mnemonic: "SRL",
        name: "Shift Right Logical(32)",
        format: findFormat("RS-a"),
        opcode: 0x88,
    },
    {
        mnemonic: "SLA",
        name: "Shift Left Algebraic(32)",
        format: findFormat("RS-a"),
        opcode: 0x8B,
    },
    {
        mnemonic: "SRA",
        name: "Shift Right Algebraic(32)",
        format: findFormat("RS-a"),
        opcode: 0x8A,
    },
    {
        mnemonic: "ZAP",
        name: "Zero and Add Packed",
        format: findFormat("SS-b"),
        opcode: 0xF8,
    },
    {
        mnemonic: "AP",
        name: "Add Packed",
        format: findFormat("SS-b"),
        opcode: 0xFA,
    },
    {
        mnemonic: "SP",
        name: "Subtract Packed",
        format: findFormat("SS-b"),
        opcode: 0xFB,
    },
    {
        mnemonic: "CP",
        name: "Compare Packed",
        format: findFormat("SS-b"),
        opcode: 0xF9,
    },
    {
        mnemonic: "MP",
        name: "Multiply Packed",
        format: findFormat("SS-b"),
        opcode: 0xFC,
    },
    {
        mnemonic: "DP",
        name: "Divide Packed",
        format: findFormat("SS-b"),
        opcode: 0xFD,
    },
    {
        mnemonic: "PACK",
        name: "Pack (zoned -> packed decimal)",
        format: findFormat("SS-b"),
        opcode: 0xF2,
    },
    {
        mnemonic: "UNPK",
        name: "Unpack (packed -> zoned decimal)",
        format: findFormat("SS-b"),
        opcode: 0xF3,
    },
    {
        mnemonic: "STM",
        name: "Store Multiple(32)",
        format: findFormat("RS-a-range"),
        opcode: 0x90,
    },
    {
        mnemonic: "LM",
        name: "Load Multiple(32)",
        format: findFormat("RS-a-range"),
        opcode: 0x98,
    },
    {
        mnemonic: "STORAGE_OBTAIN",
        name: "Storage Obtain (GETMAIN)",
        format: findFormat("Macro-Obtain"),
        // Macro, like WTO above - assembles to the GETMAIN supervisor call.
        opcode: 0x0A0A,   // SVC 10
    },

    // Here are the instructions that still need to be implemented.
    /*
    {
        mnemonic: "BRC",
        name: "Branch Relative on Condition"
        format: formats[]
    },
    */

    // Not supported in this project's S/360 scope (real S/370+ extended-precision floating
    // point) - this whole block was PREVIOUSLY dead code for a different reason: the "still
    // needs to be implemented" comment just above used to be left open (no closing `*/`) all
    // the way past LNR/LPR/BALR below, silently commenting all three of them out too.
    /*
    {
        mnemonic: "LPDR",
        name: "Load Positive(L)",
        format: findFormat("RR"),
    },
    {
        mnemonic: "LCDR",
        name: "Load Complement(L)",
        format: findFormat("RR"),
    },
    {
        mnemonic: "LPER",
        name: "Load Positive(S)",
        format: findFormat("RR"),
    },
    */
    {
        mnemonic: "LNR",
        name: "Load Negative",
        format: findFormat("RR"),
        opcode: 0x11,
    },
    {
        mnemonic: "LPR",
        name: "Load Positive",
        format: findFormat("RR"),
        opcode: 0x10,
    },
    {
        mnemonic: "BALR",
        name: "Branch and Link Register",
        format: findFormat("RR"),
        opcode: 0x05,
    },




// Pseudo code below
/*
    {
        mnemonic: "TM",
        name: "Test under Mask",
        format: formats[3] //Storage Immediate
    },
    {
        mnemonic: "OI",
        name: "Or Immidiate",
        format: formats[3] //Storage Immediate
    },
    {
        mnemonic: "CLI",
        name: "Compare Logical Immediate",
        format: formats[3] //Storage Immediate
    },
*/
];