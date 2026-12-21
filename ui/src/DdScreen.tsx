import { useEffect, useState } from 'react';
import useMachineStore, { DdRow } from './MachineStore';
import { BORDER, DIM, MONO, TEXT, UI_FONT } from './uiConstants';

// The DD tab: assigns each DD name a program uses to a file on this computer. DD names found in
// the loaded code's DCBs are listed automatically; others can be added by hand. What's here is
// kept per workspace by the extension.

const HEADER_BG = '#252526';
const WARN = '#E5C07B';
const RECFM_OPTIONS = ['', 'F', 'FB', 'V', 'VB', 'U'];
const DISP_OPTIONS = ['', 'NEW', 'OLD', 'MOD', 'NONE'];
// const CREATE_MODE_OPTIONS = ['WORKING_DS', 'SAME_DIR'];

const cellStyle = { padding: '4px 8px', border: BORDER, verticalAlign: 'middle' } as const;

interface RowModel {
    ddname: string;
    // DCB labels in the loaded code that use this DD name.
    dcbLabels: string[];
    mapping?: DdRow;
}

export function DdView() {
    const { machine, dd, saveDd, browseDd } = useMachineStore();
    const [newName, setNewName] = useState('');

    // Every DD name the code's DCBs use, plus any that were assigned (or typed in) separately.
    const rows: RowModel[] = [];
    const rowFor = (ddname: string): RowModel => {
        let row = rows.find(r => r.ddname === ddname);
        if (!row) {
            row = { ddname, dcbLabels: [] };
            rows.push(row);
        }
        return row;
    };
    for (const dcb of machine.dcbs ?? []) rowFor(dcb.ddname).dcbLabels.push(dcb.label);
    for (const mapping of dd.mappings) rowFor(mapping.ddname).mapping = mapping;

    // Writes one DD's settings back, adding or replacing its entry in the saved list.
    const update = (ddname: string, patch: Partial<DdRow>) => {
        const current = dd.mappings.find(m => m.ddname === ddname) ?? { ddname, path: '' };
        const next = { ...current, ...patch };
        const others = dd.mappings.filter(m => m.ddname !== ddname);
        saveDd([...others, next].map(({ ddname, path, recfm, lrecl, disp, createMode }) => ({ ddname, path, recfm, lrecl, disp, createMode })));
    };
    const remove = (ddname: string) => {
        if (dd.loaded) {
            alert('Cannot remove DD mapping while code is loaded. Reset the interpreter first.');
            return;
        }
        saveDd(dd.mappings.filter(m => m.ddname !== ddname).map(({ ddname, path, recfm, lrecl, disp, createMode }) => ({ ddname, path, recfm, lrecl, disp, createMode })));
    };

    const addRow = () => {
        const name = newName.trim().toUpperCase().slice(0, 8);
        if (!name || rows.some(r => r.ddname === name)) return;
        update(name, { path: '' });
        setNewName('');
    };

    return (
        <div style={{ fontFamily: UI_FONT, color: TEXT, fontSize: 12 }}>
            <div style={{ color: DIM, fontSize: 11, lineHeight: 1.5, marginBottom: 8 }}>
                Assign each DD name your program opens to a file. Each line of the file is one record.
                {dd.baseDir 
                    ? <><span style={{ color: TEXT }}>Relative paths are taken from</span> <span style={{ fontFamily: MONO, color: '#4EC9B0' }}>{dd.baseDir}</span></>
                    : <><span style={{ color: WARN }}>⚠️ No workspace folder open. Use absolute paths or open a folder first.</span></>}
            </div>

            {rows.length === 0
                ? <div style={{ color: DIM, padding: '12px 0' }}>No DD names yet. Load code that uses a DCB, or add one below.</div>
                : (
                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                        <thead>
                            <tr>
                                {['DD name', 'File', 'RECFM', 'LRECL', 'DISP', 'Status', ''].map(heading => (
                                    <th key={heading} style={{ ...cellStyle, textAlign: 'left', color: 'white', fontSize: 11, fontWeight: 700, background: HEADER_BG, whiteSpace: 'nowrap' }}>{heading}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map(row => (
                                <DdRowView
                                    key={row.ddname}
                                    row={row}
                                    onPath={(path) => update(row.ddname, { path })}
                                    onRecfm={(recfm) => update(row.ddname, { recfm: recfm || undefined })}
                                    onLrecl={(lrecl) => update(row.ddname, { lrecl })}
                                    onDisp={(disp) => update(row.ddname, { disp: disp || undefined })}
                                    onCreateMode={(mode) => update(row.ddname, { createMode: mode || undefined })}
                                    onBrowse={(kind) => browseDd(row.ddname, kind)}
                                    onRemove={() => remove(row.ddname)}
                                />
                            ))}
                        </tbody>
                    </table>
                )}

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 10 }}>
                <input
                    type="text"
                    value={newName}
                    maxLength={8}
                    placeholder="DDNAME"
                    onChange={(evt) => setNewName(evt.target.value.toUpperCase())}
                    onKeyDown={(evt) => { if (evt.key === 'Enter') addRow(); }}
                    style={inputStyle({ width: 100, fontFamily: MONO })}
                />
                <SmallButton label="Add DD name" onClick={addRow} disabled={!newName.trim()}/>
            </div>
        </div>
    );
}

