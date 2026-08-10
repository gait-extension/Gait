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
// (e.g. DS reservations), to find the source line the next real instruction sits on. Used by
// execute.ts both to decide whether that line is still within the highlighted range (and update
// the frozen "last highlighted" line the webview actually displays/scrolls to) and, in the
// extension host's run loop, to check that same line against user-set breakpoints - so both stay
// in agreement about which line the PSW is "sitting on".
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
    hiEnd: number;
    parsedCode: Instruction[];
    // Absolute module lines bounding this CSECT's own FULL body (from its own CSECT statement up
    // to whatever closes it) - lets execute.ts re-slice moduleText and re-run csectParser for this
    // CSECT alone (to re-establish its own DSECT/USING addressability) when a branch switches into
    // it, the same way AsmViewProvider.activateCsect does for a manual CSECT-dropdown switch.
    csectStartLine: number;
    csectEndLine: number;
    // Where this CSECT was actually loaded in memory, exactly as a real link-edit/program-fetch
    // would place it - one contiguous block holding its instructions followed by its own DS/DC
    // storage, so code and data share ONE address space the way they do on real hardware. Every
    // register-visible address (a BALR/BASR/BAL return address, a `LA reg,LABEL`, a bare CSECT
    // name) is a genuine offset from here, dereferenceable through machine.memory like any other.
    loadAddress: number;
    // Byte length of just the instruction region (offset 0 up to the first byte past the last
    // real instruction). Data declared by the CSECT's own DS/DC statements follows it, out to
    // totalLength - so [loadAddress, loadAddress+codeLength) is branchable code and
    // [loadAddress+codeLength, loadAddress+totalLength) is its storage.
    codeLength: number;
    totalLength: number;
    // This CSECT's own DS/DC storage and literal pool, offsets relative to loadAddress - carried
    // through from the first pass (see CsectParser.CsectLayout) purely so the Code panel's Object
    // tab can lay the whole block out: which bytes are instructions, which are declared storage,
    // and which are pooled constants. A plain array rather than the layout's Map, since a Map
    // doesn't survive the JSON round trip to the webview.
    selfStorageFields: DSinterface[];
    literals: LiteralEntry[];
}

// A real OS hands a program a genuine return address in R14 before entry, pointing back into the
// caller. This interpreter IS the caller, so `BR 14` through it means "the program is finished".
// Deliberately far below Memory's own allocation pool (which starts at 0x18E00000 and only ever
// grows upward), so it can never collide with a real CSECT load address or data block.
export const RETURN_TO_CALLER_ADDRESS = 0x00A00000;

// What to call a CSECT's memory block in the Fields/Memory panels when the section has no name of
// its own - i.e. the implicit control section a module gets when it omits the CSECT/START
// statement entirely. Shared so both the extension host and the webview label it identically.
export const UNNAMED_CSECT_LABEL = '(unnamed CSECT)';

// The real byte address of one instruction - the CSECT's load address plus the offset its own
// location counter assigned it at parse time (see CsectParser.computeCsectLayout). An index one
// past the last instruction resolves to the end of the code region, which is exactly where the
// location counter would sit: that's the legitimate return address for a call made from the
// CSECT's very last instruction.
export function instructionAddress(machine: IMachineState, csectIndex: number, pswIndex: number): number | null {
    const csect = machine.csects[csectIndex];
    if (!csect) return null;
    if (pswIndex === csect.parsedCode.length) return csect.loadAddress + csect.codeLength;
    const instr = csect.parsedCode[pswIndex];
    return instr ? csect.loadAddress + instr.offset : null;
}

// Reverse of instructionAddress: which CSECT and instruction a real code address names, or null
// if it doesn't land on an instruction boundary in any loaded CSECT (branching into the middle of
// an instruction, into a CSECT's data region, or at a wild address - all genuine S0C1/S0C4
// territory on real hardware).
export function resolveCodeAddress(machine: IMachineState, address: number): { csectIndex: number, pswIndex: number } | null {
    for (let i = 0; i < machine.csects.length; i++) {
        const csect = machine.csects[i];
        if (address < csect.loadAddress || address > csect.loadAddress + csect.totalLength) continue;
        const offset = address - csect.loadAddress;
        // Falling off the end of the code region is how a normal return lands once the program's
        // last instruction has run - reported as "one past the last instruction" so execute()'s
        // existing end-of-code check handles it, rather than as a bad address.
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
    // The PSW execution actually started at for the active CSECT - the first instruction within
    // its highlighted range, which isn't always 0 (see AsmViewProvider.interpret_code's
    // findInitialPsw). psw resets to this, not a hardcoded 0, once the run ends.
    initialPsw: number;
    // Which CSECT was active when this run/session started - a cross-CSECT branch (see execute.ts)
    // can switch activeCsectIndex mid-run, so once execution ends it has to switch back to THIS
    // CSECT (re-establishing its own addressability) before resetting to initialPsw, not just reset
    // psw against whatever CSECT happened to be active at that moment.
    initialCsectIndex: number;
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
    // AsmViewProvider.interpret_code) - rawCode/hiStart/hiEnd/parsedCode above always mirror
    // csects[activeCsectIndex], kept as their own top-level fields so execute.ts and the Code
    // panel don't need to know about multi-CSECT support at all.
    csects: CsectSection[];
    activeCsectIndex: number;
    wto: string;
    didJump?: boolean;
    LogoUri: string;
    hiStart: number;
    // Exclusive end (absolute line) of the active CSECT's own highlighted/selected range - a
    // branch landing outside [hiStart, hiEnd) is still honored (e.g. a call to a subroutine
    // elsewhere in the same CSECT), but plain sequential fallthrough past this boundary ends the
    // run, same as always reaching the true end of the code (see execute.ts).
    hiEnd: number;
    // Whether the line last executed fell within [hiStart, hiEnd) - lets execute() tell "just
    // fell through past the edge of the highlighted range" apart from "already running in
    // subroutine code that was explicitly branched to".
    wasInRange: boolean;
    // Absolute line of the instruction currently queued to run next - what the Code panel and the
    // real editor's decoration actually highlight, kept as its own field (rather than derived
    // live from psw) so it can be explicitly reset to the run's starting line once execution ends
    // (see AsmViewProvider.resetPswToStart/execute()'s postamble) - at that point it's the run's
    // first instruction again, which genuinely IS what a further Step/Run executes next, so it's
    // shown as queued/highlighted like any other real next instruction.
    lastHighlightedLine: number;
    // Every absolute line that has been executed at least once this run (including ones outside
    // the highlighted range, reached via an explicit branch to a subroutine elsewhere in the
    // CSECT) - the Code panel syntax-highlights these permanently, alongside the highlighted
    // range itself, instead of only the line currently queued.
    executedLines: number[];
    equates: Record<string, number>;   //Symbol table built from `NAME EQU <number>` lines (see CsectParser's buildEquates)
    // Incremented once per "Load Assembly Code" (and Clear), regardless of whether the reloaded
    // code is identical to what was already loaded - rawCode alone can't signal that case, since
    // reloading the exact same text doesn't change its value at all.
    loadCount: number;
};

export default IMachineState;