"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.App = App;
const react_1 = require("react");
require("./App.css");
const utils_1 = require("./utils");
const MachineStore_1 = __importDefault(require("./MachineStore"));
const ExecuteControls_1 = __importDefault(require("./ExecuteControls"));
const IMachineState_1 = require("../../src/IMachineState");
const Memory_1 = __importDefault(require("../../src/Memory"));
// import companyLogo from './FORGE-Icon.svg';
function App() {
    const { loaded, updateFromExtension, stopFromExtension, newWto } = (0, MachineStore_1.default)();
    (0, utils_1.once)(() => {
        window.addEventListener('message', event => {
            const message = event.data; // The json data that the extension sent
            switch (message.type) {
                case 'vm-run-update':
                    {
                        updateFromExtension((0, IMachineState_1.deserializeMachine)(message.machineState));
                        break;
                    }
                case 'vm-new-wto':
                    {
                        newWto(message.wto);
                        break;
                    }
                case 'vm-termination':
                    {
                        stopFromExtension();
                        break;
                    }
            }
        });
    });
    if (!loaded) {
        return <WelcomeScreen />;
    }
    else {
        return <RunScreen />;
    }
}
function WelcomeScreen() {
    return (<div style={{ alignContent: 'flex-start' }}>
            {/* <img src={companyLogo} alt="21CS Logo"></img> */}
            
            
            
            <h1>Welcome to Forge, the High-level Assembler Interpreter for VScode!</h1>

            

            <p>Highlight a section of code and select 'Load Assembly Code''</p>

            <p style={{ display: 'flex', justifyContent: 'right', margin: 0, marginTop: 50 }}> Pre-Release Version: 0.1.3</p>
            <p style={{ display: 'flex', justifyContent: 'right', margin: 0 }}> 21CS Proprietary Software</p>
            <img style={{ height: '100px', float: 'right', marginLeft: 5, marginTop: 10 }} src='https://cdn.nwe.io/files/x/9a/36/18c0753905389955eeef81d868eb.png' alt="Description"/>
        </div>);
}
function RunScreen() {
    let { machine } = (0, MachineStore_1.default)();
    let LogoURI = machine?.LogoUri;
    return (<div style={{ marginTop: 30, top: 0, left: 0, position: 'absolute', width: '98vw' }}>
            
            <div style={{ position: 'absolute', height: '100px', width: '98%', pointerEvents: 'none' }}>

                <div className='logos' style={{ float: 'right', margin: 0 }}>
                    <p style={{ display: 'flex', justifyContent: 'right', margin: 0 }}> Pre-Release Version: 0.1.3</p>
                    <p style={{ display: 'flex', justifyContent: 'right', margin: 0 }}> 21CS Proprietary Software</p>
                    <img style={{ height: '100px', float: 'right', marginTop: 10 }} src='https://cdn.nwe.io/files/x/9a/36/18c0753905389955eeef81d868eb.png' alt="21cs Logo"/>
                </div>

                <div className='forgelogos' style={{ height: '130px', float: 'right', clear: 'none', margin: 0, paddingRight: 50 }}>
                    <img style={{ height: '100px', float: 'right', marginTop: 20 }} src={LogoURI} alt="Forge Logo"/>
                </div>

            </div>
            <CodeSection />
            <MemorySection />
        </div>);
}
function CodeSection() {
    let { machine } = (0, MachineStore_1.default)();
    let nextInstr = (0, IMachineState_1.nextInstruction)(machine);
    return (<div className="flexcontainer">
            <div className='emptybg'>
            </div>

            <div className="griditem">
                <ExecuteControls_1.default />
                <div style={{ paddingLeft: 20 }}>Next Instruction: <code>{nextInstr?.codeLine.rawCode || 'None'}</code></div>
                <div style={{ paddingLeft: 20 }}>PSW: <code>{machine?.psw}</code></div>
                <div style={{ paddingLeft: 20 }}>Condition Code: <code>{machine?.conditionCode}</code></div>
                <div style={{ paddingLeft: 20 }}>Will Branch: <code>{(machine.willJump) ? 'Yes' : 'No'}</code></div>
            </div>
            
            <div className="griditem">
                <RegistersView />
            </div>
            
        </div>);
}
function MemorySection() {
    const [tab, setTab] = (0, react_1.useState)('json');
    const [tab2, setTab2] = (0, react_1.useState)('Code');
    const { machine } = (0, MachineStore_1.default)();
    const formatRawCodeWithArrow = (raw) => {
        if (!raw)
            return '';
        const lines = raw.split('\n');
        let nextInstr = (0, IMachineState_1.nextInstruction)(machine);
        if (nextInstr) {
            lines[nextInstr.codeLine.relativeLine] = '-> ' + lines[nextInstr.codeLine.relativeLine];
        }
        return lines.join('\n');
    };
    const displayText = tab2 === 'Code' ? formatRawCodeWithArrow(machine.rawCode) : (machine.wto ?? '');
    return (<div className="flexcontainer">
            <div className="griditem">
                <button onClick={() => setTab2(tab2 === 'Code' ? 'WTO' : 'Code')}>{tab2 === 'Code' ? 'Switch to WTO' : 'Switch to Code'}</button>
                <TextView label={tab2} text={displayText}/>                
            </div>
            <div className="griditem">
                <div style={{ height: '20px' }}>
                    <button onClick={() => setTab('json')} style={{ marginRight: 10 }}>JSON View</button>
                    <button onClick={() => setTab('field')} style={{ marginRight: 10 }}>Field View</button>
                    <button onClick={() => setTab('memory')} style={{ marginRight: 10 }}>Memory View</button>
                </div>
                {tab === 'json' ? <TextView label='DSECT' text={JSON.stringify(machine.dsectParsed, null, 2)}/> : null}
                {tab === 'field' ? <FieldView /> : null}
                {tab === 'memory' ? <MemoryView /> : null}
            </div>
        </div>);
}
function FieldView() {
    const { machine } = (0, MachineStore_1.default)();
    let newMem = new Memory_1.default();
    let ref = machine.memory;
    newMem.memory = ref.memory;
    return (<div style={{ width: '100%' }}>
            <table>
                <tbody>
                    <tr>
                        <th>Field</th>
                        <th>Type</th>
                        <th>Value</th>
                    </tr>
                    
                    {machine.dsectParsed.map((dsect) => dsect.slice(1).map((field) => <DsectField base={dsect[0].offset} field={field} mem={newMem}/>)).flat()}
                </tbody>
            </table>
        </div>);
}
function DsectField(props) {
    let value = '';
    let type = props.field.DStype;
    if (type === 'Fullword') {
        value = props.mem.readFullword(props.base + props.field.offset).toString(16);
    }
    else if (type === 'Halfword') {
        value = props.mem.readHalfword(props.base + props.field.offset).toString(16);
    }
    else if (type === 'Character Length') {
        let len = props.field.bytelength;
        let base = props.base + props.field.offset;
        for (let i = 0; i < len; i++) {
            let byte = Number(props.mem.readByte(base + i));
            if (byte === 0)
                break;
            value = value.concat(String.fromCharCode(byte));
        }
    }
    else {
        return null;
    }
    return (<tr>
            <td>{props.field.Name}</td>
            <td>{props.field.DStype}</td>
            <td>{value}</td>
        </tr>);
}
function TextView(props) {
    return <div>
        <h4>
            {props.label}:
        </h4>

        {/* TODO: Add an "On change" function for editing the text area */}
        <textarea disabled={true} value={props.text} style={{ width: '98%', height: '500px' }}/>
    </div>;
}
function RegistersView() {
    let { machine } = (0, MachineStore_1.default)();
    return (<div>
            <h4 style={{ margin: 0, height: '10px' }}> 
                Registers:
            </h4>
            <table className="registers">
                <tbody>
                    <tr>
                        {[0, 1, 2, 3].map((index) => <Register index={index}/>)}
                    </tr>
                    <tr>
                        {[4, 5, 6, 7].map((index) => <Register index={index}/>)}
                    </tr>
                    <tr>
                        {[8, 9, 10, 11].map((index) => <Register index={index}/>)}
                    </tr>
                    <tr>
                        {[12, 13, 14, 15].map((index) => <Register index={index}/>)}
                    </tr>
                </tbody>
            </table>
            
        </div>);
}
function Register(props) {
    const index = props.index;
    const label = `R${index}`;
    const { machine, updateRegister } = (0, MachineStore_1.default)();
    const updateValue = (evt) => {
        let value = evt.target.value;
        while (value[0] === '0') {
            value = value.substring(1);
        }
        if (value.length > 8)
            return;
        updateRegister(index, parseInt(evt.target.value, 16));
    };
    let value = machine.registers[label];
    let dispVal = value.toString(16).toUpperCase();
    while (dispVal.length < 8) {
        dispVal = '0' + dispVal;
    }
    return <td>
        <label htmlFor={label}>{label}</label>
        <input style={{ fontFamily: 'monospace, monospace', width: 80, float: 'right', marginLeft: 5 }} id={label} name={label} value={dispVal} onChange={updateValue}/>
        {(index & 1) ? <br /> : null}
    </td>;
}
function MemoryView() {
    const { machine, setMem } = (0, MachineStore_1.default)();
    let memory = machine.memory.memory;
    let addresses = Object.keys(memory);
    const [page, setPage] = (0, react_1.useState)(addresses[0]);
    let toDisplay = memory[parseInt(page, 10)];
    let rows = [[]];
    for (let i = 0; i < toDisplay.length; i++) {
        let rowIdx = Math.floor(i / 16);
        if (rows.length - 1 < rowIdx) {
            rows.push([]);
        }
        rows[rowIdx].push(toDisplay[i]);
    }
    return (<div style={{ width: '100%' }}>
        <select value={page} onChange={(evt) => setPage(evt.target.value)}>
            {addresses.map((addr) => <option value={addr}>0x{parseInt(addr).toString(16).toUpperCase()}</option>)}
        </select>
        <div>
            <table>
                <tbody>
                    <tr>
                        <th>Address</th>
                        <th colSpan={16}>Content</th>
                    </tr>
                    {rows.map((row, idx) => {
            let addr = parseInt(page, 10) + 16 * idx;
            return <tr>
                            <th>0x{addr.toString(16).toUpperCase()}</th>
                            {row.map((val, col) => {
                    let value = val.toString(16).toUpperCase();
                    if (value.length === 1)
                        value = '0' + value;
                    return <td><input style={{ fontFamily: 'monospace, monospace', width: 20 }} value={value} onChange={(evt) => setMem(Number(page), idx * 16 + col, evt.target.value)}/></td>;
                })}
                        </tr>;
        })}
                </tbody>
            </table>
        </div>
    </div>);
}
//# sourceMappingURL=App.js.map