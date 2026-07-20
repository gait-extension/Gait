import { ChangeEvent, ReactNode, useEffect, useState } from 'react';
import useMachineStore from './MachineStore';
import { RegisterName } from '../../src/IMachineState';
import { DSinterface } from '../../src/ParserInterfaces';
import Memory from '../../src/Memory';

const PANEL_BG = '#1E1E1E';
const TABLE_HEADER_BG = '#252526';
const BORDER = '1px solid #333333';
const ACCENT = '#A074C4';
const ACCENT_TEXT = '#B180D7';
const DIM = '#606060';
const TEXT = '#CCCCCC';
const MONO = "'Roboto Mono', Consolas, monospace";
const UI_FONT = "'Inter', sans-serif";

export default function RunScreen() {
    return (
        <div style={{
            width: '100%',
            height: '100%',
            background: PANEL_BG,
            boxSizing: 'border-box',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
        }}>
            <Toolbar/>
            <div style={{
                flex: '1 1 auto',
                minHeight: 0,
                display: 'grid',
                gridTemplateColumns: '1fr 1.55fr',
                gridTemplateRows: '1fr 1fr',
                gap: 6,
                padding: 6,
                boxSizing: 'border-box',
            }}>
                <CodePanel/>
                <RegistersPanel/>
                <FieldsPanel/>
                <MemoryPanel/>
            </div>
        </div>
    );
}

function Toolbar() {
    const { running, runInterpreter, stopInterpreter, runInterpreterSBS, clearFunc, machine } = useMachineStore();
    const toggleRun = () => running ? stopInterpreter() : runInterpreter();

    return (
        <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '6px 8px',
            background: PANEL_BG,
            borderBottom: BORDER,
            flexShrink: 0,
        }}>
            <div style={{ display: 'flex', gap: 6 }}>
                <ToolbarButton label={running ? 'Stop' : 'Run'} onClick={toggleRun}/>
                <ToolbarButton label="Step" onClick={runInterpreterSBS} disabled={running}/>
                <ToolbarButton label="Clear" onClick={clearFunc} color="#CC3E44"/>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ color: 'white', fontSize: 10, fontFamily: UI_FONT, textTransform: 'uppercase' }}>PSW:</span>
                <span style={{ background: '#333333', borderRadius: 2, color: ACCENT_TEXT, fontSize: 10, fontFamily: UI_FONT, padding: '2px 6px' }}>
                    {machine?.psw ?? 0}
                </span>
            </div>
        </div>
    );
}

function ToolbarButton(props: { label: string, onClick: () => void, disabled?: boolean, color?: string }) {
    return (
        <button
            onClick={props.onClick}
            disabled={props.disabled}
            style={{
                background: PANEL_BG,
                color: props.color ?? 'white',
                border: BORDER,
                borderRadius: 2,
                padding: '4px 10px',
                fontSize: 12,
                fontFamily: UI_FONT,
                cursor: props.disabled ? 'default' : 'pointer',
                opacity: props.disabled ? 0.5 : 1,
            }}
        >{props.label}</button>
    );
}

