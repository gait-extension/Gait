import Memory from "./Memory";
import { DSinterface,
         DCinterface,
         Instruction } from "./ParserInterfaces";

//Register names
export const RegisterNames = ['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10', 'R11', 'R12', 'R13', 'R14', 'R15'] as const;
export type RegisterName = typeof RegisterNames[number];

export function nextRegister(reg: RegisterName): RegisterName {
    return RegisterNames[RegisterNames.indexOf(reg)+1];
}

// Walks forward from `machine.psw`, skipping entries whose parsed format is a no-op placeholder
// (e.g. DS reservations), to find the source line the next real instruction sits on. Shared by
// the webview (to highlight that line, and match it against user-set breakpoints for display)
// and the extension host's run loop (to decide, on the exact same line numbering, whether the
// instruction about to execute is one the user flagged) so both always agree on which line the
// PSW is "sitting on".
export function getCurrentLineIdx(machine: IMachineState): number {
    let idx = machine.psw;
    while (idx < machine.parsedCode.length && machine.parsedCode[idx].spec.format.formatName === 'Dummy') {
        idx++;
    }
    return idx < machine.parsedCode.length ? machine.parsedCode[idx].codeLine.lineNum : -1;
}

export function serializeMachine(state: IMachineState) {
    const replacer = (key: string, value: any) => {
        if (typeof value === 'bigint') {
            return value.toString(); // Convert BigInt to its string representation
        }
        return value;
    };

    return JSON.stringify(state, replacer);
}

export function deserializeMachine(json: string) {
    let state: IMachineState = JSON.parse(json);
    for (let reg of RegisterNames) {
        state.registers[reg] = BigInt(state.registers[reg]);
    }

    let newMem = new Memory();
    let ref = state.memory;
    newMem.memory = ref.memory;
    newMem.nextAddress = ref.nextAddress;
    state.memory = newMem;
    return state;
}

// One discovered CSECT's own code, independent of any other CSECT in the same module - mirrors
// dsectParsed's per-DSECT array shape so the Code panel's CSECT dropdown can enumerate these the
// same way the Memory panel's DSECT dropdown enumerates dsectParsed.
export interface CsectSection {
    name: string;
    rawCode: string;
    hiStart: number;
    parsedCode: Instruction[];
}

interface IMachineState {
    registers: {
        [R in RegisterName]: bigint
    };

    psw: number;    //Program status word which contains the ILC, CC, Program Mask and the Instruction Address
    pswStored: number;  //Return address is stored after a jump for example.
    conditionCode: number; //Status bits represents the condition code for an instruction.
    rawCode: string;
    // The whole module's source, regardless of selection/CSECT - lets the Code panel show every
    // loaded CSECT in the context of the full file, graying out whatever isn't part of any of
    // them (see AsmViewProvider.interpret_code).
    moduleText: string;
    memory: Memory;     //Allocates memory
    dsectParsed: DSinterface[][];     //Contains parsed data derived from DSECT i.e label, Defined Constant Values.
    DClist: DCinterface[];
    parsedCode: Instruction[];      //Contains pasrsed instruction data from the CSECT
    // Every CSECT discovered in the module (that overlaps the current selection - see
    // AsmViewProvider.interpret_code) - rawCode/hiStart/parsedCode above always mirror
    // csects[activeCsectIndex], kept as their own top-level fields so execute.ts and the Code
    // panel don't need to know about multi-CSECT support at all.
    csects: CsectSection[];
    activeCsectIndex: number;
    wto: string;
    didJump?: boolean;
    LogoUri: string;
    hiStart: number;
    equates: Record<string, number>;   //Symbol table built from `NAME EQU <number>` lines (see CsectParser's buildEquates)
    // Incremented once per "Load Assembly Code" (and Clear), regardless of whether the reloaded
    // code is identical to what was already loaded - rawCode alone can't signal that case, since
    // reloading the exact same text doesn't change its value at all.
    loadCount: number;
};

export default IMachineState;