function DdRowView(props: {
    row: RowModel,
    onPath: (path: string) => void,
    onRecfm: (recfm: string) => void,
    onLrecl: (lrecl: number | undefined) => void,
    onDisp: (disp: string) => void,
    onBrowse: (kind: 'open' | 'save') => void,
    onRemove: () => void,
}) {
    const { row } = props;
    const mapping = row.mapping;

    // The path box is edited freely and only saved on Enter or when it loses focus, so each
    // keystroke isn't a round trip to the extension. Reset whenever a saved value arrives.
    const [pathDraft, setPathDraft] = useState(mapping?.path ?? '');
    useEffect(() => setPathDraft(mapping?.path ?? ''), [mapping?.path]);
    // LRECL is updated in real-time like memory/registers - every keystroke sends to backend
    const [lreclDraft, setLreclDraft] = useState(mapping?.lrecl ? String(mapping.lrecl) : '');
    useEffect(() => setLreclDraft(mapping?.lrecl ? String(mapping.lrecl) : ''), [mapping?.lrecl]);
    const [dispDraft, setDispDraft] = useState(mapping?.disp || 'NONE');
    useEffect(() => setDispDraft(mapping?.disp || 'NONE'), [mapping?.disp]);

    const commitPath = () => {
        // Security: prevent path traversal attacks
        const normalized = pathDraft.replace(/\\/g, '/');
        if (normalized.startsWith('..') || normalized.includes('../') || normalized.includes('..\\')) {
            alert('Invalid path: directory traversal not allowed');
            return;
        }
        if (pathDraft.startsWith('/') || pathDraft.startsWith('C:') || pathDraft.startsWith('D:')) {
            alert('Invalid path: absolute paths not allowed. Use relative paths only.');
            return;
        }
        if (pathDraft.trim() === '' && mapping?.path !== '') {
            props.onPath('');
        }
        props.onPath(pathDraft);
    };
    // LRECL updates in real-time - validate on blur
    const commitLrecl = () => {
        const value = parseInt(lreclDraft, 10);
        props.onLrecl(Number.isFinite(value) && value > 0 ? value : undefined);
    };
    const commitDisp = () => {
        const value = dispDraft.toUpperCase();
        if (['NEW', 'OLD', 'MOD', 'NONE', ''].includes(value)) {
            props.onDisp(value || undefined);
        }
    };

    let status: { text: string, color: string };
    if (!mapping || !mapping.path) status = { text: 'Not assigned', color: WARN };
    else if (mapping.exists) {
        // Show metadata: file size, record count if opened
        const sizeInfo = mapping.fileSize ? ` (${mapping.fileSize} bytes)` : '';
        const recInfo = mapping.recordCount ? ` (${mapping.recordCount} records)` : '';
        status = { text: `File found${sizeInfo}${recInfo}`, color: TEXT };
    } else {
        status = { text: 'Not found', color: DIM };
    }

    return (
        <tr>
            <td style={{ ...cellStyle, fontFamily: MONO, whiteSpace: 'nowrap' }} title={row.dcbLabels.length ? `Used by DCB ${row.dcbLabels.join(', ')}` : 'Not used by any DCB in the loaded code'}>
                {row.ddname}
                {row.dcbLabels.length === 0 && <span style={{ color: DIM }}> *</span>}
            </td>
            <td style={{ ...cellStyle, width: '100%' }}>
                <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <input
                        type="text"
                        value={pathDraft}
                        placeholder="Path to a file"
                        onChange={(evt) => setPathDraft(evt.target.value)}
                        onBlur={commitPath}
                        onKeyDown={(evt) => { if (evt.key === 'Enter') evt.currentTarget.blur(); }}
                        style={inputStyle({ flex: '1 1 auto', minWidth: 80, fontFamily: MONO })}
                    />
                    <SmallButton label="Browse" onClick={() => props.onBrowse('open')} title="Pick an existing file"/>
                    <SmallButton label="New" onClick={() => props.onBrowse('save')} title="Choose a file to create"/>
                </div>
            </td>
            <td style={cellStyle}>
                <select
                    value={mapping?.recfm ?? 'FB'}
                    onChange={(evt) => props.onRecfm(evt.target.value)}
                    title="RECFM: F=Fixed, V=Variable, U=Undefined (blocked or unblocked)"
                    style={inputStyle({ fontFamily: MONO })}
                >
                    <option value="" disabled>Unset</option>
                    {RECFM_OPTIONS.filter(o => o).map(option => <option key={option} value={option}>{option}</option>)}
                </select>
            </td>
            <td style={cellStyle}>
                <input
                    type="text"
                    value={lreclDraft}
                    placeholder="80"
                    title="Used when the DCB doesn't set LRECL. Blank means 80."
                    onChange={(evt) => {
                        const val = evt.target.value.replace(/\D/g, '');
                        setLreclDraft(val);
                        // Send update immediately like memory/registers
                        const parsed = val === '' ? undefined : (parseInt(val, 10) || undefined);
                        if (parsed !== mapping?.lrecl) {
                            props.onLrecl(Number.isFinite(parsed) && parsed > 0 ? parsed : undefined);
                        }
                    }}
                    onBlur={commitLrecl}
                    onKeyDown={(evt) => { if (evt.key === 'Enter') evt.currentTarget.blur(); }}
                    style={inputStyle({ width: 70, fontFamily: MONO })}
                    autoFocus
                />
            </td>
            <td style={cellStyle}>
                <select
                    value={mapping?.disp ?? 'NONE'}
                    onChange={(evt) => props.onDisp(evt.target.value)}
                    title="DISP disposition: NEW=create, OLD=require existing, MOD=modify, NONE=any"
                    style={inputStyle({ fontFamily: MONO })}
                >
                    <option value="" disabled>Unset</option>
                    {DISP_OPTIONS.filter(o => o).map(option => <option key={option} value={option}>{option}</option>)}
                </select>
            </td>
            <td style={{ ...cellStyle, color: status.color, fontSize: 11 }} title={mapping?.resolved || ''}>{status.text}</td>
            <td style={cellStyle}>
                {mapping && <SmallButton label="Clear" onClick={props.onRemove} title="Remove this assignment"/>}
            </td>
        </tr>
    );
}

function inputStyle(extra: React.CSSProperties): React.CSSProperties {
    return {
        boxSizing: 'border-box',
        background: '#252526',
        color: TEXT,
        border: BORDER,
        borderRadius: 4,
        padding: '3px 6px',
        fontSize: 12,
        margin: 0,
        height: 'auto',
        ...extra,
    };
}

function SmallButton(props: { label: string, onClick: () => void, disabled?: boolean, title?: string }) {
    return (
        <button
            onClick={props.onClick}
            disabled={props.disabled}
            title={props.title}
            style={{
                background: 'transparent',
                color: props.disabled ? DIM : TEXT,
                border: BORDER,
                borderRadius: 4,
                padding: '3px 8px',
                fontFamily: UI_FONT,
                fontSize: 11,
                cursor: props.disabled ? 'default' : 'pointer',
                whiteSpace: 'nowrap',
            }}
        >
            {props.label}
        </button>
    );
}
