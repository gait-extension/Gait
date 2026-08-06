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
        length: 1
    },
    {
        formatName: "Macro-Obtain",
        // STORAGE OBTAIN (GETMAIN) - a real macro, not a machine instruction, so `length` (byte
        // encoding size) is meaningless here, same as Dummy. The single operand is the register
        // holding the byte count to allocate, extracted from LENGTH=(Rn) by CsectParser's own
        // STORAGE handling rather than the normal operand tokenizer.
        operandTypes:["register"],
        length: 0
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
    },
    {
        mnemonic: "S",
        name: "Subtract(32)", 
        format: findFormat("RX-a"),
    },
    {
        mnemonic: "M",
        name: "Multiply(32)",
        format: findFormat("RX-a"),
    },
    {
        mnemonic: "D",
        name: "Divide(32)",
        format: findFormat("RX-a"),
    },
    {
        mnemonic: "AHI",
        name: "Add Halfword Immediate(32<-16)",
        format: findFormat("RI-a"),
    },
    {
        mnemonic: "C",
        name: "Compare(32)",
        format: findFormat("RX-a"),
    },
    {
        mnemonic: "MVC",
        name: "Move (character)",
        format: findFormat("SS-a"),
    },
    {
        mnemonic: "L",
        name: "Load(32)",
        format: findFormat("RX-a"),
    },
    {
        mnemonic: "ST",
        name: "Store(32)",
        format: findFormat("RX-a"),
    },
    {
        mnemonic: "LR",
        name: "Load Register(32)",
        format: findFormat("RR"),
    },
    {
        mnemonic: "LA",
        name: "Load Address",
        format: findFormat("RX-a"),
    },
    {
        mnemonic: "LHI",
        name: "Load Halfword Immediate(32<-16)",
        format: findFormat("RI-a"),
    },
    {
        mnemonic: "DR",
        name: "Divide (32<-64)",
        format: findFormat("RR"),
    },
    {
        mnemonic: "LTR",
        name: "Load and Test(32)",
        format: findFormat("RR"),
    },
    {
        mnemonic: "SLFI",
        name: "Subtract Logical Immediate(32)",
        format: findFormat("RIL-a"),
    },
    {
        mnemonic: "LLC",
        name: "Load Logical Character(32<-8)",
        format: findFormat("RXY-a"),
    },
    {
        mnemonic: "XC",
        name: "Exclusive OR(Character)",
        format: findFormat("SS-a"),
    },
    {
        mnemonic: "CLC",
        name: "Compare Logical(Character)",
        format: findFormat("SS-a"),
    },
    {
        mnemonic: "STH",
        name: "Store Halfword(16)",
        format: findFormat("RX-a"),
    },
    {
        mnemonic: "STC",
        name: "Store Character",
        format: findFormat("RX-a"),
    },
    {
        mnemonic: "CR",
        name: "Compare Registers(32)",
        format: findFormat("RR"),
    },
    {
        mnemonic: "CLR",
        name: "Compare Logical Register(32)",
        format: findFormat("RR"),
    },
    {
        mnemonic: "BR",
        name: "Branch(32)",
        format: findFormat("My-Branch"),
    },
    {
        mnemonic: "B",
        name: "Branch(32)",
        format: findFormat("My-Branch"),
    },
    {
        mnemonic: "BAS",
        name: "Branch and Save(32)",
        format: findFormat("RX-a"),
    },
    {
        mnemonic: "BASR",
        name: "Branch and Save Register",
        format: findFormat("RR"),
    },
    {
        mnemonic: "BAL",
        name: "Branch and Link",
        format: findFormat("RX-a"),
    },
    {
        mnemonic: "BC",
        name: "Branch on Condition",
        format: findFormat("RX-b"),
    },
    {
        mnemonic: "BCR",
        name: "Branch on Condition Register",
        format: findFormat("RR"),
    },
    {
        mnemonic: "BCTR",
        name: "Branch on Count Register",
        format: findFormat("RR"),
    },
    {
        mnemonic: "JZ",
        name: "Jump Zero(32)",
        format: findFormat("My-Jump"),
    },
    {
        mnemonic: "JNZ",
        name: "Jump Not Zero(32)",
        format: findFormat("My-Jump"),
    },
    {
        mnemonic: "J",
        name: "Jump (32)",
        format: findFormat("My-Jump"),
    },
    {
        mnemonic: "XR",
        name: "Exclusive OR(32)",
        format: findFormat("RR"),
    },
    {
        mnemonic: "OR",
        name: "OR Register(32)",
        format: findFormat("RR"),
    },
    {
        mnemonic: "WTO",
        name: "Write to Operator",
        format: findFormat("WTO"),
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
    },
    {
        mnemonic: "SGR",
        name: "Subtract Register (64 Bit-Registers)",
        format: findFormat("RRE"),
    },
    {
        mnemonic: "CGR",
        name: "Compare (64 Bit-Registers)",
        format: findFormat("RRE"),
    },
    {
        mnemonic: "CLGR",
        name: "Compare Logical (64 Bit-Registers)",
        format: findFormat("RRE"),
    },
    {
        mnemonic: "NGR",
        name: "AND Register (64 Bit-Registers)",
        format: findFormat("RRE"),
    },
    {
        mnemonic: "OGR",
        name: "OR Register (64 Bit-Registers)",
        format: findFormat("RRE"),
    },
    {
        mnemonic: "XGR",
        name: "XOR Register (64 Bit-Registers)",
        format: findFormat("RRE"),
    },
    {
        mnemonic: "LGR",
        name: "Load Register (64 Bit-Registers)",
        format: findFormat("RRE"), 
    },
    {
        mnemonic: "SR",
        name: "Subtract Register",
        format: findFormat("RR"),
    },
    {
        mnemonic: "SLR",
        name: "Subtract Logical Register(32)",
        format: findFormat("RR"),
    },
    {
        mnemonic: "MR",
        name: "Multiply Register",
        format: findFormat("RR"),
    },
    {
        mnemonic: "AR",
        name: "Add Register",
        format: findFormat("RR"),
    },
    {
        mnemonic: "SLL",
        name: "Shift Left Logical(32)",
        format: findFormat("RS-a"),
    },
    {
        mnemonic: "SRL",
        name: "Shift Right Logical(32)",
        format: findFormat("RS-a"),
    },
    {
        mnemonic: "SLA",
        name: "Shift Left Algebraic(32)",
        format: findFormat("RS-a"),
    },
    {
        mnemonic: "SRA",
        name: "Shift Right Algebraic(32)",
        format: findFormat("RS-a"),
    },
    {
        mnemonic: "ZAP",
        name: "Zero and Add Packed",
        format: findFormat("SS-b"),
    },
    {
        mnemonic: "AP",
        name: "Add Packed",
        format: findFormat("SS-b"),
    },
    {
        mnemonic: "SP",
        name: "Subtract Packed",
        format: findFormat("SS-b"),
    },
    {
        mnemonic: "CP",
        name: "Compare Packed",
        format: findFormat("SS-b"),
    },
    {
        mnemonic: "MP",
        name: "Multiply Packed",
        format: findFormat("SS-b"),
    },
    {
        mnemonic: "DP",
        name: "Divide Packed",
        format: findFormat("SS-b"),
    },
    {
        mnemonic: "PACK",
        name: "Pack (zoned -> packed decimal)",
        format: findFormat("SS-b"),
    },
    {
        mnemonic: "UNPK",
        name: "Unpack (packed -> zoned decimal)",
        format: findFormat("SS-b"),
    },
    {
        mnemonic: "STM",
        name: "Store Multiple(32)",
        format: findFormat("RS-a-range"),
    },
    {
        mnemonic: "LM",
        name: "Load Multiple(32)",
        format: findFormat("RS-a-range"),
    },
    {
        mnemonic: "STORAGE_OBTAIN",
        name: "Storage Obtain (GETMAIN)",
        format: findFormat("Macro-Obtain"),
    }

    /*
    
    Here are the instructions that need to be implemented.

        mnemonic: "BRC",
        name: "Branch Relative on Condition"
        format: formats[]

    {




//Not supported in Architecture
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
    {
        mnemonic: "LNR",
        name: "Load Negative",
        format: findFormat("RR"),
    },
    {
        mnemonic: "LPR",
        name: "Load Positive",
        format: findFormat("RR"),
    },
    







// Pseudo code below
/*
    {
        mnemonic: "BALR",
        name: "Branch and Link Register",
        format: formats[0] //RR
    },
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