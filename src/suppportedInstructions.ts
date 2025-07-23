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
        formatName: "My-Branch",
        operandTypes:["register"],
        length: 1
    },
    {
        formatName: "My-Jump",
        operandTypes:["special"], //This was a specialStr, not sure what to do here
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
];

export const supportedInstructions: InstructionSpec[] = [
    {
        mnemonic: "A", 
        name: "Add(32)",
        format: formats[0] //RX-a
    },
    {
        mnemonic: "S",
        name: "Subtract(32)", 
        format: formats[0] //RX-a
    },
    {
        mnemonic: "M",
        name: "Multiply(32)",
        format: formats[0] //RX-a
    },
    {
        mnemonic: "D",
        name: "Divide(32)",
        format: formats[0] //RX-a
    },
    {
        mnemonic: "AHI",
        name: "Add Halfword Immediate(32<-16)",
        format: formats[5] //RI-a
    },
    {
        mnemonic: "C",
        name: "Compare(32)",
        format: formats[0] //RX-a
    },
    {
        mnemonic: "MVC",
        name: "Move (character)",
        format: formats[4] //SS-a
    },
    {
        mnemonic: "L",
        name: "Load(32)",
        format: formats[0] //RX-a
    },
    {
        mnemonic: "ST",
        name: "Store(32)",
        format: formats[0] //RX-a
    },
    {
        mnemonic: "LR",
        name: "Load Register(32)",
        format: formats[2] //RR
    },
    {
        mnemonic: "LA",
        name: "Load Address",
        format: formats[0] //RX-a
    },
    {
        mnemonic: "LHI",
        name: "Load Halfword Immediate(32<-16)",
        format: formats[5] //RI-a
    },
    {
        mnemonic: "DR",
        name: "Divide (32<-64)",
        format: formats[2] //RR
    },
    {
        mnemonic: "LTR",
        name: "Load and Test(32)",
        format: formats[2] //RR
    },
    {
        mnemonic: "SLFI",
        name: "Subtract Logical Immediate(32)",
        format: formats[6] //RIL-a
    },
    {
        mnemonic: "LLC",
        name: "Load Logical Character(32<-8)",
        format: formats[7] //RXY-a
    },
    {
        mnemonic: "XC",
        name: "Exclusive OR(Character)",
        format: formats[4] //SS-a
    },
    {
        mnemonic: "STH",
        name: "Store Halfword(16)",
        format: formats[0] //RX-a
    },
    {
        mnemonic: "STC",
        name: "Store Halfword",
        format: formats[0] //RX-a
    },
    {
        mnemonic: "CR",
        name: "Compare Registers(32)",
        format: formats[2] //RR
    },
    {
        mnemonic: "BR",
        name: "Branch(32)",
        format: formats[8] //My-Branch
    },
    {
        mnemonic: "B",
        name: "Branch(32)",
        format: formats[8] //My-Branch
    },
    {
        mnemonic: "BAS",
        name: "Branch and Save(32)",
        format: formats[0] //RX-a
    },
    {
        mnemonic: "JZ",
        name: "Jump Zero(32)",
        format: formats[9] //My-Jump
    },
    {
        mnemonic: "JNZ",
        name: "Jump Not Zero(32)",
        format: formats[9] //My-Jump
    },
    {
        mnemonic: "J",
        name: "Jump (32)",
        format: formats[9] //My-Jump
    },
    {
        mnemonic: "XR",
        name: "Exclusive OR(32)",
        format: formats[2] //RR
    },
    {
        mnemonic: "WTO",
        name: "Write to Operator",
        format: formats[10] //WTO
    },
    {
        mnemonic: "DS",
        name: "Data Section??",
        format: formats[11] //Dummy
    },
    {
        mnemonic: "MR",
        name: "Multiply Register(64<-32)",
        format: formats[2] //RR
    },
    {
        mnemonic: "SR",
        name: "Subtract Register(32)",
        format: formats[2] //RR
    },
    {
        mnemonic: "BC",
        name: "Branch on Condition",
        format: formats[2] //RX
    },
    {
        mnemonic: "AR",
        name: "Add Register(32)",
        format: formats[0] //RR
    },
    {
        mnemonic: "OR",
        name: "Or Registers",
        format: formats[2] //RR
    },
    {
        mnemonic: "BAL",
        name: "Branch and Link",
        format: formats[0] //RX-a
    },   
    {
        mnemonic: "CLC",
        name: "Compare Logical(character)",
        format: formats[4] //SS-a
    }, 
    {
        mnemonic: "BCR",
        name: "Branch on Condition Register",
        format: formats[2] //RR
    },
    {
        mnemonic: "SPM",
        name: "Set Program Mask",
        format: formats[2] //RR
    },
    {
        mnemonic: "IC",
        name: "Insert Character",
        format: formats[0] //RX-a
    },    
    {
        mnemonic: "LTDR",
        name: "Load AND Test(L)",
        format: formats[2] //RR
    },
    {
        mnemonic: "SLR",
        name: "Subtract Logical Registers",
        format: formats[2] //RR
    },
    {
        mnemonic: "BCTR",
        name: "Branch on Count Register",
        format: formats[2] //RR
    },
    {
        mnemonic: "CLR",
        name: "Compare Logical Registers",
        format: formats[2] //RR
    },
    {
        mnemonic: "BASR",
        name: "Branch and Save Register",
        format: formats[2] //RR
    },
    {
        mnemonic: "CLGR",
        name: "Compare Logical",
        format: formats[4] // RRE
    },




//Not supported in Architecture
    {
        mnemonic: "LPDR",
        name: "Load Positive(L)",
        format: formats[2] //RR
    },
    {
        mnemonic: "LCDR",
        name: "Load Complement(L)",
        format: formats[2] //RR
    },
    {
        mnemonic: "LPER",
        name: "Load Positive(S)",
        format: formats[2] //RR
    },
    {
        mnemonic: "LNR",
        name: "Load Negative",
        format: formats[2] //RR
    },
    {
        mnemonic: "LPR",
        name: "Load Positive",
        format: formats[2] //RR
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