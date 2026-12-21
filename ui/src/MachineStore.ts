import { create } from "zustand";
import IMachineState, { RegisterName, serializeMachine, getCurrentLineIdx } from "../../src/IMachineState";
import VsCodeApi from "./VsCodeApi";
import { produce } from "immer";
import _ from 'lodash';
import Memory from '../../src/Memory';
import { asciiToEbcdic } from '../../src/Ebcdic';
import useBreakpointStore from "./BreakpointStore";

// One DD name's assignment, as the DD tab edits it and the extension stores it. `resolved` and
// `exists` are filled in by the extension when it reports state back.
export interface DdRow {
    ddname: string;
    path: string;
    recfm?: string;
    lrecl?: number;
    disp?: 'NEW' | 'OLD' | 'MOD' | 'NONE';
    createMode?: 'WORKING_DS' | 'SAME_DIR';
    resolved?: string;
    exists?: boolean;
}

export interface DdState {
    // The folder relative paths are taken from (the workspace folder), if one is open.
    baseDir: string;
    mappings: DdRow[];
}

export interface MachineStore {
    loaded: boolean;
    // DD name -> file assignments for the DD tab. Owned by the extension (kept per workspace), so
    // this only mirrors what it last reported.
    dd: DdState;
    setDdState: (state: DdState) => void;
    saveDd: (mappings: DdRow[]) => void;
    browseDd: (ddname: string, kind: 'open' | 'save') => void;
    machine: IMachineState;
    running: boolean;
    // `Memory` is a plain class, not marked immerable, so immer treats `machine.memory` as an
    // opaque leaf and never drafts into it - mutating `machine.memory.memory[page][idx]` in
    // place (see setMem) is invisible to immer's change detection, so zustand wouldn't notify
    // subscribers on its own. Bumping this plain number alongside the mutation gives immer/
    // zustand something they DO track, forcing the notification/re-render that setMem needs,
    // without allocating a whole new Memory instance on every keystroke.
    memoryTick: number;
    // Registers/memory addresses WRITTEN by the most recently executed instruction, as reported
    // by the extension (see AsmViewProvider's touchedRegisters/Memory.touched) - drives the
    // "what just changed" highlight in the Registers/Memory/Fields panels. This tracks writes,
    // not value differences, so e.g. `LA R4,10` when R4 is already 10 still highlights it.
    // Replaced wholesale on every instruction (not accumulated), so only the previous
    // instruction's writes stay lit, matching "until the next instruction executes". Addresses
    // are absolute (page + byte offset), matching how Memory.decompose reconstructs them.
    changedRegisters: Set<RegisterName>;
    changedAddresses: Set<number>;
    // Which panel produced the current changedRegisters/changedAddresses snapshot. Memory and
    // Fields both ultimately read/write the same underlying bytes, so editing one always changes
    // the other's displayed value too - but a panel shouldn't highlight the exact edit the user
    // just made there themselves (they're already looking right at it); it should only highlight
    // what changed as a side effect *elsewhere*. 'run' (Step/Run) highlights everywhere, same as
    // before.
    changeSource: 'run' | 'memory-panel' | 'fields-panel';
    // Whether the extension has at least one instruction of history to undo - see
    // AsmViewProvider's stepHistory. Drives whether the Step Back button is enabled.
    canStepBack: boolean;
    updateFromExtension: (machine: IMachineState, touchedRegisters: RegisterName[], touchedAddresses: number[], canStepBack: boolean, wtoDelta?: string) => void;
    stopFromExtension: (machine: IMachineState) => void;
    updateRegister: (reg: number, value: number) => void;
    stopInterpreter: () => void;
    runInterpreter: () => void;
    runInterpreterSBS: () => void;
    runInterpreterSBSBack: () => void;
    switchCsect: (index: number) => void;
    setMem: (page: number, idx: number, value: string) => void;
    setFieldValue: (address: number, dstype: string, bytelength: number, raw: string) => void;
    clearFunc: () => void;
    setLogoUri: (uri: string, companyUri?: string) => void;
}

