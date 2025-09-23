import Memory from "./Memory";
import { DSinterface } from "./ParserInterfaces";
import { DCinterface } from "./ParserInterfaces";
import { Instruction } from "./ParserInterfaces";

//Register names
export const RegisterNames = ['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10', 'R11', 'R12', 'R13', 'R14', 'R15'] as const;
export type RegisterName = typeof RegisterNames[number];

export function nextRegister(reg: RegisterName): RegisterName {
    return RegisterNames[RegisterNames.indexOf(reg)+1];
}

interface IMachineState {
    registers: {
        [R in RegisterName]: number
    };
    
    psw: number;    //Program status word which contains the ILC, CC, Program Mask and the Instruction Address
    pswStored: number;  //Return address is stored after a jump for example.
    statusBits: number; //Status bits represents the condition code for an instruction.
    rawCode: string;
    memory: Memory;     //Allocates memory
    dsectParsed: DSinterface[][];     //Contains parsed data derived from DSECT i.e label, Defined Constant Values.
    DClist: DCinterface[];
    parsedCode: Instruction[];      //Contains pasrsed instruction data from the CSECT
    wto: string;    
};

export default IMachineState;