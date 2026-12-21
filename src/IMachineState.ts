import Memory from "./Memory";
import { DSinterface,
         DCinterface,
         LiteralEntry,
         Instruction } from "./ParserInterfaces";

//Register names
export const RegisterNames = ['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10', 'R11', 'R12', 'R13', 'R14', 'R15'] as const;
export type RegisterName = typeof RegisterNames[number];

export function nextRegister(reg: RegisterName): RegisterName {
    return RegisterNames[RegisterNames.indexOf(reg)+1];
}

// Walks forward from `machine.psw`, skipping entries whose parsed format is a no-op placeholder
// (e.g. DS reservations), to find the source line the next real instruction sits on. Used both by
// execute.ts (is that line still in the highlighted range) and by the run loop (does it hit a
// breakpoint), so the two agree on which line the PSW is sitting on.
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
    // Each stacked entry's registers went out as strings too (see serializeMachine's replacer).
    for (const entry of state.linkageStack ?? []) {
        for (let reg of RegisterNames) {
            entry.registers[reg] = BigInt(entry.registers[reg]);
        }
    }

    let newMem = new Memory();
    let ref = state.memory;
    newMem.memory = ref.memory;
    newMem.nextAddress = ref.nextAddress;
    state.memory = newMem;
    return state;
}

// A DCB found in the loaded code. Plain data for the DD screen, which lists each one's DD name so
// it can be assigned a file.
export interface DcbInfo {
    label: string;
    ddname: string;
    csect: string;
    recfm: string;
    lrecl: number;
    macrf: string[];
}

// One discovered CSECT's own code. Mirrors dsectParsed's per-DSECT array shape so the Code panel's
// dropdown can enumerate these the way the Memory panel enumerates dsectParsed.
export interface CsectSection {
    name: string;
    rawCode: string;
    hiStart: number;
    hiEnd: number;
    parsedCode: Instruction[];
    // Absolute module lines bounding this CSECT's FULL body, so execute.ts can re-slice moduleText
    // and re-run csectParser for it alone when a branch switches into it - re-establishing its
    // DSECT/USING addressability, as activateCsect does for a manual dropdown switch.
    csectStartLine: number;
    csectEndLine: number;
    // Where this CSECT was loaded: one contiguous block holding its instructions followed by its
    // own DS/DC storage, so code and data share ONE address space as on real hardware. Every
    // register-visible address (a BALR/BAL return address, `LA reg,LABEL`, a bare CSECT name) is a
    // real offset from here, dereferenceable through machine.memory.
    loadAddress: number;
    // codeLength bounds the instruction region; storage runs from there to totalLength. So
    // [loadAddress, +codeLength) is branchable code and [+codeLength, +totalLength) is its data.
    codeLength: number;
    totalLength: number;
    // This CSECT's own storage and literal pool, offsets relative to loadAddress. Carried from the
    // first pass (see CsectParser.CsectLayout) for the Code panel's Object tab. An array, not the
    // layout's Map, since a Map doesn't survive the JSON round trip to the webview.
    selfStorageFields: DSinterface[];
    literals: LiteralEntry[];
}

// One linkage-stack state entry, as BAKR forms and PR unstacks. The real facility also saves the
// PSW's other fields and the access registers; only what this interpreter models is kept.
export interface LinkageStackEntry {
    // Instruction address PR resumes at - BAKR's R1 contents, or the next instruction if R1 is 0.
    returnAddress: number;
    // The caller's registers at the point of the BAKR. PR restores only R2-R14 from these.
    registers: { [R in RegisterName]: bigint };
}

// A real OS passes a return address into the caller in R14. This interpreter IS the caller, so
// `BR 14` through it means the program finished. Far below Memory's allocation pool (which starts
// at 0x18E00000 and only grows), so it can't collide with a real load address or data block.
export const RETURN_TO_CALLER_ADDRESS = 0x00A00000;

// Label for a CSECT block whose section has no name - the implicit control section a module gets
// when it omits CSECT/START. Shared so the extension host and webview agree.
export const UNNAMED_CSECT_LABEL = '(unnamed CSECT)';

// An instruction's real byte address: its CSECT's load address plus the offset the location
// counter assigned it (see CsectParser.computeCsectLayout). One index past the last instruction
// resolves to the end of the code region - the return address for a call from the last statement.
export function instructionAddress(machine: IMachineState, csectIndex: number, pswIndex: number): number | null {
    const csect = machine.csects[csectIndex];
    if (!csect) return null;
    if (pswIndex === csect.parsedCode.length) return csect.loadAddress + csect.codeLength;
    const instr = csect.parsedCode[pswIndex];
    return instr ? csect.loadAddress + instr.offset : null;
}

