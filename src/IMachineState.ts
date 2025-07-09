import Memory from "./Memory";
import { DSinterface } from "./ParserInterfaces";
import { Instruction } from "./ParserInterfaces";

export type RegisterName = 'R0' | 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R7' | 'R8' | 'R9' | 'R10' | 'R11' | 'R12' | 'R13' | 'R14' | 'R15';

interface IMachineState {
    registers: {
        R0: number,
        R1: number,
        R2: number,
        R3: number,
        R4: number,
        R5: number,
        R6: number,
        R7: number,
        R8: number,
        R9: number,
        R10: number,
        R11: number,
        R12: number,
        R13: number,
        R14: number,
        R15: number
    };
    
    psw: number;
    pswStored: number;
    statusBits: number;
    rawCode: string;
    memory: Memory;
    dsectParsed: DSinterface[];
    parsedCode: Instruction[];
    wto: string;
};

export default IMachineState;