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
        formatName: "RX-b-ext",
        // The extended branch mnemonics (BE/BNE/BH/BL/BNH/BNL/BZ/BP, and unconditional B). Encoded
        // exactly like BC's RX-b, but the condition mask comes from the mnemonic (see
        // InstructionSpec.conditionMask) rather than being written as an operand - so the only
        // operand in the source is the branch target.
        operandTypes:["base-displacement-length"],
        length: 4
    },
    {
        formatName: "My-Branch",
        operandTypes:["register"],
        // BR/B are BCR with an unconditional mask: a 2-byte RR instruction. Instructions get real
        // byte addresses off the location counter, so this length shifts every address after it.
        length: 2
    },
    {
        formatName: "Macro-Obtain",
        // STORAGE OBTAIN (GETMAIN) - a macro, which in HLASM expands to a whole call sequence. Its
        // one operand is the register holding the byte count, pulled from LENGTH=(Rn) by
        // CsectParser's STORAGE handling rather than the normal tokenizer. Given one instruction's
        // length so each STORAGE statement gets its own address instead of sharing the entry point.
        operandTypes:["register"],
        length: 4
    },
    {
        formatName: "Macro-IO",
        // OPEN/CLOSE/GET/PUT (QSAM). Their operands (DCB names, option lists, areas) are parsed by
        // CsectParser from the raw statement rather than the normal tokenizer, so no operand types
        // are declared here. A fixed length, like Macro-Obtain, so each statement gets its own
        // address.
        operandTypes:[],
        length: 8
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
        formatName: "E",
        // Opcode only, no operands at all (PR). codeLineRegex always requires an operand, so these
        // are recognized in csectParser's bare-token fallback instead.
        operandTypes:[],
        length: 2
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
        opcode: 0x07,          // BCR
        conditionMask: 0xF,    // unconditional
    },
    // The extended branch mnemonics: BC with the condition mask supplied by the mnemonic. Which
    // code each mask selects depends on what set the condition code - after a COMPARE, CC 0/1/2
    // mean equal/low/high; after arithmetic they mean zero/minus/plus. That's why BE and BZ (and
    // BH and BP) share a mask: they're the same test, named for the context they read best in.
    {
        mnemonic: "B",
        name: "Branch(32)",
        // Not My-Branch like BR: `B` takes a TARGET ADDRESS (`B LABEL`), where BR takes a register.
        format: findFormat("RX-b-ext"),
        opcode: 0x47,          // BC
        conditionMask: 0xF,    // unconditional
    },
    {
        mnemonic: "BE",
        name: "Branch on Equal",
        format: findFormat("RX-b-ext"),
        opcode: 0x47,
        conditionMask: 8,      // CC 0
    },
    {
        mnemonic: "BZ",
        name: "Branch on Zero",
        format: findFormat("RX-b-ext"),
        opcode: 0x47,
        conditionMask: 8,      // CC 0
    },
    {
        mnemonic: "BNE",
        name: "Branch on Not Equal",
        format: findFormat("RX-b-ext"),
        opcode: 0x47,
        conditionMask: 7,      // CC 1, 2 or 3
    },
    {
        mnemonic: "BL",
        name: "Branch on Low",
        format: findFormat("RX-b-ext"),
        opcode: 0x47,
        conditionMask: 4,      // CC 1
    },
    {
        mnemonic: "BH",
        name: "Branch on High",
        format: findFormat("RX-b-ext"),
        opcode: 0x47,
        conditionMask: 2,      // CC 2
    },
    {
        mnemonic: "BP",
        name: "Branch on Plus",
        format: findFormat("RX-b-ext"),
        opcode: 0x47,
        conditionMask: 2,      // CC 2
    },
    {
        mnemonic: "BNL",
        name: "Branch on Not Low",
        format: findFormat("RX-b-ext"),
        opcode: 0x47,
        conditionMask: 11,     // CC 0, 2 or 3
    },
    {
        mnemonic: "BNH",
        name: "Branch on Not High",
        format: findFormat("RX-b-ext"),
        opcode: 0x47,
        conditionMask: 13,     // CC 0, 1 or 3
    },
    {
        mnemonic: "BNZ",
        name: "Branch on Not Zero",
        format: findFormat("RX-b-ext"),
        opcode: 0x47,
        conditionMask: 7,      // CC 1, 2 or 3
    },
    {
        mnemonic: "BM",
        name: "Branch on Minus",
        format: findFormat("RX-b-ext"),
        opcode: 0x47,
        conditionMask: 4,      // CC 1
    },
    {
        mnemonic: "BNM",
        name: "Branch on Not Minus",
        format: findFormat("RX-b-ext"),
        opcode: 0x47,
        conditionMask: 11,     // CC 0, 2 or 3
    },
    {
        mnemonic: "BNP",
        name: "Branch on Not Plus",
        format: findFormat("RX-b-ext"),
        opcode: 0x47,
        conditionMask: 13,     // CC 0, 1 or 3
    },
    {
        mnemonic: "BO",
        name: "Branch on Overflow/Ones",
        format: findFormat("RX-b-ext"),
        opcode: 0x47,
        // CC 3 - set by an arithmetic overflow, and by TM when every tested bit is a one.
        conditionMask: 1,
    },
    {
        mnemonic: "BNO",
        name: "Branch on Not Overflow/Not Ones",
        format: findFormat("RX-b-ext"),
        opcode: 0x47,
        conditionMask: 14,     // CC 0, 1 or 2
    },
    {
        mnemonic: "NOP",
        name: "No Operation",
        format: findFormat("RX-b-ext"),
        opcode: 0x47,
        // Mask 0 selects no condition code at all, so this is BC's "never branch" form - a real
        // instruction that costs its 4 bytes and falls through, not a directive.
        conditionMask: 0,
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
        mnemonic: "BAKR",
        name: "Branch and Stack",
        format: findFormat("RRE"),
        opcode: 0xB240,
    },
    {
        mnemonic: "PR",
        name: "Program Return",
        format: findFormat("E"),
        opcode: 0x0101,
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
        // The relative jumps are BRC (A7 x4) with the same fixed masks as the extended branches
        // above - the mask lands in the middle nibble of the halfword when encoded.
        opcode: 0xA74,
        conditionMask: 8,      // CC 0
    },
    {
        mnemonic: "JNZ",
        name: "Jump Not Zero(32)",
        format: findFormat("My-Jump"),
        opcode: 0xA74,
        conditionMask: 7,      // CC 1, 2 or 3
    },
    {
        mnemonic: "J",
        name: "Jump (32)",
        format: findFormat("My-Jump"),
        opcode: 0xA74,
        conditionMask: 0xF,    // unconditional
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
        opcode: 0x0A23,   // macro - assembles to the SVC it routes through (SVC 35)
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
        opcode: 0x0A0A,   // macro - the GETMAIN supervisor call (SVC 10)
    },

    {
        mnemonic: "OPEN",
        name: "Open Data Set",
        format: findFormat("Macro-IO"),
        opcode: 0x0A13,   // macro - the OPEN supervisor call (SVC 19)
    },
    {
        mnemonic: "CLOSE",
        name: "Close Data Set",
        format: findFormat("Macro-IO"),
        opcode: 0x0A14,   // macro - the CLOSE supervisor call (SVC 20)
    },
    {
        mnemonic: "GET",
        name: "Get Record (QSAM)",
        format: findFormat("Macro-IO"),
        opcode: 0x05EF,   // macro - expands to a BALR 14,15 through the DCB's GET routine
    },
    {
        mnemonic: "PUT",
        name: "Put Record (QSAM)",
        format: findFormat("Macro-IO"),
        opcode: 0x05EF,   // macro - expands to a BALR 14,15 through the DCB's PUT routine
    },

    // Here are the instructions that still need to be implemented.
    /*
    {
        mnemonic: "BRC",
        name: "Branch Relative on Condition"
        format: formats[]
    },
    */

    // Out of this project's S/360 scope (S/370+ extended-precision floating point).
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