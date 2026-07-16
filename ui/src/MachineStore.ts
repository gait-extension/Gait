import { create } from "zustand";
import IMachineState, { RegisterName, serializeMachine } from "../../src/IMachineState";
import VsCodeApi from "./VsCodeApi";
import { produce } from "immer";
import _ from 'lodash';
import Memory from '../../src/Memory';

export interface MachineStore {
    loaded: boolean;
    machine: IMachineState;
    running: boolean;
    updateFromExtension: (machine: IMachineState) => void;
    stopFromExtension: (machine: IMachineState) => void;
    updateRegister: (reg: number, value: number) => void;
    stopInterpreter: () => void;
    runInterpreter: () => void;
    runInterpreterSBS: () => void;
    newWto: (input: string) => void;
    setMem: (page: number, idx: number, value: string) => void;
    clearFunc: () => void;
    setLogoUri: (uri: string) => void;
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
        running: false,
        machine: {
            psw: 0,
            rawCode: '',
            conditionCode: 0,
            pswStored: 0,
            parsedCode: [],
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
            hiStart: 0,
        },

        /* Example of how to update state. When you call this, it's just called like this:
         *    updateRegister(1, 25);
         *
         * No 'state' argument is required. The 'setter' wrapper takes care of that.
         */
        updateRegister: setter((state, reg, value) => {
            let register = `R${reg}` as RegisterName;
            console.log('Writing ', value, ' to ', register);
            state.machine.registers[register] = BigInt(value);
        }),

        updateFromExtension: setter((state, newMachine) => {
            state.loaded = true;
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

        clearFunc: setter((state) => {
            state.running = false;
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

        newWto: setter((state, wto) => {
            state.machine.wto = wto;
        }),

        setLogoUri: setter((state, uri) => {
            state.machine.LogoUri = uri;
        }),

        setMem: setter((state, page, idx, value) => {
            console.log(value);
            if (value.length === 0) {
                state.machine.memory.memory[page][idx] = 0;
                return;
            }

            let match = value.match(/^0*[0-9a-fA-F]{0,2}$/);
            console.log(match);
            if (!match) return;

            state.machine.memory.memory[page][idx] = parseInt(value, 16);
        })
    });
});


export default useMachineStore;