const useMachineStore = create<MachineStore>((_set, get) => {
    /**
     * This setter() function looks daunting but it's just a wrapper that makes writing update functions easier
     * 
     * See examples below. But basically wrap any function that modifies state with this, and make sure "state: MachineStore" is
     * the first argument. Additional arguments needed to perform the state update can be added after state. It's sort of like
     * the 'self' argument in Python classes. When you call the function, the first 'state' argument will be implicitly added
     * and you just pass whatever additional parameters are needed.
     * 
     * A few reasons why this wrapper exists:
     *  1) It uses immer.js to handle state immutability - this guarantees React will update if a deeply nested variable is updated
     * 
     *  2) It removes some nested functions. An example of a function with and without this setter:
     *      Without:   immerInc: () => set(produce((state: State) => { ++state.deep.nested.obj.count }))
     *      With:      immerInc:            setter((state: State) => { ++state.deep.nested.obj.count })
     */
    function setter<A extends any[], R>(fn: (state: MachineStore, ...args: A) => R) {
        return (...args: A) => {
            _set(produce((draftState) => fn(draftState, ...args)));
        };
    }

    /* What is returned here is effectively the initial state, along with functions to modify the state via the UI */
    return ({
        loaded: false,
        dd: { baseDir: '', mappings: [] },
        running: false,
        memoryTick: 0,
        changedRegisters: new Set(),
        changedAddresses: new Set(),
        changeSource: 'run',
        canStepBack: false,
        machine: {
            psw: 0,
            initialPsw: 0,
            initialCsectIndex: 0,
            rawCode: '',
            moduleText: '',
            conditionCode: 0,
            pswStored: 0,
            parsedCode: [],
            csects: [],
            activeCsectIndex: 0,
            linkageStack: [],
            dsectParsed: [],
            wto: '',
            registers: {
                R0: 0n, R1: 0n, R2: 0n, R3: 0n,
                R4: 0n, R5: 0n, R6: 0n, R7: 0n,
                R8: 0n, R9: 0n, R10: 0n, R11: 0n,
                R12: 0n, R13: 0n, R14: 0n, R15: 0n,
            },
            memory: new Memory(),
            DClist: [],
            LogoUri: '',
            CompanyLogoUri: '',
            hiStart: 0,
            hiEnd: 0,
            wasInRange: true,
            lastHighlightedLine: -1,
            executedLines: [],
            dcbs: [],
            equates: {},
            loadCount: 0,
        },

        /* Example of how to update state. When you call this, it's just called like this:
         *    updateRegister(1, 25);
         *
         * No 'state' argument is required. The 'setter' wrapper takes care of that.
         */
        updateRegister: setter((state, reg, value) => {
            let register = `R${reg}` as RegisterName;
            console.log('Writing ', value, ' to ', register);
            // Registers are always stored as their unsigned 32-bit two's-complement bit pattern
            // (matching how every instruction's execute() writes them) - normalizing a negative
            // `value` here (e.g. from typing "-5" in DEC mode) keeps that consistent, so HEX/BIN
            // display modes still show the correct bits instead of a literal "-5" string.
            state.machine.registers[register] = BigInt.asUintN(32, BigInt(value));
        }),

        updateFromExtension: setter((state, newMachine, touchedRegisters, touchedAddresses, canStepBack, wtoDelta) => {
            // The extension is authoritative here (see AsmViewProvider.trackRegisterWrites /
            // Memory.touched) - it already resets these to empty on a fresh load or Clear, so
            // there's no need to re-derive anything from comparing old vs. new state here.
            state.changedRegisters = new Set(touchedRegisters);
            state.changedAddresses = new Set(touchedAddresses);
            state.changeSource = 'run';
            state.canStepBack = canStepBack;
            state.loaded = true;
            // wtoDelta means the extension sent newMachine.wto empty on purpose (see
            // AsmViewProvider.updateUI) - append the new text onto what's already here instead of
            // replacing it, rather than re-transmitting the whole, potentially very large,
            // ever-growing wto text on every single update during a fast Run.
            if (wtoDelta !== undefined) {
                newMachine.wto = state.machine.wto + wtoDelta;
            }
            state.machine = newMachine;
        }),

        stopFromExtension: setter((state, newMachine) => {
            state.running = false;
            state.machine = newMachine;
        }),

        runInterpreter: setter((state) => {
            state.running = true;
            VsCodeApi.postMessage({
                type: 'run-interpreter',
                machineState: serializeMachine(get().machine),
            });
        }),

        runInterpreterSBS: () => {
            VsCodeApi.postMessage({
                type: 'run-interpreter-sbs',
                machineState: serializeMachine(get().machine),
            });
        },

        runInterpreterSBSBack: () => {
            VsCodeApi.postMessage({
                type: 'step-back',
            });
        },

        switchCsect: (index: number) => {
            VsCodeApi.postMessage({
                type: 'switch-csect',
                index,
            });
        },

        clearFunc: setter((state) => {
            state.running = false;
            useBreakpointStore.getState().clearBreakpoints();
            VsCodeApi.postMessage({
                type: 'reset-machine-state',
            });
        }),

        stopInterpreter: setter((state) => {
            state.running = false;
            VsCodeApi.postMessage({
                type: 'stop-interpreter',
            });
        }),

        setLogoUri: setter((state, uri, companyUri) => {
            state.machine.LogoUri = uri;
            if (companyUri !== undefined) state.machine.CompanyLogoUri = companyUri;
        }),

        setDdState: setter((state, ddState) => {
            state.dd = ddState;
        }),

        // The extension keeps the assignments (and answers with the new state), so this only
        // sends the edit. Replaced rather than patched there, so the full list goes every time.
        saveDd: (mappings: DdRow[]) => {
            VsCodeApi.postMessage({ type: 'dd-save', mappings });
        },

        browseDd: (ddname: string, kind: 'open' | 'save') => {
            VsCodeApi.postMessage({ type: 'dd-browse', ddname, kind });
        },

        setMem: setter((state, page, idx, value) => {
            const address = page + idx;

            if (value.length === 0) {
                state.machine.memory.memory[page][idx] = 0;
                state.memoryTick++;
                state.changedAddresses = new Set([address]);
                state.changedRegisters = new Set();
                state.changeSource = 'memory-panel';
                return;
            }

            let match = value.match(/^0*[0-9a-fA-F]{0,2}$/);
            if (!match) return;

            state.machine.memory.memory[page][idx] = parseInt(value, 16);
            state.memoryTick++;
            state.changedAddresses = new Set([address]);
            state.changedRegisters = new Set();
            state.changeSource = 'memory-panel';
        }),

        // Writes a DSECT field's edited value straight into the same underlying memory bytes
        // the Fields table reads from - so it's consistent with, and immediately visible in,
        // the Memory panel too.
        setFieldValue: setter((state, address, dstype, bytelength, raw) => {
            const mem = state.machine.memory;
            const writtenLength = dstype === 'Fullword' ? 4 : dstype === 'Halfword' ? 2 : bytelength;

            try {
                if (dstype === 'Fullword') {
                    if (!/^[0-9a-fA-F]{0,8}$/.test(raw)) return;
                    mem.writeFullword(address, raw.length ? parseInt(raw, 16) : 0);
                } else if (dstype === 'Halfword') {
                    if (!/^[0-9a-fA-F]{0,4}$/.test(raw)) return;
                    mem.writeHalfword(address, raw.length ? parseInt(raw, 16) : 0);
                } else if (dstype === 'Character Length') {
                    if (raw.length > bytelength) return;
                    for (let i = 0; i < bytelength; i++) {
                        // Virtual memory stores character data as EBCDIC (what HLASM/real
                        // hardware actually uses) - only the typed ASCII character itself needs
                        // converting; the zero-fill padding for unused trailing bytes is unchanged.
                        mem.writeByte(address + i, i < raw.length ? asciiToEbcdic(raw.charCodeAt(i)) : 0);
                    }
                } else if (dstype === 'Packed') {
                    // RunScreen.tsx already converts DEC/BIN/HEX input into this field's raw hex
                    // bytes (DEC via packDecimal, since a signed value's BCD layout isn't just its
                    // binary encoding) - this just writes them, sized to the field's own bytelength.
                    if (!/^[0-9a-fA-F]*$/.test(raw) || raw.length > bytelength * 2) return;
                    mem.writeSize(address, bytelength, raw.length ? BigInt('0x' + raw) : 0n);
                } else {
                    return;
                }
            } catch {
                return;
            }

            state.memoryTick++;
            state.changedAddresses = new Set(Array.from({ length: writtenLength }, (_, i) => address + i));
            state.changedRegisters = new Set();
            state.changeSource = 'fields-panel';
        })
    });
});


export default useMachineStore;