import { ChangeEvent, useState } from 'react';
import './App.css';
import { once } from './utils';
import useMachineStore from './MachineStore';
import ExecuteControls from './ExecuteControls';
import IMachineState, { deserializeMachine, RegisterName, RegisterNames } from '../../src/IMachineState';
import { DSinterface } from '../../src/ParserInterfaces';
import Memory, { IMemoryBank } from '../../src/Memory';
// import companyLogo from './FORGE-Icon.svg';

export function App() {
    const { loaded, updateFromExtension, stopFromExtension, newWto } = useMachineStore();

    once(() => {
        window.addEventListener('message', event => {
            const message = event.data; // The json data that the extension sent

            switch (message.type) {
                case 'vm-run-update':
                    {
                        updateFromExtension(deserializeMachine(message.machineState));
                        break;
                    }
                case 'vm-new-wto':
                    {
                        newWto(message.wto);
                        break;
                    }
                case 'vm-termination':
                    {
                        stopFromExtension(deserializeMachine(message.machineState));
                        break;
                    }
            }
        });
    });

    if (!loaded) {
        return <WelcomeScreen/>
    } else {
        return <RunScreen/>
    }
}

function WelcomeScreen() {
    
    return (
            <div 
      style={{
        width: '100%', 
        minHeight: '100vh', 
        background: 'black', 
        overflow: 'hidden', 
        outline: '1px #333333 solid', 
        outlineOffset: '-0.50px',
        boxSizing: 'border-box'
      }}>
      <div 
        style={{
          maxWidth: '1072px', 
          margin: '0 auto',
          padding: '48px 24px',
          display: 'flex',
          flexDirection: 'column',
          gap: '32px'
        }}>
        <div style={{ height: '52px', position: 'relative', width: '217px' }}>
          <div style={{ width: 217, height: 52, position: 'absolute', overflow: 'hidden' }}>
            <div style={{ width: '27.97px', height: '41.53px', left: 0, top: '10.47px', position: 'absolute', background: '#555D8B' }} />
            <div style={{ width: '32.20px', height: '41.53px', left: '81.82px', top: '10.47px', position: 'absolute', background: '#555D8B' }} />
            <div style={{ width: '40.63px', height: '42.87px', left: '117.79px', top: '9.13px', position: 'absolute', background: '#555D8B' }} />
            <div style={{ width: '27.86px', height: '41.53px', left: '164.50px', top: '10.47px', position: 'absolute', background: '#555D8B' }} />
            <div style={{ width: '43.84px', height: '42.87px', left: '31.18px', top: '9.14px', position: 'absolute', background: '#555D8B' }} />
            <div style={{ width: '21.32px', height: '19.11px', left: '40.85px', top: '22.44px', position: 'absolute', background: 'linear-gradient(90deg, #2400FF 0%, #A80FFA 100%)' }} />
            <div style={{ width: '18.34px', height: '20.94px', left: '198.66px', top: 0, position: 'absolute', background: 'linear-gradient(90deg, #2400FF 0%, #A80FFA 100%)' }} />
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
          
          <div style={{ color: 'white', fontSize: '20px', fontFamily: 'Inter, sans-serif', fontWeight: '400', lineHeight: '1.4' }}>
            Welcome to <span style={{ fontWeight: '700' }}>Forge</span>, the High-level Assembler Interpreter for VS Code!
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div style={{ color: 'white', fontSize: '13px', fontFamily: 'Inter, sans-serif', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Start
            </div>
            <div style={{ color: '#CCCCCC', fontSize: '13px', fontFamily: 'Inter, sans-serif', fontWeight: '500', lineHeight: '1.5' }}>
              Highlight a section of code, right-click the selection, and choose <span style={{ color: 'white', fontWeight: '700' }}>“Load Assembly Code”</span> from the context menu.
            </div>
          </div>

        </div>

        <div 
          style={{
            marginTop: 'auto',
            paddingTop: '32px',
            borderTop: '1px solid #222222',
            display: 'flex',
            alignItems: 'center',
            gap: '16px'
          }}
        >
          <img 
            style={{ width: '60px', height: '40px', opacity: 0.7 }} 
            src="https://cdn.nwe.io/files/x/9a/36/18c0753905389955eeef81d868eb.png" 
            alt="21CS Logo" 
          />
          <div style={{ color: '#666666', fontSize: '11px', fontFamily: 'Inter, sans-serif', fontWeight: '400', lineHeight: '1.4' }}>
            Pre-Release Version: 1.1.0<br />
            21CS Proprietary Software
          </div>
        </div>

      </div>
    </div>
    );
}

function RunScreen() {
    let {machine} = useMachineStore();
    let LogoURI = machine?.LogoUri;

    return (
        <div style={{marginTop: 30, top: 0, left: 0, position: 'absolute', width: '98vw'}}>
            
            <div style={{position:'absolute', height: '100px', width:'98%', pointerEvents: 'none'}}>

                <div className='logos' style={{float: 'right', margin:0}}>
                    <p style={{display:'flex', justifyContent:'right', margin:0}}> Pre-Release Version: 1.1.1</p>
                    <p style={{display:'flex', justifyContent:'right', margin:0}}> 21CS Proprietary Software</p>
                    <img style={{height: '100px', float: 'right', marginTop:10}} src='https://cdn.nwe.io/files/x/9a/36/18c0753905389955eeef81d868eb.png' alt="21cs Logo" />
                </div>

                {/* <div className='forgelogos' style={{height:'100px', float: 'right', clear:'none', margin:0, paddingRight:60}}>
                    <img style={{height: '80px', float: 'right', marginTop:60}} src={LogoURI} alt="Forge Logo" />
                </div> */}

            </div>
            <CodeSection/>
            <MemorySection/>
        </div>
    );
}

function CodeSection() {
    let {machine} = useMachineStore();
    let nextInstr = machine?.parsedCode[machine.psw];
    if (nextInstr?.codeLine.operation === "DS") {
        nextInstr = machine?.parsedCode[machine.psw+1];
    }

    return (
        <div className="flexcontainer">
            <div className='emptybg'>
            </div>

            <div className="griditem">
                <ExecuteControls/>
                <div>Next Instruction: <code>{nextInstr?.codeLine.rawCode || 'None'}</code></div>
                <div>PSW: <code>{machine?.psw}</code></div>
            </div>
            
            <div className="griditem">
                <RegistersView/>
            </div>
            
        </div>
    )
}

function MemorySection() {
    const [tab, setTab] = useState<string>('json');
    const [tab2, setTab2] = useState<string>('Code');
    const { machine } = useMachineStore();

    const formatRawCodeWithArrow = (raw: string, psw: number) => {
        if (!raw) return '';
        const lines = raw.split('\n');
        if (psw < machine.parsedCode.length) {
            let temp_psw = psw;
            
            while(machine.parsedCode[temp_psw].spec.format.formatName === 'Dummy') {
                if (++temp_psw >= machine.parsedCode.length) return '';
            }
            
            // if(temp_psw !== 0)
            //     lines[machine.parsedCode[temp_psw-1].codeLine.lineNum] = '-> ' +  lines[machine.parsedCode[temp_psw-1].codeLine.lineNum]
            // else

            //Add arrow to next instruction in code section
            lines[machine.parsedCode[temp_psw].codeLine.lineNum] = '-> ' +  lines[machine.parsedCode[temp_psw].codeLine.lineNum]
            
            
            
        return lines.join('\n');
    };
    }

    const displayText = tab2 === 'Code' ? formatRawCodeWithArrow(machine.rawCode, machine.psw) : (machine.wto ?? '');

    return (
        <div className="gridcontainer">
            <div className="griditem">
                <button onClick={() => setTab2(tab2 === 'Code' ? 'WTO' : 'Code')}>{tab2 === 'Code' ? 'Switch to WTO' : 'Switch to Code'}</button>
                <TextView label={tab2} text={displayText!}/>                
            </div>
            <div className="griditem">
                <div style={{height:'20px'}}>
                    <button onClick={() => setTab('json')} style={{marginRight: 10}}>JSON View</button>
                    <button onClick={() => setTab('field')} style={{marginRight: 10}}>Field View</button>
                    <button onClick={() => setTab('memory')} style={{marginRight: 10}}>Memory View</button>
                </div>
                {tab === 'json' ? <TextView label='DSECT' text={JSON.stringify(machine.dsectParsed, null, 2)}/> : null}
                {tab === 'field' ? <FieldView/> : null}
                {tab === 'memory' ? <MemoryView/> : null}
            </div>
        </div>
    )
}

function FieldView() {
    const {machine} = useMachineStore();
    let newMem = new Memory();
    let ref = machine.memory;
    newMem.memory = ref.memory;

    return (
        <div style={{width: '100%'}}>
            <table>
                <tbody>
                    <tr>
                        <th>Field</th>
                        <th>Type</th>
                        <th>Value</th>
                    </tr>
                    
                    {machine.dsectParsed.map(
                        (dsect) => 
                            dsect.slice(1).map( 
                                (field) => <DsectField base={dsect[0].offset} field={field} mem={newMem}/>
                            )
                        ).flat()
                    }
                </tbody>
            </table>
        </div>
    )
}

function DsectField(props: {base: number, field: DSinterface, mem: Memory}) {
    let value: string = '';
    let type = props.field.DStype;

    if (type === 'Fullword') {
        value = props.mem.readFullword(props.base + props.field.offset).toString(16);
    } else if (type === 'Halfword') {
        value = props.mem.readHalfword(props.base + props.field.offset).toString(16);
    } else if (type === 'Character Length') {
        let len = props.field.bytelength;
        let base = props.base + props.field.offset;
        for (let i=0; i<len; i++) {
            let byte = Number(props.mem.readByte(base + i));
            if (byte === 0) break;
            value = value.concat(String.fromCharCode(byte));
        }
    } else {
        return null;
    }

    return (
        <tr>
            <td>{props.field.Name}</td>
            <td>{props.field.DStype}</td>
            <td>{value}</td>
        </tr>
    )
}

function TextView(props: {label: string, text: string}) {
    return <div>
        <h4>
            {props.label}:
        </h4>

        {/* TODO: Add an "On change" function for editing the text area */ }
        <textarea disabled={true} value={props.text} style={{width: '98%', height: '500px'}}/>
    </div>;
}

function RegistersView() {
    let {machine} = useMachineStore();

    return (
        <div>
            <h4 style={{margin: 0, height: '10px'}}> 
                Registers:
            </h4>
            <table className="registers">
                <tbody>
                    <tr>
                        {[0,1,2,3].map((index) => <Register index={index}/>)}
                    </tr>
                    <tr>
                        {[4,5,6,7].map((index) => <Register index={index}/>)}
                    </tr>
                    <tr>
                        {[8,9,10,11].map((index) => <Register index={index}/>)}
                    </tr>
                    <tr>
                        {[12,13,14,15].map((index) => <Register index={index}/>)}
                    </tr>
                </tbody>
            </table>
            
        </div>
    )
}

function Register(props: {index: number}) {
    const index = props.index;
    const label: RegisterName = `R${index}` as RegisterName;
    const { machine, updateRegister } = useMachineStore();
    const updateValue = (evt: ChangeEvent<HTMLInputElement>) => {
        let value = evt.target.value;

        while (value[0] === '0') {
            value = value.substring(1);
        }

        if (value.length > 8) return;
        updateRegister(index, parseInt(evt.target.value, 16));
    }

    let value = machine.registers[label];
    let dispVal = value.toString(16).toUpperCase();
    while (dispVal.length < 8) {
        dispVal = '0' + dispVal;
    }

    return <td>
        <label htmlFor={label}>{label}</label>
        <input style={{fontFamily: 'monospace, monospace', width: 80, float: 'right', marginLeft: 5}} id={label} name={label} value={dispVal} onChange={updateValue}/>
        {(index & 1) ? <br/> : null}
    </td>
}

function MemoryView() {
    const { machine, setMem } = useMachineStore();
    let memory = machine.memory.memory;
    let addresses = Object.keys(memory);
    const [page, setPage] = useState<string>(addresses[0]);
    let toDisplay = memory[parseInt(page, 10)];
    let rows: number[][] = [[]];
    for (let i=0; i<toDisplay.length; i++) {
        let rowIdx = Math.floor(i / 16);
        if (rows.length-1 < rowIdx) {
            rows.push([])
        }

        rows[rowIdx].push(toDisplay[i]);
    }

    return (
    <div style={{width: '100%'}}>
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
                                let value = val.toString(16).toUpperCase()
                                if (value.length == 1) value = '0' + value;
                                return <td><input style={{fontFamily: 'monospace, monospace', width: 20}} value={value} onChange={(evt) => setMem(Number(page), idx*16+col, evt.target.value)}/></td>
                            })}
                        </tr>
                    })}
                </tbody>
            </table>
        </div>
    </div>);
}
