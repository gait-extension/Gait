import { create } from "zustand";
import IMachineState, { RegisterName } from "../../src/IMachineState";
import VsCodeApi from "./VsCodeApi";
import { produce } from "immer";
import _ from 'lodash';
import Memory from '../../src/Memory';
import { dsect_parser } from '../../src/DsectParser';

export interface MachineStore {
    loaded: boolean;
    machine: IMachineState;
    running: boolean;
    updateFromExtension: (machine: IMachineState) => void;
    updateRegister: (reg: number, value: number) => void;
    stopInterpreter: () => void;
    runInterpreter: () => void;
    runInterpreterSBS: () => void;
    newWto: (input: string) => void;
    setMem: (page: number, idx: number, value: string) => void;
    clearFunc: () => void;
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
            statusBits: 0,
            pswStored: 0,
            parsedCode: [],
            dsectParsed: [],
            wto: '',
            registers: {
                R0: 0, R1: 0, R2: 0, R3: 0,
                R4: 0, R5: 0, R6: 0, R7: 0,
                R8: 0, R9: 0, R10: 0, R11: 0,
                R12: 0, R13: 0, R14: 0, R15: 0,
            },
            memory: new Memory(),
        },

        /* Example of how to update state. When you call this, it's just called like this:
         *    updateRegister(1, 25);
         *
         * No 'state' argument is required. The 'setter' wrapper takes care of that.
         */
        updateRegister: setter((state, reg, value) => {
            let register = `R${reg}` as RegisterName;
            console.log('Writing ', value, ' to ', register);
            state.machine.registers[register] = value;
        }),

        updateFromExtension: setter((state, newMachine) => {
            state.running = false;
            state.loaded = true;
            state.machine = newMachine;
            /* let newMem = new Memory();
            let ref = newMachine.memory;
            newMem.memory = ref.memory;
            newMem.nextAddress = ref.nextAddress;
            state.machine.memory = newMem; */
        }),

        runInterpreter: setter((state) => {
            state.running = true;
            VsCodeApi.postMessage({
                type: 'run-interpreter',
                machineState: get().machine,
            });
        }),

        runInterpreterSBS: setter((state) => {
            state.running = true;
            VsCodeApi.postMessage({
                type: 'run-interpreter-sbs',
                machineState: get().machine,
            });
        }),

        stopInterpreter: () => {
            VsCodeApi.postMessage({
                type: 'stop-interpreter',
            });
        },

        newWto: setter((state, wto) => {
            state.machine.wto = wto;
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
        }),

        clearFunc: setter((state, newMachine) => {
            state.running = true; //Maintain running state

            state.loaded = true; //Loading is set to false because were resetting
                              //values not loading them.
            state.machine = newMachine; 

            let newMem = new Memory(); //New memory object

            newMachine.memory = newMem.memory; //Clear memory utilzing memory object.

            newMachine.psw = 0; //Reset psw.

            console.log(newMachine.psw);

            newMachine.rawCode = ' '; //Reset rawCode.

            console.log(newMachine.rawCode);

            newMachine.statusBits = 0; //Reset the condition code.

            console.log(newMachine.statusBits);

            newMachine.pswStored = 0; //Reset values stored within PSW.

            console.log(newMachine.pswStored);

            newMachine.parseCode.splice(0, state.machine.parsedCode.length); //Clear parsed instructions

            
         
            newMachine.dsect_parser.splice(0, state.machine.parsedCode.length); //Clear parsed labels

            newMachine.wto = ' ';

            newMachine.registers.fill(0);

            

        })
        //clear memory
        //clear text from dsect
        //any text clear out

    });
});


export default useMachineStore;