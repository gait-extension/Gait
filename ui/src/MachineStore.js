"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const zustand_1 = require("zustand");
const IMachineState_1 = require("../../src/IMachineState");
const VsCodeApi_1 = __importDefault(require("./VsCodeApi"));
const immer_1 = require("immer");
const Memory_1 = __importDefault(require("../../src/Memory"));
const useMachineStore = (0, zustand_1.create)((_set, get) => {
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
    function setter(fn) {
        return (...args) => {
            _set((0, immer_1.produce)((draftState) => fn(draftState, ...args)));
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
            memory: new Memory_1.default(),
            DClist: [],
        },
        /* Example of how to update state. When you call this, it's just called like this:
         *    updateRegister(1, 25);
         *
         * No 'state' argument is required. The 'setter' wrapper takes care of that.
         */
        updateRegister: setter((state, reg, value) => {
            let register = `R${reg}`;
            console.log('Writing ', value, ' to ', register);
            state.machine.registers[register] = BigInt(value);
        }),
        updateFromExtension: setter((state, newMachine) => {
            state.loaded = true;
            state.machine = newMachine;
        }),
        stopFromExtension: setter((state) => {
            state.running = false;
        }),
        runInterpreter: setter((state) => {
            state.running = true;
            VsCodeApi_1.default.postMessage({
                type: 'run-interpreter',
                machineState: (0, IMachineState_1.serializeMachine)(get().machine),
            });
        }),
        runInterpreterSBS: () => {
            VsCodeApi_1.default.postMessage({
                type: 'run-interpreter-sbs',
                machineState: (0, IMachineState_1.serializeMachine)(get().machine),
            });
        },
        clearFunc: setter((state) => {
            state.running = false;
            VsCodeApi_1.default.postMessage({
                type: 'reset-machine-state',
            });
        }),
        stopInterpreter: setter((state) => {
            state.running = false;
            VsCodeApi_1.default.postMessage({
                type: 'stop-interpreter',
            });
        }),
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
            if (!match)
                return;
            state.machine.memory.memory[page][idx] = parseInt(value, 16);
        })
    });
});
exports.default = useMachineStore;
//# sourceMappingURL=MachineStore.js.map