function CodePanel() {
    const { machine } = useMachineStore();
    const [tab, setTab] = useState<'CODE' | 'WTO'>('CODE');

    // Tracks how much of `machine.wto` has actually been seen. While the WTO tab is open this
    // stays synced to the live length (so nothing there ever counts as "new"); once the user
    // switches away, it freezes, so any WTO output appended afterwards lights up the dot.
    const [seenWtoLength, setSeenWtoLength] = useState(machine.wto.length);
    useEffect(() => {
        if (tab === 'WTO') setSeenWtoLength(machine.wto.length);
    }, [tab, machine.wto.length]);
    const hasNewWto = machine.wto.length > seenWtoLength;

    const lines = machine.rawCode ? machine.rawCode.split('\n') : [];

    let currentLineIdx = -1;
    let idx = machine.psw;
    while (idx < machine.parsedCode.length && machine.parsedCode[idx].spec.format.formatName === 'Dummy') {
        idx++;
    }
    if (idx < machine.parsedCode.length) {
        currentLineIdx = machine.parsedCode[idx].codeLine.lineNum;
    }

    let nextInstr = machine.parsedCode[machine.psw];
    if (nextInstr?.codeLine.operation === 'DS') {
        nextInstr = machine.parsedCode[machine.psw + 1];
    }

    return (
        <PanelFrame>
            <PanelHeader>
                <TabButton label="Code" active={tab === 'CODE'} onClick={() => setTab('CODE')}/>
                <TabButton label="WTO" active={tab === 'WTO'} onClick={() => setTab('WTO')} dot={hasNewWto}/>
            </PanelHeader>
            <PanelBody>
                {tab === 'CODE'
                    ? (lines.length
                        ? lines.map((line, i) => (
                            <CodeLineRow key={i} lineNum={machine.hiStart + i + 1} text={line} highlighted={i === currentLineIdx}/>
                        ))
                        : <EmptyState text="No code loaded"/>)
                    : <pre style={{ margin: 0, color: 'white', fontFamily: MONO, fontSize: 12, whiteSpace: 'pre-wrap' }}>{machine.wto || ''}</pre>
                }
            </PanelBody>
            <PanelFooter>
                <span style={{ color: 'white', fontSize: 10, fontFamily: UI_FONT, textTransform: 'uppercase' }}>Next Instruction:</span>
                <span style={{ background: '#333333', borderRadius: 2, color: ACCENT_TEXT, fontSize: 10, fontFamily: UI_FONT, padding: '2px 6px' }}>
                    {nextInstr?.codeLine.rawCode?.trim() || 'None'}
                </span>
            </PanelFooter>
        </PanelFrame>
    );
}

function CodeLineRow(props: { lineNum: number, text: string, highlighted: boolean }) {
    return (
        <div style={{ display: 'flex', gap: 11, padding: '0 8px', background: props.highlighted ? ACCENT : 'transparent' }}>
            <div style={{ color: props.highlighted ? 'white' : DIM, fontFamily: MONO, fontSize: 12, lineHeight: '22px', textAlign: 'right', minWidth: 28 }}>
                {props.lineNum}
            </div>
            <div style={{ color: 'white', fontFamily: MONO, fontSize: 12, lineHeight: '22px', whiteSpace: 'pre' }}>{props.text}</div>
        </div>
    );
}

function RegistersPanel() {
    return (
        <PanelFrame>
            <PanelHeader>
                <PanelLabel text="Registers"/>
            </PanelHeader>
            <PanelBody>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                    {Array.from({ length: 16 }, (_, i) => <RegisterCell key={i} index={i}/>)}
                </div>
            </PanelBody>
        </PanelFrame>
    );
}

function RegisterCell(props: { index: number }) {
    const label = `R${props.index}` as RegisterName;
    const { machine, updateRegister } = useMachineStore();

    const storedValue = machine.registers[label].toString(16).toUpperCase().padStart(8, '0');
    const [text, setText] = useState(storedValue);
    const [focused, setFocused] = useState(false);

    // While the field is focused, keep whatever the user is typing verbatim instead of
    // re-padding to 8 digits on every render - that re-formatting is what previously reset
    // the cursor to the end and made it impossible to edit anywhere but the last digit.
    // Once the user leaves the field (or the register changes from a Run/Step elsewhere),
    // resync to the canonical zero-padded value.
    useEffect(() => {
        if (!focused) setText(storedValue);
    }, [storedValue, focused]);

    const onChange = (evt: ChangeEvent<HTMLInputElement>) => {
        const raw = evt.target.value.toUpperCase();
        if (raw.length > 8 || !/^[0-9A-F]*$/.test(raw)) return;
        setText(raw);
        if (raw.length > 0) {
            updateRegister(props.index, parseInt(raw, 16));
        }
    };

    return (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: PANEL_BG, border: BORDER, padding: '6px 10px' }}>
            <label htmlFor={label} style={{ color: TEXT, fontFamily: MONO, fontSize: 12 }}>{label}</label>
            <input
                id={label}
                name={label}
                value={text}
                onChange={onChange}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                style={{ background: 'transparent', border: 'none', color: 'white', fontFamily: MONO, fontSize: 12, textAlign: 'right', width: 80 }}
            />
        </div>
    );
}