// Reverse of instructionAddress: which CSECT and instruction an address names, or null if it isn't
// on an instruction boundary in any loaded CSECT (mid-instruction, in a data region, or wild - all
// S0C1/S0C4 territory on real hardware).
export function resolveCodeAddress(machine: IMachineState, address: number): { csectIndex: number, pswIndex: number } | null {
    for (let i = 0; i < machine.csects.length; i++) {
        const csect = machine.csects[i];
        if (address < csect.loadAddress || address > csect.loadAddress + csect.totalLength) continue;
        const offset = address - csect.loadAddress;
        // Where a normal return lands after the last instruction - reported as one-past-the-end so
        // execute()'s end-of-code check handles it rather than treating it as a bad address.
        if (offset === csect.codeLength) return { csectIndex: i, pswIndex: csect.parsedCode.length };
        const pswIndex = csect.parsedCode.findIndex(instr => instr.offset === offset);
        return pswIndex === -1 ? null : { csectIndex: i, pswIndex };
    }
    return null;
}

interface IMachineState {
    registers: {
        [R in RegisterName]: bigint
    };

    psw: number;    //Program status word which contains the ILC, CC, Program Mask and the Instruction Address
    // Where execution started for the active CSECT - the first instruction in its highlighted
    // range, not always 0 (see findInitialPsw). psw resets to this, not 0, once the run ends.
    initialPsw: number;
    // Which CSECT was active when the run started. A cross-CSECT branch can change
    // activeCsectIndex mid-run, so the end of a run must switch back to THIS one (re-establishing
    // its addressability) before resetting to initialPsw.
    initialCsectIndex: number;
    pswStored: number;  //Return address is stored after a jump for example.
    conditionCode: number; //Status bits represents the condition code for an instruction.
    rawCode: string;
    // The whole module's source, regardless of selection - lets the Code panel show every loaded
    // CSECT in context, graying out whatever belongs to none of them.
    moduleText: string;
    memory: Memory;     //Allocates memory
    dsectParsed: DSinterface[][];     //Contains parsed data derived from DSECT i.e label, Defined Constant Values.
    DClist: DCinterface[];
    parsedCode: Instruction[];      //Contains pasrsed instruction data from the CSECT
    // Every CSECT overlapping the current selection. rawCode/hiStart/hiEnd/parsedCode above always
    // mirror csects[activeCsectIndex], kept top-level so execute.ts and the Code panel don't need
    // to know about multi-CSECT support.
    csects: CsectSection[];
    activeCsectIndex: number;
    // The linkage stack BAKR pushes onto and PR pops from - the ESA/390 facility that replaces
    // save-area chaining for prolog/epilogue linkage.
    linkageStack: LinkageStackEntry[];
    wto: string;
    didJump?: boolean;
    LogoUri: string;
    // Webview address of the 21CS logo shown on the welcome screen. Served from the extension's own
    // graphics folder, so it works offline.
    CompanyLogoUri: string;
    hiStart: number;
    // Exclusive end of the active CSECT's highlighted range. A branch outside [hiStart, hiEnd) is
    // still honored (a call to a subroutine elsewhere), but plain fallthrough past it ends the run.
    hiEnd: number;
    // Whether the last executed line was within [hiStart, hiEnd) - lets execute() tell falling off
    // the range's edge apart from already running in branched-to subroutine code.
    wasInRange: boolean;
    // Absolute line of the instruction queued next - what the Code panel and editor decoration
    // highlight. Its own field rather than derived from psw, so it can be reset to the run's
    // starting line when execution ends (that line IS what a further Step will run).
    lastHighlightedLine: number;
    // Every line executed at least once this run, including ones outside the highlighted range
    // reached by a branch. The Code panel syntax-highlights these permanently, not just the queued
    // line.
    executedLines: number[];
    // Every DCB macro in the loaded modules.
    dcbs: DcbInfo[];
    equates: Record<string, number>;   //Symbol table built from `NAME EQU <number>` lines (see CsectParser's buildEquates)
    // Incremented once per "Load Assembly Code" (and Clear), regardless of whether the reloaded
    // code is identical to what was already loaded - rawCode alone can't signal that case, since
    // reloading the exact same text doesn't change its value at all.
    loadCount: number;
};

export default IMachineState;