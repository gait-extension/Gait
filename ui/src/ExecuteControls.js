"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.default = ExecuteControls;
const MachineStore_1 = __importDefault(require("./MachineStore"));
function ExecuteControls() {
    let { running, runInterpreter, stopInterpreter, runInterpreterSBS, clearFunc } = (0, MachineStore_1.default)();
    const toggle = () => {
        if (running) {
            stopInterpreter();
        }
        else {
            runInterpreter();
        }
    };
    return <div className="controls">
    <button style={{ marginRight: 10 }} onClick={toggle}>{running ? 'Stop' : 'Run'}</button>
    <button disabled={running} onClick={runInterpreterSBS}>Step</button>

    <button style={{ marginLeft: 10 }} onClick={clearFunc}>Clear</button>

    </div>;
}
//# sourceMappingURL=ExecuteControls.js.map