function FieldsPanel() {
    const { machine } = useMachineStore();
    const [tab, setTab] = useState<'JSON' | 'FIELDS'>('JSON');

    return (
        <PanelFrame>
            <PanelHeader>
                <TabButton label="JSON" active={tab === 'JSON'} onClick={() => setTab('JSON')}/>
                <TabButton label="Fields" active={tab === 'FIELDS'} onClick={() => setTab('FIELDS')}/>
            </PanelHeader>
            <PanelBody>
                {tab === 'JSON'
                    ? <pre style={{ margin: 0, color: 'white', fontFamily: MONO, fontSize: 12, whiteSpace: 'pre-wrap' }}>{JSON.stringify(machine.dsectParsed, null, 2)}</pre>
                    : <FieldsTable/>
                }
            </PanelBody>
        </PanelFrame>
    );
}

function FieldsTable() {
    const { machine } = useMachineStore();
    let mem = new Memory();
    mem.memory = machine.memory.memory;

    const rows = machine.dsectParsed.flatMap(dsect => dsect.slice(1).map(field => ({ base: dsect[0].offset, field })));

    return (
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
                <tr>
                    <TableHeaderCell text="Field"/>
                    <TableHeaderCell text="Type"/>
                    <TableHeaderCell text="Value"/>
                </tr>
                {rows.map((row, i) => <FieldsRow key={i} base={row.base} field={row.field} mem={mem}/>)}
            </tbody>
        </table>
    );
}

function FieldsRow(props: { base: number, field: DSinterface, mem: Memory }) {
    let value = '';
    const type = props.field.DStype;

    if (type === 'Fullword') {
        value = props.mem.readFullword(props.base + props.field.offset).toString(16);
    } else if (type === 'Halfword') {
        value = props.mem.readHalfword(props.base + props.field.offset).toString(16);
    } else if (type === 'Character Length') {
        const len = props.field.bytelength;
        const base = props.base + props.field.offset;
        for (let i = 0; i < len; i++) {
            const byte = Number(props.mem.readByte(base + i));
            if (byte === 0) break;
            value += String.fromCharCode(byte);
        }
    } else {
        return null;
    }

    return (
        <tr>
            <td style={{ color: TEXT, fontFamily: MONO, fontSize: 12, padding: '4px 8px', border: BORDER }}>{props.field.Name}</td>
            <td style={{ color: TEXT, fontFamily: MONO, fontSize: 12, padding: '4px 8px', border: BORDER }}>{props.field.DStype}</td>
            <td style={{ color: 'white', fontFamily: MONO, fontSize: 12, padding: '4px 8px', border: BORDER }}>{value}</td>
        </tr>
    );
}

