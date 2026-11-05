import { useEffect, useState } from 'react';
import useMachineStore, { DdRow } from './MachineStore';
import { BORDER, DIM, MONO, TEXT, UI_FONT } from './uiConstants';

// The DD tab: assigns each DD name a program uses to a file on this computer. DD names found in
// the loaded code's DCBs are listed automatically; others can be added by hand. What's here is
// kept per workspace by the extension.

const HEADER_BG = '#252526';
const WARN = '#E5C07B';
const RECFM_OPTIONS = ['', 'F', 'FB', 'V', 'VB', 'U'];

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
        saveDd([...others, next].map(({ ddname, path, recfm, lrecl }) => ({ ddname, path, recfm, lrecl })));
    };
    const remove = (ddname: string) => {
        saveDd(dd.mappings.filter(m => m.ddname !== ddname).map(({ ddname, path, recfm, lrecl }) => ({ ddname, path, recfm, lrecl })));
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
                {dd.baseDir ? <> Relative paths are taken from <span style={{ fontFamily: MONO }}>{dd.baseDir}</span>.</> : ' Open a folder to use relative paths.'}
            </div>

            {rows.length === 0
                ? <div style={{ color: DIM, padding: '12px 0' }}>No DD names yet. Load code that uses a DCB, or add one below.</div>
                : (
                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                        <thead>
                            <tr>
                                {['DD name', 'File', 'RECFM', 'LRECL', 'Status', ''].map(heading => (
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
    onBrowse: (kind: 'open' | 'save') => void,
    onRemove: () => void,
}) {
    const { row } = props;
    const mapping = row.mapping;

    // The path box is edited freely and only saved on Enter or when it loses focus, so each
    // keystroke isn't a round trip to the extension. Reset whenever a saved value arrives.
    const [pathDraft, setPathDraft] = useState(mapping?.path ?? '');
    useEffect(() => setPathDraft(mapping?.path ?? ''), [mapping?.path]);
    const [lreclDraft, setLreclDraft] = useState(mapping?.lrecl ? String(mapping.lrecl) : '');
    useEffect(() => setLreclDraft(mapping?.lrecl ? String(mapping.lrecl) : ''), [mapping?.lrecl]);

    const commitPath = () => { if (pathDraft !== (mapping?.path ?? '')) props.onPath(pathDraft); };
    const commitLrecl = () => {
        const value = parseInt(lreclDraft, 10);
        props.onLrecl(Number.isFinite(value) && value > 0 ? value : undefined);
    };

    let status: { text: string, color: string };
    if (!mapping || !mapping.path) status = { text: 'Not assigned', color: WARN };
    else if (mapping.exists) status = { text: 'File found', color: TEXT };
    else status = { text: 'Not found (created if the program writes it)', color: DIM };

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
                    value={mapping?.recfm ?? ''}
                    onChange={(evt) => props.onRecfm(evt.target.value)}
                    title="Used when the DCB doesn't set RECFM. Blank means FB."
                    style={inputStyle({ fontFamily: MONO })}
                >
                    {RECFM_OPTIONS.map(option => <option key={option} value={option}>{option || '(DCB)'}</option>)}
                </select>
            </td>
            <td style={cellStyle}>
                <input
                    type="text"
                    value={lreclDraft}
                    placeholder="(DCB)"
                    title="Used when the DCB doesn't set LRECL. Blank means 80."
                    onChange={(evt) => setLreclDraft(evt.target.value.replace(/\D/g, ''))}
                    onBlur={commitLrecl}
                    onKeyDown={(evt) => { if (evt.key === 'Enter') evt.currentTarget.blur(); }}
                    style={inputStyle({ width: 56, fontFamily: MONO })}
                />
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