function MemoryPanel() {
    const { machine, setMem } = useMachineStore();
    const memory = machine.memory.memory;
    const addresses = Object.keys(memory);
    const [page, setPage] = useState<string>('');
    const activePage = addresses.includes(page) ? page : addresses[0];
    const toDisplay = activePage ? memory[parseInt(activePage, 10)] : [];

    const rows: number[][] = [];
    for (let i = 0; i < toDisplay.length; i++) {
        const rowIdx = Math.floor(i / 16);
        if (!rows[rowIdx]) rows[rowIdx] = [];
        rows[rowIdx].push(toDisplay[i]);
    }

    return (
        <PanelFrame>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 8px', background: PANEL_BG, borderBottom: BORDER, flexShrink: 0 }}>
                <PanelLabel text="Memory"/>
                {addresses.length > 0 && (
                    <select
                        value={activePage}
                        onChange={(evt) => setPage(evt.target.value)}
                        style={{ background: PANEL_BG, color: 'white', border: BORDER, fontSize: 11, fontFamily: MONO }}
                    >
                        {addresses.map(addr => <option key={addr} value={addr}>0x{parseInt(addr).toString(16).toUpperCase()}</option>)}
                    </select>
                )}
            </div>
            <PanelBody>
                {rows.length === 0
                    ? <EmptyState text="No memory allocated"/>
                    : (
                        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                            <tbody>
                                <tr>
                                    <TableHeaderCell text="Address"/>
                                    <th colSpan={16} style={{ textAlign: 'left', color: 'white', fontFamily: UI_FONT, fontSize: 12, fontWeight: 700, padding: '4px 8px', background: TABLE_HEADER_BG, border: BORDER }}>Content</th>
                                </tr>
                                {rows.map((row, i) => {
                                    const addr = parseInt(activePage, 10) + 16 * i;
                                    return (
                                        <tr key={i}>
                                            <th style={{ textAlign: 'left', color: 'white', fontFamily: MONO, fontSize: 12, fontWeight: 400, padding: '4px 8px', border: BORDER }}>
                                                0x{addr.toString(16).toUpperCase()}
                                            </th>
                                            {row.map((val, col) => {
                                                let value = val.toString(16).toUpperCase();
                                                if (value.length === 1) value = '0' + value;
                                                return (
                                                    <td key={col} style={{ padding: 4, border: BORDER }}>
                                                        <input
                                                            value={value}
                                                            onChange={(evt) => setMem(Number(activePage), i * 16 + col, evt.target.value)}
                                                            style={{ width: 24, background: 'transparent', border: 'none', color: 'white', fontFamily: MONO, fontSize: 12, textAlign: 'center' }}
                                                        />
                                                    </td>
                                                );
                                            })}
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    )
                }
            </PanelBody>
        </PanelFrame>
    );
}

function PanelFrame(props: { children: ReactNode }) {
    return (
        <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0, border: BORDER, overflow: 'hidden', background: PANEL_BG }}>
            {props.children}
        </div>
    );
}

function PanelHeader(props: { children: ReactNode }) {
    return (
        <div style={{ display: 'flex', gap: 16, padding: '6px 8px', background: PANEL_BG, borderBottom: BORDER, flexShrink: 0 }}>
            {props.children}
        </div>
    );
}

function PanelBody(props: { children: ReactNode }) {
    return <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', padding: 8 }}>{props.children}</div>;
}

function PanelFooter(props: { children: ReactNode }) {
    return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '4px 8px', background: PANEL_BG, borderTop: BORDER, flexShrink: 0 }}>
            {props.children}
        </div>
    );
}

function PanelLabel(props: { text: string }) {
    return <div style={{ color: 'white', fontSize: 12, fontFamily: UI_FONT, textTransform: 'uppercase' }}>{props.text}</div>;
}

function TabButton(props: { label: string, active: boolean, onClick: () => void, dot?: boolean }) {
    return (
        <div
            onClick={props.onClick}
            style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer', color: props.active ? 'white' : DIM, fontSize: 12, fontFamily: UI_FONT, textTransform: 'uppercase' }}
        >
            {props.label}
            {props.dot && <span style={{ width: 6, height: 6, borderRadius: '50%', background: ACCENT }}/>}
        </div>
    );
}

function TableHeaderCell(props: { text: string }) {
    return <th style={{ textAlign: 'left', color: 'white', fontFamily: UI_FONT, fontSize: 12, fontWeight: 700, padding: '4px 8px', background: TABLE_HEADER_BG, border: BORDER }}>{props.text}</th>;
}

function EmptyState(props: { text: string }) {
    return <div style={{ color: DIM, fontFamily: UI_FONT, fontSize: 12 }}>{props.text}</div>;
}
