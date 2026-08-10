import { ChangeEvent, Fragment, PointerEvent as ReactPointerEvent, ReactNode, RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import useMachineStore from './MachineStore';
import useBreakpointStore from './BreakpointStore';
import useThemeStore, { getContrastColor, darkenHex } from './ThemeStore';
import IMachineState, { RegisterName } from '../../src/IMachineState';
import { DSinterface } from '../../src/ParserInterfaces';
import Memory from '../../src/Memory';
import { asciiToEbcdic, ebcdicToAscii } from '../../src/Ebcdic';
import { packDecimal, unpackDecimal } from '../../src/Packed';
import FeedbackButton from './FeedbackForm';
import { PANEL_BG, BORDER, DIM, TEXT, MONO, UI_FONT } from './uiConstants';

const TABLE_HEADER_BG = '#252526';

// Code panel syntax highlighting colors, one per token category (see tokenizeCodeLine below).
const SYNTAX_DEFAULT_COLOR = 'white';
const SYNTAX_LABEL_COLOR = 'white';
const SYNTAX_INSTRUCTION_COLOR = '#569CD6';
const SYNTAX_LITERAL_COLOR = '#4FC1FF';
const SYNTAX_OPERAND_COLOR = '#B5CEA8';
const SYNTAX_STRING_COLOR = '#CE9178';
const SYNTAX_COMMENT_COLOR = '#6A9955';

// Classic HLASM coding-form columns, drawn as vertical rules in the Code panel: 10-14 is the
// operation field, 72 is the continuation column, 80 is the punch-card width limit. 1-indexed;
// converted to 0-indexed character offsets wherever actually used.
const CODE_DIVIDER_COLUMNS = [10, 14, 72, 80];
// Only these are padded for (see padTokensForDividers) - close enough to line start that padding
// is unnoticeable. 72/80 aren't padded for, so they never force a scrollbar on a file where
// nothing actually reaches that wide - they just show up wherever real content already does.
const CODE_GUARANTEED_DIVIDER_COLUMNS = [10, 14];
const CODE_DIVIDER_COLOR = 'rgba(255,255,255,0.18)';

// How far the column/row split can be dragged toward either edge, as a fraction of the
// grid's own size - keeps every pane from ever being resized down to nothing.
const MIN_FRAC = 0.12;
const MAX_FRAC = 0.88;
const clampFrac = (v: number) => Math.min(MAX_FRAC, Math.max(MIN_FRAC, v));

// 'col' drags the single shared column boundary. 'rowLeft'/'rowRight' each drag only their own
// column's row boundary independently. 'both' (only reachable when the two row boundaries are
// aligned) drags the column boundary and both row boundaries together.
type DragMode = 'col' | 'rowLeft' | 'rowRight' | 'both';
const ALIGNED_EPSILON = 0.002;
// While dragging one row boundary within this fraction of the other's position, snap to match
// it exactly - makes it easy to land the two back in alignment (which is what unlocks the
// center handle) instead of having to nudge the pointer pixel-by-pixel.
const SNAP_THRESHOLD = 0.02;

export default function RunScreen() {
    const gridRef = useRef<HTMLDivElement>(null);
    const dragMode = useRef<DragMode | null>(null);
    // Mirrors dragMode.current into state purely so the handles can render themselves visible
    // while actively being dragged (the ref alone doesn't trigger a re-render).
    const [activeDrag, setActiveDrag] = useState<DragMode | null>(null);
    // Fraction of the grid's width given to the left column (Code/JSON) - shared by both rows,
    // so the vertical boundary is always one continuous bar with no gap between rows.
    const [colFrac, setColFrac] = useState(1 / 2.55);
    // Each column gets its own independent row split.
    const [rowFracLeft, setRowFracLeft] = useState(0.5);
    const [rowFracRight, setRowFracRight] = useState(0.5);
    // Refs mirroring the two row fractions so the pointermove handler below (registered once,
    // via an empty-deps effect) can always read the OTHER row's latest value for snapping,
    // instead of whatever was captured in its closure at mount time.
    const rowFracLeftRef = useRef(rowFracLeft);
    const rowFracRightRef = useRef(rowFracRight);
    useEffect(() => { rowFracLeftRef.current = rowFracLeft; }, [rowFracLeft]);
    useEffect(() => { rowFracRightRef.current = rowFracRight; }, [rowFracRight]);
    // The center handle only exists to drag both row boundaries (and the column boundary) at
    // once, which only makes sense while they're already lined up into one continuous bar.
    const rowsAligned = Math.abs(rowFracLeft - rowFracRight) < ALIGNED_EPSILON;
    // Hovering the (invisible) center handle should light up all three boundaries it controls.
    const [centerHovered, setCenterHovered] = useState(false);
    // The actual measured width Memory's header needs to fit its "Memory" label, DSECT dropdown,
    // and mode toggle on one line, unwrapped (reported by MemoryPanel itself, since it depends
    // on the loaded DSECT names). A ref, not state - it only needs to be read during a drag, not
    // to trigger re-renders on its own.
    const memoryHeaderMinWidthRef = useRef(0);
    // null = tutorial closed; otherwise the index of the currently-shown step.
    const [tourStep, setTourStep] = useState<number | null>(null);

    useEffect(() => {
        const onMove = (evt: PointerEvent) => {
            if (!dragMode.current || !gridRef.current) return;
            const rect = gridRef.current.getBoundingClientRect();
            const mode = dragMode.current;

            if (mode === 'col' || mode === 'both') {
                const rawFrac = (evt.clientX - rect.left) / rect.width;
                // Keep the right column from shrinking Registers/Memory past their own smallest
                // step (REGISTER_CELL_MIN_WIDTH / MEMORY_ROW_MIN_WIDTH[2], the narrowest each
                // supports before needing a scrollbar) - both declared further down in this
                // file, fine to reference here since this only runs after the module has fully
                // loaded - or past the point Memory's own header would wrap (its actual
                // measured width, not a guess). The left column (Code/Fields) has no equivalent
                // floor: Code/WTO is fine to scroll on long lines, and Fields' natural minimum
                // isn't something we can pin down exactly (no fixed column widths, so it depends
                // on actual field name lengths) - not worth constraining against a rough guess.
                const rightMin = Math.max(REGISTER_CELL_MIN_WIDTH, MEMORY_ROW_MIN_WIDTH[2], memoryHeaderMinWidthRef.current);
                const maxFrac = Math.min(MAX_FRAC, 1 - rightMin / rect.width);
                const frac = MIN_FRAC <= maxFrac ? Math.min(maxFrac, Math.max(MIN_FRAC, rawFrac)) : clampFrac(rawFrac);
                setColFrac(frac);
            }
            if (mode === 'rowLeft') {
                let frac = clampFrac((evt.clientY - rect.top) / rect.height);
                if (Math.abs(frac - rowFracRightRef.current) < SNAP_THRESHOLD) frac = rowFracRightRef.current;
                setRowFracLeft(frac);
            } else if (mode === 'rowRight') {
                let frac = clampFrac((evt.clientY - rect.top) / rect.height);
                if (Math.abs(frac - rowFracLeftRef.current) < SNAP_THRESHOLD) frac = rowFracLeftRef.current;
                setRowFracRight(frac);
            } else if (mode === 'both') {
                const frac = clampFrac((evt.clientY - rect.top) / rect.height);
                setRowFracLeft(frac);
                setRowFracRight(frac);
            }
        };
        const onUp = () => {
            dragMode.current = null;
            setActiveDrag(null);
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        return () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
        };
    }, []);

    const startDrag = (mode: DragMode) => (evt: ReactPointerEvent) => {
        evt.preventDefault();
        dragMode.current = mode;
        setActiveDrag(mode);
    };

    return (
        <div style={{
            width: '100%',
            height: '100%',
            background: PANEL_BG,
            boxSizing: 'border-box',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            outline: BORDER,
            outlineOffset: '-1px',
        }}>
            <Toolbar onOpenTutorial={() => setTourStep(0)}/>
            <div
                ref={gridRef}
                style={{
                    flex: '1 1 auto',
                    minHeight: 0,
                    position: 'relative',
                    display: 'flex',
                    padding: 6,
                    boxSizing: 'border-box',
                }}
            >
                <div style={{ width: `${colFrac * 100}%`, minWidth: 0, display: 'flex', flexDirection: 'column', boxSizing: 'border-box' }}>
                    <div data-tour="code" style={{ height: `${rowFracLeft * 100}%`, minHeight: 0, paddingRight: 3, paddingBottom: 3, boxSizing: 'border-box' }}><CodePanel/></div>
                    <div data-tour="fields" style={{ height: `${(1 - rowFracLeft) * 100}%`, minHeight: 0, paddingRight: 3, paddingTop: 3, boxSizing: 'border-box' }}><FieldsPanel/></div>
                </div>
                <div style={{ width: `${(1 - colFrac) * 100}%`, minWidth: 0, display: 'flex', flexDirection: 'column', boxSizing: 'border-box' }}>
                    <div data-tour="registers" style={{ height: `${rowFracRight * 100}%`, minHeight: 0, paddingLeft: 3, paddingBottom: 3, boxSizing: 'border-box' }}><RegistersPanel/></div>
                    <div data-tour="memory" style={{ height: `${(1 - rowFracRight) * 100}%`, minHeight: 0, paddingLeft: 3, paddingTop: 3, boxSizing: 'border-box' }}>
                        <MemoryPanel onHeaderMinWidthChange={(w) => { memoryHeaderMinWidthRef.current = w; }}/>
                    </div>
                </div>

                <ResizeDivider orientation="col" frac={colFrac} active={activeDrag === 'col' || activeDrag === 'both'} forceVisible={centerHovered} onPointerDown={startDrag('col')}/>
                <ResizeDivider orientation="row" frac={rowFracLeft} spanStart={0} spanEnd={colFrac} active={activeDrag === 'rowLeft' || activeDrag === 'both'} forceVisible={centerHovered} onPointerDown={startDrag('rowLeft')}/>
                <ResizeDivider orientation="row" frac={rowFracRight} spanStart={colFrac} spanEnd={1} active={activeDrag === 'rowRight' || activeDrag === 'both'} forceVisible={centerHovered} onPointerDown={startDrag('rowRight')}/>
                {rowsAligned && <CenterHandle colFrac={colFrac} rowFrac={rowFracLeft} onPointerDown={startDrag('both')} onHoverChange={setCenterHovered}/>}
            </div>
            {tourStep !== null && (
                <TutorialOverlay
                    stepIndex={tourStep}
                    onNext={() => setTourStep(s => Math.min((s ?? 0) + 1, TOUR_STEPS.length - 1))}
                    onPrev={() => setTourStep(s => Math.max((s ?? 0) - 1, 0))}
                    onClose={() => setTourStep(null)}
                />
            )}
        </div>
    );
}

function ResizeDivider(props: { orientation: 'col' | 'row', frac: number, spanStart?: number, spanEnd?: number, active: boolean, forceVisible: boolean, onPointerDown: (evt: ReactPointerEvent) => void }) {
    const { accentColor } = useThemeStore();
    const isCol = props.orientation === 'col';
    const [hovered, setHovered] = useState(false);
    const visible = hovered || props.active || props.forceVisible;
    const start = props.spanStart ?? 0;
    const end = props.spanEnd ?? 1;

    return (
        <div
            onPointerDown={props.onPointerDown}
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
            style={{
                position: 'absolute',
                zIndex: 2,
                cursor: isCol ? 'col-resize' : 'row-resize',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                ...(isCol
                    ? { top: 0, bottom: 0, left: `calc(${props.frac * 100}% - 4px)`, width: 8 }
                    : { left: `${start * 100}%`, width: `${(end - start) * 100}%`, top: `calc(${props.frac * 100}% - 4px)`, height: 8 }),
            }}
        >
            <div style={{ background: accentColor, opacity: visible ? 1 : 0, transition: 'opacity 0.1s', ...(isCol ? { width: 2, height: '100%' } : { height: 2, width: '100%' }) }}/>
        </div>
    );
}

function CenterHandle(props: { colFrac: number, rowFrac: number, onPointerDown: (evt: ReactPointerEvent) => void, onHoverChange: (hovered: boolean) => void }) {
    return (
        <div
            onPointerDown={props.onPointerDown}
            onPointerEnter={() => props.onHoverChange(true)}
            onPointerLeave={() => props.onHoverChange(false)}
            style={{
                position: 'absolute',
                zIndex: 3,
                left: `calc(${props.colFrac * 100}% - 7px)`,
                top: `calc(${props.rowFrac * 100}% - 7px)`,
                width: 14,
                height: 14,
                cursor: 'move',
            }}
        />
    );
}

function Toolbar(props: { onOpenTutorial: () => void }) {
    const { running, runInterpreter, stopInterpreter, runInterpreterSBS, runInterpreterSBSBack, canStepBack, clearFunc, machine } = useMachineStore();
    const { accentTextColor } = useThemeStore();
    const toggleRun = () => running ? stopInterpreter() : runInterpreter();

    return (
        <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '6px 8px',
            background: PANEL_BG,
            borderBottom: '2px solid #333333',
            flexShrink: 0,
        }}>
            <div data-tour="controls" style={{ display: 'flex', gap: 6 }}>
                <ToolbarButton label={running ? 'Stop' : 'Run'} icon={running ? <StopIcon/> : <PlayIcon/>} onClick={toggleRun} color={running ? '#CC3E44' : undefined}/>
                <ToolbarButton label="Step Back" icon={<StepBackIcon/>} onClick={runInterpreterSBSBack} disabled={running || !canStepBack}/>
                <ToolbarButton label="Step" icon={<StepIcon/>} onClick={runInterpreterSBS} disabled={running}/>
                <ToolbarButton label="Clear" icon={<TrashIcon/>} onClick={clearFunc} color="#CC3E44"/>
                <ToolbarButton label="" icon={<QuestionMarkIcon/>} onClick={props.onOpenTutorial} title="Show tutorial"/>
                <span data-tour="feedback"><FeedbackButton/></span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span data-tour="psw" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ color: 'white', fontSize: 10, fontFamily: UI_FONT, textTransform: 'uppercase' }}>PSW:</span>
                    <span style={{ background: '#333333', borderRadius: 2, color: accentTextColor, fontSize: 10, fontFamily: UI_FONT, padding: '2px 6px' }}>
                        {machine?.psw ?? 0}
                    </span>
                </span>
                <AccentColorPicker/>
            </div>
        </div>
    );
}

// Matches the classic ISPF/3270 terminal color palette (red, blue, green, yellow, white, pink,
// turquoise), tuned for enough contrast on this dark UI - e.g. yellow/white use a more muted
// shade rather than a pure/neon one, since those wash out too easily.
const ACCENT_PRESETS = ['#E5484D', '#4C9EEB', '#3DD68C', '#E5C53D', '#E6E6E6', '#F074B0', '#3DC7C7'];

function AccentColorPicker() {
    const { accentColor, setAccentColor } = useThemeStore();
    const [open, setOpen] = useState(false);
    const popoverRef = useRef<HTMLDivElement>(null);

    // Close on any click outside the button/popover, rather than requiring an explicit close
    // action.
    useEffect(() => {
        if (!open) return;
        const onPointerDown = (evt: PointerEvent) => {
            if (popoverRef.current && !popoverRef.current.contains(evt.target as Node)) {
                setOpen(false);
            }
        };
        window.addEventListener('pointerdown', onPointerDown);
        return () => window.removeEventListener('pointerdown', onPointerDown);
    }, [open]);

    return (
        <div ref={popoverRef} data-tour="theme" style={{ position: 'relative' }}>
            <button
                onClick={() => setOpen(o => !o)}
                title="Change accent color"
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 20,
                    height: 20,
                    padding: 0,
                    background: PANEL_BG,
                    color: 'white',
                    border: BORDER,
                    borderRadius: 3,
                    cursor: 'pointer',
                }}
            >
                <PaintbrushIcon/>
            </button>
            {open && (
                <div
                    style={{
                        position: 'absolute',
                        top: '120%',
                        right: 0,
                        zIndex: 30,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                        padding: 10,
                        background: PANEL_BG,
                        border: BORDER,
                        borderRadius: 4,
                        boxShadow: '0 4px 12px rgba(0, 0, 0, 0.4)',
                    }}
                >
                    <div style={{ display: 'flex', gap: 6 }}>
                        {ACCENT_PRESETS.map(color => {
                            const selected = color.toUpperCase() === accentColor.toUpperCase();
                            // A plain white selection ring would disappear against a light
                            // preset (e.g. the white/yellow swatches), so pick whichever of
                            // black/white actually stands out against this specific color.
                            const ringColor = getContrastColor(color);
                            return (
                                <button
                                    key={color}
                                    onClick={() => setAccentColor(color)}
                                    title={color}
                                    style={{
                                        width: 20,
                                        height: 20,
                                        padding: 0,
                                        borderRadius: '50%',
                                        background: color,
                                        cursor: 'pointer',
                                        border: selected ? `2px solid ${ringColor}` : '1px solid #333333',
                                    }}
                                />
                            );
                        })}
                    </div>
                    <input
                        type="color"
                        value={accentColor}
                        onChange={(evt) => setAccentColor(evt.target.value)}
                        style={{ width: '100%', height: 28, padding: 0, background: 'transparent', border: BORDER, borderRadius: 3, cursor: 'pointer' }}
                    />
                </div>
            )}
        </div>
    );
}

function QuestionMarkIcon() {
    return (
        <svg width="11" height="11" viewBox="0 0 16 16" fill="none">
            <path d="M5.3 5.6C5.3 4 6.5 3 8 3s2.7 1 2.7 2.3c0 1.1-.6 1.7-1.5 2.3-.8.5-1.2.9-1.2 1.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
            <circle cx="8" cy="12.6" r="0.9" fill="currentColor"/>
        </svg>
    );
}

function PaintbrushIcon() {
    return (
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
            <path d="M13.1 1.9c.6.6.6 1.5 0 2.1L6.8 10.3 4.7 8.2l6.3-6.3c.6-.6 1.5-.6 2.1 0Z" fill="currentColor"/>
            <path d="M4.7 8.2 2.3 13.4c-.15.32.18.65.5.5l5.2-2.4-3.3-3.3Z" fill="currentColor"/>
        </svg>
    );
}

function ToolbarButton(props: { label: string, icon: ReactNode, onClick: () => void, disabled?: boolean, color?: string, title?: string }) {
    return (
        <button
            onClick={props.onClick}
            disabled={props.disabled}
            title={props.title}
            style={{
                display: 'flex',
                alignItems: 'center',
                gap: props.label ? 6 : 0,
                background: PANEL_BG,
                color: props.color ?? 'white',
                border: BORDER,
                borderRadius: 4,
                padding: '4px 10px',
                fontSize: 12,
                fontFamily: UI_FONT,
                cursor: props.disabled ? 'default' : 'pointer',
                opacity: props.disabled ? 0.5 : 1,
            }}
        >
            {props.icon}
            {props.label}
        </button>
    );
}

// Small self-contained SVG glyphs (no icon font/library dependency) - each uses `currentColor`
// so it automatically matches whatever `color` the surrounding ToolbarButton is given.
function PlayIcon() {
    return (
        <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
            <path d="M3 1.5 L14 8 L3 14.5 Z" fill="currentColor"/>
        </svg>
    );
}

function StopIcon() {
    return (
        <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
            <rect x="2" y="2" width="12" height="12" fill="currentColor"/>
        </svg>
    );
}

function StepIcon() {
    return (
        <svg width="12" height="10" viewBox="0 0 20 16" fill="none">
            <rect x="0" y="1" width="2.2" height="14" fill="currentColor"/>
            <path d="M6 1.5 L18 8 L6 14.5 Z" fill="currentColor"/>
        </svg>
    );
}

// Mirror image of StepIcon - bar on the right, triangle pointing left.
function StepBackIcon() {
    return (
        <svg width="12" height="10" viewBox="0 0 20 16" fill="none">
            <rect x="17.8" y="1" width="2.2" height="14" fill="currentColor"/>
            <path d="M14 1.5 L2 8 L14 14.5 Z" fill="currentColor"/>
        </svg>
    );
}

function TrashIcon() {
    return (
        <svg width="11" height="11" viewBox="0 0 16 16" fill="none">
            <path d="M2 4H14M6 4V2H10V4M4 4L4.75 14H11.25L12 4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/>
            <line x1="6.5" y1="6.5" x2="6.5" y2="11.5" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>
            <line x1="9.5" y1="6.5" x2="9.5" y2="11.5" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>
        </svg>
    );
}

function SearchIcon() {
    return (
        <svg width="11" height="11" viewBox="0 0 16 16" fill="none">
            <circle cx="6.8" cy="6.8" r="4.8" stroke="currentColor" strokeWidth="1.4"/>
            <line x1="10.3" y1="10.3" x2="14.5" y2="14.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
        </svg>
    );
}

function ChevronUpIcon() {
    return (
        <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
            <path d="M3 10.5 L8 5.5 L13 10.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
    );
}

function ChevronDownIcon() {
    return (
        <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
            <path d="M3 5.5 L8 10.5 L13 5.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
    );
}

function CloseIcon() {
    return (
        <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
            <line x1="2.5" y1="2.5" x2="13.5" y2="13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            <line x1="13.5" y1="2.5" x2="2.5" y2="13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
        </svg>
    );
}

// Small header/toolbar icon button used by the code-panel search UI - deliberately plainer than
// ToolbarButton (no label, tighter padding) since it lives inside a thin bar, not the main toolbar.
function CodeIconButton(props: { icon: ReactNode, onClick: () => void, disabled?: boolean, active?: boolean, title?: string }) {
    return (
        <button
            onClick={props.onClick}
            disabled={props.disabled}
            title={props.title}
            style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: props.active ? '#37373D' : 'transparent',
                color: props.disabled ? '#454545' : TEXT,
                border: 'none',
                borderRadius: 4,
                padding: 4,
                cursor: props.disabled ? 'default' : 'pointer',
                flexShrink: 0,
            }}
        >
            {props.icon}
        </button>
    );
}

// Loose "characters of the query appear in order" match, case-insensitive - the same style of
// fuzzy matching VS Code's own Quick Open uses, rather than requiring an exact substring. Letters
// don't need to be contiguous, so "mvc dsb" matches "MVC   DSB_WTOTEXT,=C'Hello World!'".
function fuzzyMatches(query: string, text: string): boolean {
    if (!query) return false;
    const q = query.toLowerCase();
    const t = text.toLowerCase();
    let qi = 0;
    for (let ti = 0; ti < t.length && qi < q.length; ti++) {
        if (t[ti] === q[qi]) qi++;
    }
    return qi === q.length;
}

function CodePanel() {
    const { machine, switchCsect } = useMachineStore();
    const { accentColor, accentTextColor } = useThemeStore();
    const [tab, setTab] = useState<'CODE' | 'WTO' | 'OBJECT'>('CODE');
    // Which CSECT the Object tab is LOOKING at - deliberately its own state, not
    // machine.activeCsectIndex, so inspecting another section's layout never disturbs which one is
    // being executed. Seeded from the active CSECT so it opens on whatever is running.
    const [objectCsectIndex, setObjectCsectIndex] = useState(machine.activeCsectIndex);
    useEffect(() => {
        setObjectCsectIndex(machine.activeCsectIndex);
    }, [machine.activeCsectIndex, machine.loadCount]);

    // A fresh "Load Assembly Code" (or Clear) reinitializes most of the machine but has no way to
    // reach into this component's own tab state - without this, loading new code while WTO
    // happened to be selected leaves the user staring at the previous program's stale output
    // instead of the newly loaded code. Keyed on loadCount rather than rawCode itself, since
    // reloading the exact same code wouldn't change rawCode's value at all, but should still
    // reset the tab.
    useEffect(() => {
        setTab('CODE');
    }, [machine.loadCount]);

    const [searchOpen, setSearchOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [activeMatchIndex, setActiveMatchIndex] = useState(0);
    const searchInputRef = useRef<HTMLInputElement>(null);

    // A fresh load's search results are for a file that may no longer even exist in the same
    // form - closing the bar (rather than just leaving a stale query/match count showing) avoids
    // implying those results still apply.
    useEffect(() => {
        setSearchOpen(false);
        setSearchQuery('');
    }, [machine.loadCount]);

    // Focuses the input the moment the bar opens, so typing can start immediately without an
    // extra click.
    useEffect(() => {
        if (searchOpen) searchInputRef.current?.focus();
    }, [searchOpen]);

    // Tracks how much of `machine.wto` has actually been seen. While the WTO tab is open this
    // stays synced to the live length (so nothing there ever counts as "new"); once the user
    // switches away, it freezes, so any WTO output appended afterwards lights up the dot.
    const [seenWtoLength, setSeenWtoLength] = useState(machine.wto.length);
    useEffect(() => {
        if (tab === 'WTO') setSeenWtoLength(machine.wto.length);
    }, [tab, machine.wto.length]);
    const hasNewWto = machine.wto.length > seenWtoLength;

    // Trailing whitespace is meaningless visually but, since it renders with `white-space: pre`,
    // it still pads out the row's content width - which was forcing a horizontal scrollbar with
    // nothing visible to justify it.
    const moduleLines = machine.moduleText ? machine.moduleText.split('\n').map(line => line.trimEnd()) : [];

    // Absolute line indices fuzzy-matching the current search query, in file order - navigated
    // with the up/down buttons rather than ranked by match quality, since this is "find in file"
    // (where you want every hit, in order) rather than a filtered picker.
    const matchLines = searchQuery ? moduleLines.reduce<number[]>((acc, line, i) => {
        if (fuzzyMatches(searchQuery, line)) acc.push(i);
        return acc;
    }, []) : [];
    // Wraps in both directions so Next past the last match goes back to the first, and vice
    // versa, regardless of how far goToNextMatch/goToPrevMatch have pushed the raw index.
    const normalizedMatchIndex = matchLines.length > 0
        ? ((activeMatchIndex % matchLines.length) + matchLines.length) % matchLines.length
        : 0;
    const activeMatchLine = matchLines.length > 0 ? matchLines[normalizedMatchIndex] : null;
    const matchLineSet = new Set(matchLines);

    // A new query starts back at the first match rather than preserving whatever index the
    // previous (differently-sized) match list happened to leave behind.
    useEffect(() => {
        setActiveMatchIndex(0);
    }, [searchQuery]);

    const searchMatchRowRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        searchMatchRowRef.current?.scrollIntoView({ block: 'center', inline: 'nearest' });
    }, [activeMatchLine]);

    // If any line in the file reaches column 72 or 80 (the continuation/punch-card dividers -
    // see CODE_DIVIDER_COLUMNS), every row pads out to show that divider too, not just whichever
    // lines happen to be long enough to reach it on their own - otherwise the same column shows a
    // divider on some rows and not others, reading as misaligned rather than "this row just
    // doesn't reach that far".
    const maxLineLength = moduleLines.reduce((max, line) => Math.max(max, line.length), 0);
    const minPadLength = Math.max(...CODE_DIVIDER_COLUMNS.filter(col => CODE_GUARANTEED_DIVIDER_COLUMNS.includes(col) || maxLineLength >= col));

    // Every loaded CSECT's own active/displayed range, in absolute (whole-module) line numbers -
    // shown in color; everything else (other CSECTs, DSECTs, comments outside any CSECT, or parts
    // of a CSECT excluded by the editor selection) is grayed out, UNLESS execution has actually
    // reached it (e.g. a subroutine reached by a branch out of the highlighted range) - once run,
    // a line stays colored permanently to show it's part of the executed path.
    const activeRanges = machine.csects.map(csect => ({
        start: csect.hiStart,
        end: csect.hiStart + (csect.rawCode ? csect.rawCode.split('\n').length : 0),
    }));
    const executedLineSet = new Set(machine.executedLines);
    const isActiveLine = (absLineIdx: number) =>
        activeRanges.some(r => absLineIdx >= r.start && absLineIdx < r.end) || executedLineSet.has(absLineIdx);

    // codeLine.lineNum (and so breakpoints, keyed on it via getCurrentLineIdx) is now always an
    // absolute file line - a branch can leave the highlighted range entirely (e.g. into a
    // subroutine written elsewhere in the same CSECT, see execute.ts), so a breakpoint has to be
    // settable anywhere in the file too, not just within whatever's currently colored.
    const { breakpoints, toggleBreakpoint } = useBreakpointStore();

    // Once a run ends, psw/lastHighlightedLine get reset back to the run's starting instruction
    // (see execute()'s postamble / AsmViewProvider.resetPswToStart) - that instruction genuinely
    // IS what a further Step/Run executes next, so it's shown as queued/highlighted normally,
    // same as any other real next instruction.
    const currentAbsLineIdx = machine.lastHighlightedLine;

    let nextInstr = machine.parsedCode[machine.psw];
    if (nextInstr?.codeLine.operation === 'DS' || nextInstr?.codeLine.operation === 'DC') {
        nextInstr = machine.parsedCode[machine.psw + 1];
    }

    // Scroll the current PSW's line into view whenever it changes (Run/Step) or fresh code loads
    // in - keyed on loadCount too, since a freshly loaded program's PSW starts back at the same
    // line number (0) a previous run may have ended on, which wouldn't otherwise re-trigger this.
    const highlightedRowRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        highlightedRowRef.current?.scrollIntoView({ block: 'center', inline: 'nearest' });
    }, [currentAbsLineIdx, machine.loadCount]);

    const goToNextMatch = () => setActiveMatchIndex(i => i + 1);
    const goToPrevMatch = () => setActiveMatchIndex(i => i - 1);

    return (
        <PanelFrame>
            <PanelHeader>
                <TabButton label="Code" active={tab === 'CODE'} onClick={() => setTab('CODE')}/>
                <TabButton label="Object" active={tab === 'OBJECT'} onClick={() => setTab('OBJECT')}/>
                <TabButton label="WTO" active={tab === 'WTO'} onClick={() => setTab('WTO')} dot={hasNewWto}/>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}>
                    {/* The Object tab carries its own CSECT selector (for VIEWING a section), so
                        this one - which changes what actually EXECUTES - is hidden there rather
                        than sitting next to it inviting the two to be confused. */}
                    {machine.csects.length > 0 && tab !== 'OBJECT' && (
                        <>
                            <span style={{ color: DIM, fontSize: 11, fontFamily: UI_FONT, textTransform: 'uppercase' }}>CSECT:</span>
                            <select
                                value={machine.activeCsectIndex}
                                onChange={(evt) => switchCsect(Number(evt.target.value))}
                                style={{ background: PANEL_BG, color: 'white', border: BORDER, fontSize: 11, fontFamily: MONO }}
                            >
                                {machine.csects.map((csect, i) => (
                                    <option key={i} value={i}>{csect.name || `CSECT ${i + 1}`}</option>
                                ))}
                            </select>
                        </>
                    )}
                    {tab === 'CODE' && (
                        <CodeIconButton icon={<SearchIcon/>} onClick={() => setSearchOpen(o => !o)} title="Search code" active={searchOpen}/>
                    )}
                </div>
            </PanelHeader>
            {tab === 'CODE' && searchOpen && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 8px', background: PANEL_BG, borderBottom: BORDER, flexShrink: 0 }}>
                    <input
                        ref={searchInputRef}
                        type="text"
                        value={searchQuery}
                        onChange={(evt) => setSearchQuery(evt.target.value)}
                        onKeyDown={(evt) => {
                            if (evt.key === 'Enter') { evt.preventDefault(); evt.shiftKey ? goToPrevMatch() : goToNextMatch(); }
                            else if (evt.key === 'Escape') { setSearchOpen(false); }
                        }}
                        placeholder="Fuzzy search code..."
                        style={{ flex: '1 1 auto', minWidth: 0, boxSizing: 'border-box', background: '#252526', color: TEXT, border: BORDER, borderRadius: 4, padding: '3px 6px', fontFamily: MONO, fontSize: 12 }}
                    />
                    <span style={{ color: DIM, fontSize: 11, fontFamily: UI_FONT, whiteSpace: 'nowrap' }}>
                        {searchQuery ? `${matchLines.length > 0 ? normalizedMatchIndex + 1 : 0}/${matchLines.length}` : ''}
                    </span>
                    <CodeIconButton icon={<ChevronUpIcon/>} onClick={goToPrevMatch} disabled={matchLines.length === 0} title="Previous match"/>
                    <CodeIconButton icon={<ChevronDownIcon/>} onClick={goToNextMatch} disabled={matchLines.length === 0} title="Next match"/>
                    <CodeIconButton icon={<CloseIcon/>} onClick={() => setSearchOpen(false)} title="Close search"/>
                </div>
            )}
            <PanelBody>
                {tab === 'CODE'
                    ? (moduleLines.length
                        ? (
                            // inline-block + minWidth:'100%' lets this grow to the widest line's
                            // natural (max-content) width when a line is too long to fit, rather
                            // than staying pinned to the panel's own width - otherwise each row's
                            // highlight background would stop at the panel's edge instead of
                            // spanning all the way to where horizontal scrolling actually ends.
                            <div style={{ display: 'inline-block', minWidth: '100%' }}>
                                {moduleLines.map((line, i) => (
                                    <CodeLineRow
                                        key={i}
                                        lineNum={i + 1}
                                        text={line}
                                        active={isActiveLine(i)}
                                        highlighted={i === currentAbsLineIdx}
                                        accentColor={accentColor}
                                        minPadLength={minPadLength}
                                        rowRef={i === currentAbsLineIdx ? highlightedRowRef : undefined}
                                        hasBreakpoint={breakpoints.has(i)}
                                        onToggleBreakpoint={() => toggleBreakpoint(i)}
                                        isMatch={searchOpen && matchLineSet.has(i)}
                                        isActiveMatch={searchOpen && i === activeMatchLine}
                                        matchRowRef={i === activeMatchLine ? searchMatchRowRef : undefined}
                                    />
                                ))}
                            </div>
                        )
                        : <EmptyState text="No code loaded"/>)
                    : tab === 'OBJECT'
                        ? <ObjectView machine={machine} csectIndex={objectCsectIndex} onSelectCsect={setObjectCsectIndex}/>
                        : <pre style={{ margin: 0, color: 'white', fontFamily: MONO, fontSize: 12, whiteSpace: 'pre-wrap' }}>{machine.wto || ''}</pre>
                }
            </PanelBody>
            <PanelFooter>
                <span style={{ color: 'white', fontSize: 10, fontFamily: UI_FONT, textTransform: 'uppercase' }}>Queued Instruction:</span>
                <span style={{ background: '#333333', borderRadius: 2, color: accentTextColor, fontSize: 10, fontFamily: UI_FONT, padding: '2px 6px' }}>
                    {(nextInstr?.codeLine.rawCode ? stripInlineComment(nextInstr.codeLine.rawCode) : '') || 'None'}
                </span>
                <span style={{ flex: 1 }}/>
                <span style={{ color: 'white', fontSize: 10, fontFamily: UI_FONT, textTransform: 'uppercase' }}>COND:</span>
                <span style={{ background: '#333333', borderRadius: 2, color: accentTextColor, fontSize: 10, fontFamily: UI_FONT, padding: '2px 6px' }}>
                    {machine?.conditionCode ?? 0}
                </span>
            </PanelFooter>
        </PanelFrame>
    );
}

interface CodeToken { text: string; color: string; }

// Picks out quoted literals within an operand/DC-value segment: a numeric-radix type (X/F/B/P,
// e.g. =X'0000000F') is a literal, while a C-type or bare-quoted string (=C'...', or a plain
// '...' like a TITLE statement's argument) is a string.
function tokenizeOperandSegment(segment: string): CodeToken[] {
    const tokens: CodeToken[] = [];
    const literalRegex = /=?[A-Za-z]?'[^']*'/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = literalRegex.exec(segment)) !== null) {
        if (match.index > lastIndex) {
            tokens.push({ text: segment.slice(lastIndex, match.index), color: SYNTAX_OPERAND_COLOR });
        }
        const literalText = match[0];
        const typeChar = literalText.match(/[A-Za-z](?=')/)?.[0]?.toUpperCase();
        const isNumericLiteral = typeChar === 'X' || typeChar === 'F' || typeChar === 'B' || typeChar === 'P';
        tokens.push({ text: literalText, color: isNumericLiteral ? SYNTAX_LITERAL_COLOR : SYNTAX_STRING_COLOR });
        lastIndex = literalRegex.lastIndex;
    }
    if (lastIndex < segment.length) {
        tokens.push({ text: segment.slice(lastIndex), color: SYNTAX_OPERAND_COLOR });
    }
    return tokens;
}

// Finds the first whitespace character that isn't inside a quoted literal (`'...'`) - marks
// where the operand field ends and a free-text comment begins. Real fixed-format HLASM can't
// have an unquoted space within the operand field at all, so ANY such whitespace (not just a
// run of several) is the boundary - a quoted operand value can still contain its own spaces
// (e.g. `CL8'OP      '`, `=C'Hello World!'`), which this skips right over. A doubled quote
// (`''`, HLASM's escape for a literal quote inside a string) still ends up "inside" correctly
// afterward: the first quote flips out, the second flips right back in.
function findUnquotedWhitespace(segment: string): number {
    let inQuote = false;
    for (let i = 0; i < segment.length; i++) {
        const ch = segment[i];
        if (ch === "'") { inQuote = !inQuote; continue; }
        if (!inQuote && (ch === ' ' || ch === '\t')) return i;
    }
    return -1;
}

// Lightweight, display-only tokenizer for the Code panel - doesn't replicate the real parser's
// rules. A line starting with '*' (same check csectParser/dsect_parser use) is one comment
// color. Otherwise: a label only if the line doesn't start with whitespace (column 1), then the
// instruction, then operands up to the first unquoted whitespace - everything past that is
// treated as comment, so prose there never gets mistaken for a quoted literal.
function tokenizeCodeLine(text: string): CodeToken[] {
    if (text[0] === '*') return [{ text, color: SYNTAX_COMMENT_COLOR }];

    const tokens: CodeToken[] = [];
    let i = 0;
    const isWs = (ch: string) => ch === ' ' || ch === '\t';
    function readWhitespace(): string {
        const start = i;
        while (i < text.length && isWs(text[i])) i++;
        return text.slice(start, i);
    }
    function readWord(): string {
        const start = i;
        while (i < text.length && !isWs(text[i])) i++;
        return text.slice(start, i);
    }

    if (text.length > 0 && !isWs(text[0])) {
        tokens.push({ text: readWord(), color: SYNTAX_LABEL_COLOR });
    }
    const ws1 = readWhitespace();
    if (ws1) tokens.push({ text: ws1, color: SYNTAX_DEFAULT_COLOR });
    if (i < text.length) {
        tokens.push({ text: readWord(), color: SYNTAX_INSTRUCTION_COLOR });
    }

    const rest = text.slice(i);
    const leadingWs = rest.match(/^\s*/)?.[0] ?? '';
    const afterLeadingWs = rest.slice(leadingWs.length);
    if (leadingWs) tokens.push({ text: leadingWs, color: SYNTAX_DEFAULT_COLOR });

    const commentStart = findUnquotedWhitespace(afterLeadingWs);
    if (commentStart !== -1) {
        tokens.push(...tokenizeOperandSegment(afterLeadingWs.slice(0, commentStart)));
        tokens.push({ text: afterLeadingWs.slice(commentStart), color: SYNTAX_COMMENT_COLOR });
    } else {
        tokens.push(...tokenizeOperandSegment(afterLeadingWs));
    }

    return tokens;
}

// Strips whatever tokenizeCodeLine would gray out as a trailing comment (the free-text
// description after the first 2+-space gap) from a raw source line - reuses that same tokenizer
// rather than re-deriving the boundary, so the "Queued Instruction" footer always agrees with
// what the Code panel itself displays as comment vs. real instruction text.
function stripInlineComment(text: string): string {
    return tokenizeCodeLine(text)
        .filter(token => token.color !== SYNTAX_COMMENT_COLOR)
        .map(token => token.text)
        .join('')
        .trim();
}

interface DividerToken extends CodeToken { dividerBefore: boolean; }

// Splits tokens so a piece always starts exactly at each divider column (0-indexed offset),
// flagged to draw a vertical rule at its left edge - lines up across every row purely through
// character alignment, since all rows share the same monospace font.
function splitTokensAtColumns(tokens: CodeToken[], boundaries: number[]): DividerToken[] {
    const boundarySet = new Set(boundaries);
    const pieces: DividerToken[] = [];
    let pos = 0;

    for (const token of tokens) {
        let remaining = token.text;
        let localStart = pos;
        while (remaining.length > 0) {
            const nextBoundary = boundaries.find(b => b > localStart && b < localStart + remaining.length);
            const cutLen = nextBoundary === undefined ? remaining.length : nextBoundary - localStart;
            pieces.push({ text: remaining.slice(0, cutLen), color: token.color, dividerBefore: boundarySet.has(localStart) });
            remaining = remaining.slice(cutLen);
            localStart += cutLen;
        }
        pos = localStart;
    }

    return pieces;
}

// Ensures every row reaches at least minPadLength characters (padded with spaces) so every
// divider that should be guaranteed for THIS render actually has something to attach to, even on
// a short line - see CodePanel's own minPadLength (10/14 are always guaranteed; 72/80 join in only
// when some line in the file actually reaches that far).
function padTokensForDividers(tokens: CodeToken[], minPadLength: number): CodeToken[] {
    const totalLength = tokens.reduce((sum, t) => sum + t.text.length, 0);
    if (totalLength >= minPadLength) return tokens;
    return [...tokens, { text: ' '.repeat(minPadLength - totalLength), color: SYNTAX_DEFAULT_COLOR }];
}

const CODE_DIVIDER_OFFSETS = CODE_DIVIDER_COLUMNS.map(col => col - 1);

function CodeLineRow(props: { lineNum: number, text: string, active: boolean, highlighted: boolean, accentColor: string, minPadLength: number, rowRef?: RefObject<HTMLDivElement | null>, hasBreakpoint: boolean, onToggleBreakpoint: () => void, isMatch?: boolean, isActiveMatch?: boolean, matchRowRef?: RefObject<HTMLDivElement | null> }) {
    // The highlighted line's background IS the accent color, so its text needs to pick
    // whichever of black/white actually contrasts with that specific color - a bright preset
    // (yellow, white) would make plain white text illegible otherwise.
    const highlightedTextColor = getContrastColor(props.accentColor);
    // The breakpoint dot needs to read as "set" even when this line is also the highlighted
    // current line (whose background is the full accent color) - a dot in that same full
    // strength color would disappear into it, so it's always dimmed rather than full strength.
    const dotColor = darkenHex(props.accentColor, 0.4);
    // The execution cursor's accent-color background always wins over a search-match tint - only
    // fall back to the (stronger/weaker) match tint when this row isn't also the live cursor. Solid
    // colors rather than a translucent overlay, so the grayed-out ("not active") text color below
    // can be picked to contrast against a known, fixed background instead of a see-through one.
    const rowBackground = props.highlighted
        ? props.accentColor
        : props.isActiveMatch
            ? '#6B540F'
            : props.isMatch
                ? '#3D3113'
                : 'transparent';
    // Grayed-out ("not active") code normally uses a low-contrast DIM gray, which disappears
    // against the gold match backgrounds above - brighten it whenever this row sits on one.
    const dimTextColor = (!props.highlighted && (props.isMatch || props.isActiveMatch)) ? '#E8E8E8' : DIM;
    return (
        <div ref={props.rowRef ?? props.matchRowRef} style={{ display: 'flex', width: '100%', boxSizing: 'border-box', gap: 11, padding: '0 8px', background: rowBackground }}>
            <div
                onClick={props.onToggleBreakpoint}
                title={props.hasBreakpoint ? 'Remove breakpoint' : 'Set breakpoint'}
                style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer', minWidth: 28 }}
            >
                <div style={{
                    width: 7,
                    height: 7,
                    flexShrink: 0,
                    borderRadius: '50%',
                    background: props.hasBreakpoint ? dotColor : 'transparent',
                }}/>
                <div style={{ flex: 1, color: props.highlighted ? highlightedTextColor : dimTextColor, fontFamily: MONO, fontSize: 12, lineHeight: '22px', textAlign: 'right' }}>
                    {props.lineNum}
                </div>
            </div>
            <div style={{ fontFamily: MONO, fontSize: 12, lineHeight: '22px', whiteSpace: 'pre' }}>
                {splitTokensAtColumns(padTokensForDividers(tokenizeCodeLine(props.text), props.minPadLength), CODE_DIVIDER_OFFSETS).map((piece, idx) => (
                    <span
                        key={idx}
                        style={{
                            color: props.highlighted ? highlightedTextColor : (props.active ? piece.color : dimTextColor),
                            borderLeft: piece.dividerBefore ? `1px solid ${CODE_DIVIDER_COLOR}` : undefined,
                        }}
                    >
                        {piece.text}
                    </span>
                ))}
            </div>
        </div>
    );
}

// How many of a row's bytes the Object tab prints before eliding the rest. Set to the length of the
// LONGEST real instruction (SS-format, 6 bytes) so the column ends up exactly as wide as the
// instructions that make up nearly every row - a character literal or a save area would otherwise
// stretch it to several times that width for a handful of rows. The Len column always states the
// true size, and the full byte string is on the cell's tooltip, so nothing is actually lost.
const OBJECT_BYTES_SHOWN = 6;

// One row of the Object tab: a contiguous run of bytes in a CSECT's block, plus what declared it.
interface ObjectRow {
    offset: number;
    length: number;
    /** Statement text for an instruction, field name for storage, or the literal as written. */
    label: string;
    kind: 'instruction' | 'storage' | 'literal';
}

// Lays out one CSECT's own memory block the way an assembler listing does: every statement against
// the real address it was loaded at, and - for anything that actually holds data - the bytes now
// sitting there. Read-only, and driven by its own CSECT selection so inspecting a section never
// changes which one is executing.
function ObjectView(props: { machine: IMachineState, csectIndex: number, onSelectCsect: (index: number) => void }) {
    const { machine } = props;
    const { accentColor } = useThemeStore();
    const rootRef = useRef<HTMLDivElement>(null);
    const queuedRowRef = useRef<HTMLTableRowElement>(null);

    const viewedIndex = Math.min(props.csectIndex, Math.max(0, machine.csects.length - 1));
    const csect = machine.csects[viewedIndex];

    // Byte offset of the instruction queued to run next, or null when there isn't one to point at.
    // Only meaningful while viewing the CSECT that's actually executing - another section has no
    // "next instruction" of its own. DS/DC entries are skipped for the same reason the footer skips
    // them: they generate no code, execute() steps straight through them, and they aren't even rows
    // in this table - so the highlight has to land on the next statement that really runs.
    let queuedOffset: number | null = null;
    if (csect && viewedIndex === machine.activeCsectIndex) {
        for (let i = machine.psw; i < machine.parsedCode.length; i++) {
            const op = machine.parsedCode[i].codeLine.operation;
            if (op === 'DS' || op === 'DC') continue;
            queuedOffset = machine.parsedCode[i].offset;
            break;
        }
    }

    // Keeps the queued row in view as execution moves, matching the Code tab. Scrolls only the
    // panel's own scrolling container (this view's direct parent) rather than using
    // scrollIntoView, which walks the whole ancestor chain and nudges the webview a pixel.
    useEffect(() => {
        const row = queuedRowRef.current;
        const container = rootRef.current?.parentElement;
        if (!row || !container) return;
        const rowRect = row.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect();
        const rowTop = rowRect.top - containerRect.top + container.scrollTop;
        container.scrollTop = rowTop - (container.clientHeight - rowRect.height) / 2;
    }, [queuedOffset, viewedIndex]);

    if (machine.csects.length === 0 || !csect) return <EmptyState text="No code loaded"/>;

    // The highlighted row's background IS the accent color, so its text has to pick whichever of
    // black/white actually reads against it - same rule CodeLineRow follows.
    const highlightTextColor = getContrastColor(accentColor);

    // The block allocateMemory handed this CSECT - its base address IS the block key (see
    // Memory.decompose), so the bytes are indexed straight by CSECT-relative offset.
    const blockBytes: number[] = (machine.memory.memory as Record<number, number[]>)[csect.loadAddress] ?? [];

    const rows: ObjectRow[] = [
        // DS/DC statements are skipped here because they reappear below as storage rows, which
        // carry the field's real name and reserved length rather than the zero-length placeholder
        // their parsedCode entry holds - listing both showed every declaration twice.
        ...csect.parsedCode.filter(instr => instr.codeLine.operation !== 'DS' && instr.codeLine.operation !== 'DC').map((instr): ObjectRow => ({
            offset: instr.offset,
            length: instr.bytelength,
            label: stripInlineComment(instr.codeLine.rawCode ?? '') || instr.spec.mnemonic,
            kind: 'instruction',
        })),
        ...csect.selfStorageFields.map((field): ObjectRow => ({
            offset: field.offset,
            length: field.bytelength,
            label: `${field.Name}  ${field.DStype}${field.multiplier > 1 ? ` x${field.multiplier}` : ''}`,
            kind: 'storage',
        })),
        ...csect.literals.map((literal): ObjectRow => ({
            offset: literal.offset,
            length: literal.bytelength,
            label: literal.text,
            kind: 'literal',
        })),
    ].sort((a, b) => a.offset - b.offset || a.length - b.length);

    const hexAddr = (value: number) => value.toString(16).toUpperCase().padStart(8, '0');
    const KIND_COLOR: Record<ObjectRow['kind'], string> = {
        instruction: SYNTAX_INSTRUCTION_COLOR,
        storage: SYNTAX_LABEL_COLOR,
        literal: SYNTAX_STRING_COLOR,
    };

    return (
        <div ref={rootRef}>
            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 8 }}>
                <span style={{ color: DIM, fontSize: 11, fontFamily: UI_FONT, textTransform: 'uppercase' }}>CSECT:</span>
                <select
                    value={viewedIndex}
                    onChange={(evt) => props.onSelectCsect(Number(evt.target.value))}
                    style={{ background: PANEL_BG, color: 'white', border: BORDER, fontSize: 11, fontFamily: MONO }}
                >
                    {machine.csects.map((section, i) => (
                        <option key={i} value={i}>{section.name || `CSECT ${i + 1}`}</option>
                    ))}
                </select>
                <span style={{ color: DIM, fontSize: 11, fontFamily: MONO }}>
                    loaded at 0x{hexAddr(csect.loadAddress)} &nbsp;·&nbsp; code {csect.codeLength}B &nbsp;·&nbsp; total {csect.totalLength}B
                </span>
            </div>

            <table style={{ borderCollapse: 'collapse', minWidth: '100%' }}>
                <tbody>
                    <tr>
                        {['Loc', 'Address', 'Len', 'Bytes', 'Statement'].map(heading => (
                            <th key={heading} style={{ textAlign: 'left', color: 'white', fontFamily: UI_FONT, fontSize: 11, fontWeight: 700, padding: '3px 8px', background: TABLE_HEADER_BG, border: BORDER, whiteSpace: 'nowrap' }}>
                                {heading}
                            </th>
                        ))}
                    </tr>
                    {rows.map((row, i) => {
                        const bytes = blockBytes.slice(row.offset, row.offset + row.length);
                        const shown = bytes.slice(0, OBJECT_BYTES_SHOWN);
                        const allBytes = bytes.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
                        // The statement about to execute, marked the same way the Code tab marks it.
                        // Matched on the instruction rows only, so a storage field or pooled literal
                        // that happens to share the offset can't be mistaken for it.
                        const isQueued = row.kind === 'instruction' && row.offset === queuedOffset;
                        // On the accent background every column has to switch to the contrasting
                        // colour, or the dimmer ones (Loc, Len) become unreadable.
                        const cell = (color: string) => ({
                            color: isQueued ? highlightTextColor : color,
                            fontFamily: MONO, fontSize: 11, padding: '2px 8px', border: BORDER,
                        });
                        return (
                            <tr key={i} ref={isQueued ? queuedRowRef : undefined} style={{ background: isQueued ? accentColor : undefined }}>
                                <td style={{ ...cell(DIM), whiteSpace: 'nowrap' }}>
                                    {row.offset.toString(16).toUpperCase().padStart(6, '0')}
                                </td>
                                <td style={{ ...cell(TEXT), whiteSpace: 'nowrap' }}>
                                    0x{hexAddr(csect.loadAddress + row.offset)}
                                </td>
                                <td style={{ ...cell(DIM), whiteSpace: 'nowrap', textAlign: 'right' }}>
                                    {row.length}
                                </td>
                                {/* Elided rows carry their whole byte string as a tooltip, so a long
                                    literal or save area is still fully inspectable on hover. */}
                                <td
                                    title={bytes.length > shown.length ? allBytes : undefined}
                                    style={{ ...cell(bytes.some(b => b !== 0) ? accentColor : DIM), whiteSpace: 'nowrap' }}
                                >
                                    {row.length === 0 ? '—' : shown.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ') + (bytes.length > shown.length ? ' …' : '')}
                                </td>
                                <td style={{ ...cell(KIND_COLOR[row.kind]), whiteSpace: 'pre' }}>
                                    {row.label}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>

            {/* Explain the cases that legitimately show zeros, so they don't read as a bug. */}
            <div style={{ color: DIM, fontSize: 10, fontFamily: UI_FONT, marginTop: 8, lineHeight: 1.5 }}>
                Object code is assembled from each statement's resolved base/displacement fields.
                Macros (WTO, STORAGE) show only the SVC they reduce to, not their parameter-list
                expansion; uninitialised storage reads as zero.
            </div>
        </div>
    );
}

// Register cell minimum width used to decide how many columns fit. Kept as a divisor of 16
// (8/4/2/1) so the grid never ends up with an uneven, ragged last row.
const REGISTER_CELL_MIN_WIDTH = 110;
const REGISTER_COLUMN_STEPS = [8, 4, 2, 1];

// Register values are 32-bit (4 bytes), unlike a single memory byte, so each display mode
// needs its own max length/formatting: 8 hex digits, up to 11 decimal digits (10 for
// -2147483648's digits, +1 for its sign), 32 binary digits, or 4 characters (one per byte,
// matching the same left-to-right MSB->LSB order the hex string already reads in).
const REGISTER_MODE_MAXLEN: Record<ByteMode, number> = { hex: 8, dec: 11, bin: 32, ascii: 4 };

function formatRegister(mode: ByteMode, value: bigint): string {
    switch (mode) {
        case 'hex': return value.toString(16).toUpperCase().padStart(8, '0');
        // Registers are used with signed arithmetic throughout (AHI, S, SRA, ...) far more often
        // than unsigned, so DEC mode shows the signed interpretation - a register holding what
        // was computed as -5 reads as "-5" here, not as its raw unsigned bit pattern (4294967291).
        case 'dec': return BigInt.asIntN(32, value).toString(10);
        case 'bin': return value.toString(2).padStart(32, '0');
        case 'ascii': {
            let s = '';
            for (let shift = 24; shift >= 0; shift -= 8) {
                const byte = Number((value >> BigInt(shift)) & 0xFFn);
                // Register bytes are just as much "virtual memory" as Memory's own bytes (e.g.
                // after an L/IC load from it) - EBCDIC in storage, decoded to ASCII only here.
                const ascii = ebcdicToAscii(byte);
                s += (ascii >= 32 && ascii <= 126) ? String.fromCharCode(ascii) : '.';
            }
            return s;
        }
    }
}

function RegistersPanel() {
    const gridRef = useRef<HTMLDivElement>(null);
    const [columns, setColumns] = useState(4);
    const [mode, setMode] = useState<ByteMode>('hex');

    useEffect(() => {
        const el = gridRef.current;
        if (!el) return;

        const observer = new ResizeObserver(entries => {
            const width = entries[0].contentRect.width;
            const fit = REGISTER_COLUMN_STEPS.find(n => width >= REGISTER_CELL_MIN_WIDTH * n);
            setColumns(fit ?? 1);
        });
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    return (
        <PanelFrame>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', rowGap: 6, padding: '6px 8px', background: PANEL_BG, borderBottom: BORDER, flexShrink: 0 }}>
                <PanelLabel text="Registers"/>
                <ByteModeToggle mode={mode} onChange={setMode}/>
            </div>
            <PanelBody>
                <div ref={gridRef} style={{ display: 'grid', gridTemplateColumns: `repeat(${columns}, 1fr)`, gap: 8 }}>
                    {Array.from({ length: 16 }, (_, i) => <RegisterCell key={i} index={i} mode={mode}/>)}
                </div>
            </PanelBody>
        </PanelFrame>
    );
}

function RegisterCell(props: { index: number, mode: ByteMode }) {
    const label = `R${props.index}` as RegisterName;
    const { machine, updateRegister, changedRegisters } = useMachineStore();
    const { accentColor } = useThemeStore();

    const storedValue = formatRegister(props.mode, machine.registers[label]);
    const [text, setText] = useState(storedValue);
    const [focused, setFocused] = useState(false);

    // While the field is focused, keep whatever the user is typing verbatim instead of
    // re-formatting on every render - that re-formatting is what previously reset the cursor
    // to the end and made it impossible to edit anywhere but the last digit. Once the user
    // leaves the field (or the register changes elsewhere, or the display mode changes),
    // resync to the canonical formatted value.
    useEffect(() => {
        if (!focused) setText(storedValue);
    }, [storedValue, focused]);

    const onChange = (evt: ChangeEvent<HTMLInputElement>) => {
        let raw = evt.target.value;
        if (raw.length > REGISTER_MODE_MAXLEN[props.mode]) return;

        let value: number;
        if (props.mode === 'hex') {
            raw = raw.toUpperCase();
            if (!/^[0-9A-F]*$/.test(raw)) return;
            value = raw.length ? parseInt(raw, 16) : 0;
        } else if (props.mode === 'dec') {
            // Signed range now that DEC mode displays/edits the signed interpretation - a leading
            // "-" alone (mid-typing the smallest value) is allowed through as 0 for the moment,
            // same as how an empty string is already treated elsewhere in this function.
            if (!/^-?[0-9]*$/.test(raw)) return;
            const parsed = (raw.length && raw !== '-') ? parseInt(raw, 10) : 0;
            if (parsed > 0x7FFFFFFF || parsed < -0x80000000) return;
            value = parsed;
        } else if (props.mode === 'bin') {
            if (!/^[01]*$/.test(raw)) return;
            value = raw.length ? parseInt(raw, 2) : 0;
        } else {
            value = 0;
            for (let i = 0; i < 4; i++) {
                value = value * 256 + (i < raw.length ? asciiToEbcdic(raw.charCodeAt(i)) : 0);
            }
        }

        setText(raw);
        updateRegister(props.index, value);
    };

    const changed = changedRegisters.has(label);

    return (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, minWidth: 0, background: changed ? darkenHex(accentColor, 0.4) : PANEL_BG, border: BORDER, padding: '6px 10px', boxSizing: 'border-box' }}>
            <label htmlFor={label} style={{ flexShrink: 0, color: TEXT, fontFamily: MONO, fontSize: 12 }}>{label}</label>
            <input
                id={label}
                name={label}
                value={text}
                onChange={onChange}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                style={{ flex: '1 1 auto', minWidth: 0, background: 'transparent', border: 'none', color: 'white', fontFamily: MONO, fontSize: 12, textAlign: 'right' }}
            />
        </div>
    );
}

const FIELDS_MODES: readonly ByteMode[] = ['hex', 'dec', 'bin'];

function FieldsPanel() {
    const { machine } = useMachineStore();
    const [tab, setTab] = useState<'JSON' | 'FIELDS' | 'EQUATES'>('FIELDS');
    const [mode, setMode] = useState<ByteMode>('hex');

    return (
        <PanelFrame>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', rowGap: 6, padding: '6px 8px', background: PANEL_BG, borderBottom: BORDER, flexShrink: 0 }}>
                <div style={{ display: 'flex', gap: 16 }}>
                    <TabButton label="Fields" active={tab === 'FIELDS'} onClick={() => setTab('FIELDS')}/>
                    <TabButton label="Equates" active={tab === 'EQUATES'} onClick={() => setTab('EQUATES')}/>
                    <TabButton label="JSON" active={tab === 'JSON'} onClick={() => setTab('JSON')}/>
                </div>
                {tab === 'FIELDS' && <ByteModeToggle mode={mode} onChange={setMode} modes={FIELDS_MODES}/>}
            </div>
            <PanelBody noPadding={tab === 'FIELDS'}>
                {tab === 'JSON'
                    ? <pre style={{ margin: 0, color: 'white', fontFamily: MONO, fontSize: 12, whiteSpace: 'pre-wrap' }}>{JSON.stringify(machine.dsectParsed, null, 2)}</pre>
                    : tab === 'EQUATES'
                    ? <EquatesTable/>
                    : <FieldsTable mode={mode}/>
                }
            </PanelBody>
        </PanelFrame>
    );
}

// Symbol table combining plain `NAME EQU <number>` lines (see CsectParser's buildEquates) with
// DSECT-internal EQUs like `DSA_LEN EQU *-DSA` (see AsmViewProvider.interpret_code) - shown so
// users relying on register equates (`R1 EQU 1`, required now that a bare "R1" doesn't resolve to
// a register on its own) can confirm what actually got picked up.
function EquatesTable() {
    const { machine } = useMachineStore();
    const entries = Object.entries(machine.equates).sort(([nameA, a], [nameB, b]) => a - b || nameA.localeCompare(nameB));

    if (entries.length === 0) {
        return <EmptyState text="No equates found"/>;
    }

    return (
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
                <tr>
                    <TableHeaderCell text="Name"/>
                    <TableHeaderCell text="Value"/>
                </tr>
                {entries.map(([name, value]) => (
                    <tr key={name}>
                        <td style={{ color: TEXT, fontFamily: MONO, fontSize: 12, padding: '4px 8px', border: BORDER }}>{name}</td>
                        <td style={{ color: TEXT, fontFamily: MONO, fontSize: 12, padding: '4px 8px', border: BORDER }}>{value}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

function FieldsTable(props: { mode: ByteMode }) {
    const { machine } = useMachineStore();
    const { accentTextColor } = useThemeStore();
    let mem = new Memory();
    mem.memory = machine.memory.memory;

    // Entry 0 of each group is its name/header record, so anything longer than that has real fields
    // to show. A group with none - the interpreter-provided register save area is one, being a bare
    // block with no declared layout - has nothing to contribute to a FIELDS view, and rendered as a
    // heading above an empty table. Indices are captured BEFORE filtering so the `DSECT N` fallback
    // label (used when a section was declared without a name) stays stable.
    const groups = machine.dsectParsed
        .map((dsect, dsectIdx) => ({ dsect, dsectIdx }))
        .filter(({ dsect }) => dsect.length > 1);

    if (groups.length === 0) return <EmptyState text="No fields defined"/>;

    return (
        <div style={{ padding: 8 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <tbody>
                    {groups.map(({ dsect, dsectIdx }) => (
                        <Fragment key={dsectIdx}>
                            <tr>
                                <td colSpan={5} style={{ position: 'sticky', top: 0, zIndex: 1, background: PANEL_BG, color: accentTextColor, fontFamily: UI_FONT, fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', padding: '4px 8px' }}>
                                    {dsect[0]?.Name || `DSECT ${dsectIdx + 1}`}
                                </td>
                            </tr>
                            <tr>
                                <TableHeaderCell text="Field"/>
                                <TableHeaderCell text="Type"/>
                                <TableHeaderCell text="Bytelen"/>
                                <TableHeaderCell text="Offset"/>
                                <TableHeaderCell text="Value"/>
                            </tr>
                            {dsect.slice(1).map((field, i) => <FieldsRow key={i} base={dsect[0].offset} field={field} mem={mem} mode={props.mode}/>)}
                        </Fragment>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

// Formats a Fullword/Halfword's raw value per the fields hex/dec/bin toggle - `bits` pads the
// binary form to the field's actual width (32 or 16).
function formatFieldNumber(mode: ByteMode, raw: bigint, bits: number): string {
    // A Fullword/Halfword conventionally holds a signed quantity in HLASM (that's the whole
    // point of "F" vs "XL4"/"CL4"), so DEC mode shows the signed interpretation at the field's
    // own width - a Fullword computed as -5 reads as "-5", not as 4294967291.
    if (mode === 'dec') return BigInt.asIntN(bits, raw).toString(10);
    if (mode === 'bin') return raw.toString(2).padStart(bits, '0');
    return raw.toString(16).toUpperCase();
}

function FieldsRow(props: { base: number, field: DSinterface, mem: Memory, mode: ByteMode }) {
    const { changedAddresses, changeSource } = useMachineStore();
    const { accentColor } = useThemeStore();
    let value = '';
    const type = props.field.DStype;
    const fieldAddress = props.base + props.field.offset;
    const fieldBytelength = type === 'Fullword' ? 4 : type === 'Halfword' ? 2 : props.field.bytelength;

    if (type === 'Fullword') {
        value = formatFieldNumber(props.mode, props.mem.readFullword(fieldAddress), 32);
    } else if (type === 'Halfword') {
        value = formatFieldNumber(props.mode, props.mem.readHalfword(fieldAddress), 16);
    } else if (type === 'Character Length') {
        const len = props.field.bytelength;
        for (let i = 0; i < len; i++) {
            const byte = Number(props.mem.readByte(fieldAddress + i));
            if (byte === 0) break; // 0x00 is unchanged by the EBCDIC codec, so this still works as a terminator
            value += String.fromCharCode(ebcdicToAscii(byte));
        }
    } else if (type === 'Packed') {
        const bytes: number[] = [];
        for (let i = 0; i < props.field.bytelength; i++) {
            bytes.push(Number(props.mem.readByte(fieldAddress + i)));
        }
        // HEX/BIN show the raw BCD bytes; only DEC decodes them as a signed value.
        if (props.mode === 'hex') {
            value = bytes.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join('');
        } else if (props.mode === 'bin') {
            value = bytes.map(b => b.toString(2).padStart(8, '0')).join('');
        } else {
            try {
                value = unpackDecimal(bytes).toString(10);
            } catch {
                value = '?'; // malformed packed data (bad digit or sign nibble)
            }
        }
    } else {
        return null;
    }

    // Highlight this field's value if ANY byte backing it changed on the last instruction -
    // matches the granularity Memory highlights at (per-byte), just rolled up to the field level.
    // Not, though, if editing THIS panel is what caused it - Fields and Memory both read/write
    // the same underlying bytes, so an edit here always "changes memory" too, but there's no
    // point highlighting the exact field the user just typed into themselves.
    let changed = false;
    if (changeSource !== 'fields-panel') {
        for (let i = 0; i < fieldBytelength; i++) {
            if (changedAddresses.has(fieldAddress + i)) { changed = true; break; }
        }
    }

    let offsetDisplay: ReactNode;
    if (props.mode === 'dec') offsetDisplay = String(props.field.offset);
    else if (props.mode === 'bin') offsetDisplay = props.field.offset.toString(2);
    else offsetDisplay = <><span style={{ color: DIM }}>0x</span>{props.field.offset.toString(16).toUpperCase()}</>;

    return (
        <tr>
            <td style={{ color: TEXT, fontFamily: MONO, fontSize: 12, padding: '4px 8px', border: BORDER }}>{props.field.Name || '*FILLER*'}</td>
            <td style={{ color: TEXT, fontFamily: MONO, fontSize: 12, padding: '4px 8px', border: BORDER }}>{props.field.DStype}</td>
            <td style={{ color: TEXT, fontFamily: MONO, fontSize: 12, padding: '4px 8px', border: BORDER }}>{props.field.bytelength ?? 'N/A'}</td>
            <td style={{ color: TEXT, fontFamily: MONO, fontSize: 12, padding: '4px 8px', border: BORDER }}>{offsetDisplay}</td>
            <td style={{ padding: 2, border: BORDER, boxSizing: 'border-box', background: changed ? darkenHex(accentColor, 0.4) : undefined }}>
                <FieldsValueCell address={props.base + props.field.offset} dstype={type} bytelength={props.field.bytelength} value={value} mode={props.mode}/>
            </td>
        </tr>
    );
}

function FieldsValueCell(props: { address: number, dstype: string, bytelength: number, value: string, mode: ByteMode }) {
    const { setFieldValue } = useMachineStore();
    // Fullword/Halfword are the only types this hex/dec/bin toggle applies to - Character
    // Length is always free text, unaffected by it.
    const isNumericType = props.dstype === 'Fullword' || props.dstype === 'Halfword';
    const isPackedType = props.dstype === 'Packed';
    const bits = props.dstype === 'Fullword' ? 32 : 16;
    const maxValue = props.dstype === 'Fullword' ? 0xFFFFFFFF : 0xFFFF;
    // DEC mode edits the SIGNED interpretation (a Fullword/Halfword conventionally holds a signed
    // quantity in HLASM) - these are that type's signed range, used both to size the input and
    // to validate what gets typed into it.
    const minSigned = props.dstype === 'Fullword' ? -0x80000000 : -0x8000;
    const maxSigned = props.dstype === 'Fullword' ? 0x7FFFFFFF : 0x7FFF;
    // Packed DEC: bytelength*2 fits its (bytelength*2 - 1) digits plus a sign char. HEX/BIN: raw
    // byte width (bytelength*2 hex digits, or bytelength*8 bits).
    const maxLen = isPackedType
        ? (props.mode === 'bin' ? props.bytelength * 8 : props.bytelength * 2)
        : !isNumericType
        ? props.bytelength
        : props.mode === 'dec' ? Math.max(String(minSigned).length, String(maxSigned).length)
        : props.mode === 'bin' ? bits
        : bits / 4;

    const [text, setText] = useState(props.value);
    const [focused, setFocused] = useState(false);

    // Same edit-anywhere-without-reverting fix as RegisterCell/MemoryByteCell: keep whatever's
    // typed verbatim while focused, and only resync to the freshly-read value on blur, when it
    // changes elsewhere (Run/Step/Clear), or when the display mode itself changes.
    useEffect(() => {
        if (!focused) setText(props.value);
    }, [props.value, focused]);

    const onChange = (evt: ChangeEvent<HTMLInputElement>) => {
        let raw = evt.target.value;
        if (raw.length > maxLen) return;

        if (isPackedType) {
            // setFieldValue always expects hex bytes to write - DEC goes through packDecimal
            // first, since a signed value's BCD layout isn't just its binary encoding.
            let packedHex: string;
            if (props.mode === 'dec') {
                // A lone leading "-" is let through (mid-typing the smallest value) as 0.
                if (!/^-?[0-9]*$/.test(raw)) return;
                const parsed = (raw.length && raw !== '-') ? BigInt(raw) : 0n;
                packedHex = packDecimal(parsed, props.bytelength).bytes
                    .map(b => b.toString(16).toUpperCase().padStart(2, '0')).join('');
            } else if (props.mode === 'bin') {
                if (!/^[01]*$/.test(raw)) return;
                packedHex = raw.length ? BigInt('0b' + raw).toString(16).toUpperCase() : '';
            } else {
                raw = raw.toUpperCase();
                if (!/^[0-9A-F]*$/.test(raw)) return;
                packedHex = raw;
            }
            setText(raw);
            setFieldValue(props.address, props.dstype, props.bytelength, packedHex);
            return;
        }

        if (!isNumericType) {
            setText(raw);
            setFieldValue(props.address, props.dstype, props.bytelength, raw);
            return;
        }

        // setFieldValue always expects hex (see MachineStore.ts), so dec/bin input gets
        // converted to hex here before being sent, same as MemoryByteCell/RegisterCell do for
        // their own non-hex display modes.
        let hexRaw: string;
        if (props.mode === 'dec') {
            // A leading "-" alone (mid-typing the smallest value) is let through as 0 for now,
            // same as an empty string already is below.
            if (!/^-?[0-9]*$/.test(raw)) return;
            const parsed = (raw.length && raw !== '-') ? parseInt(raw, 10) : 0;
            if (parsed > maxSigned || parsed < minSigned) return;
            // Converts the signed value to its unsigned bit pattern before handing it off as hex -
            // setFieldValue writes raw bytes, it has no notion of "this hex string is negative".
            hexRaw = BigInt.asUintN(bits, BigInt(parsed)).toString(16);
        } else if (props.mode === 'bin') {
            if (!/^[01]*$/.test(raw)) return;
            hexRaw = raw.length ? parseInt(raw, 2).toString(16) : '';
        } else {
            raw = raw.toUpperCase();
            if (!/^[0-9A-F]*$/.test(raw)) return;
            hexRaw = raw;
        }

        setText(raw);
        setFieldValue(props.address, props.dstype, props.bytelength, hexRaw);
    };

    return (
        <div style={{ display: 'flex', alignItems: 'center' }}>
            {(isNumericType || isPackedType) && props.mode === 'hex' && <span style={{ color: DIM, fontFamily: MONO, fontSize: 12, paddingLeft: 4 }}>0x</span>}
            <input
                value={text}
                onChange={onChange}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                style={{ width: '100%', minWidth: 0, boxSizing: 'border-box', background: 'transparent', border: 'none', color: 'white', fontFamily: MONO, fontSize: 12 }}
            />
        </div>

    );
}

// Shared with the memory-gap spacer below, so the fullword divider reads as one continuous
// marker flanking the gap on both sides rather than just trailing off on its left edge.
const FULLWORD_BORDER = '2px solid #6b6b6b';

// Each memory row is 16 bytes starting at a 4-byte-aligned address (DSECTs are always
// allocated on 4-byte boundaries - see Memory.allocateMemory), so a byte's column index
// within its row lines up exactly with true fullword/halfword alignment. This marks the
// right edge of every halfword (2 bytes) and, more prominently, every fullword (4 bytes).
function byteGroupBorder(col: number): string {
    if (col % 4 === 3) return FULLWORD_BORDER;
    if (col % 2 === 1) return '1px solid #8a8a8a';
    return BORDER;
}

const BYTE_MODES = ['hex', 'dec', 'bin', 'ascii'] as const;
type ByteMode = typeof BYTE_MODES[number];
const BYTE_MODE_LABELS: Record<ByteMode, string> = { hex: 'HEX', dec: 'DEC', bin: 'BIN', ascii: 'CHR' };
const BYTE_MODE_MAXLEN: Record<ByteMode, number> = { hex: 2, dec: 3, bin: 8, ascii: 1 };

function formatByte(mode: ByteMode, value: number): string {
    switch (mode) {
        case 'hex': return value.toString(16).toUpperCase().padStart(2, '0');
        case 'dec': return value.toString(10).padStart(3, '0');
        case 'bin': return value.toString(2).padStart(8, '0');
        case 'ascii': {
            const ascii = ebcdicToAscii(value);
            return (ascii >= 32 && ascii <= 126) ? String.fromCharCode(ascii) : '.';
        }
    }
}

function ByteModeToggle(props: { mode: ByteMode, onChange: (mode: ByteMode) => void, modes?: readonly ByteMode[] }) {
    const { accentTextColor } = useThemeStore();
    const modes = props.modes ?? BYTE_MODES;
    return (
        <div style={{ display: 'flex', gap: 2 }}>
            {modes.map(m => (
                <button
                    key={m}
                    onClick={() => props.onChange(m)}
                    style={{
                        background: props.mode === m ? '#333333' : 'transparent',
                        color: props.mode === m ? accentTextColor : DIM,
                        border: BORDER,
                        borderRadius: 2,
                        padding: '2px 6px',
                        fontSize: 10,
                        fontFamily: UI_FONT,
                        cursor: 'pointer',
                    }}
                >{BYTE_MODE_LABELS[m]}</button>
            ))}
        </div>
    );
}

// Bytes-per-row steps the memory grid can switch between, and the table's minimum width at
// each step: the fixed 70px address column (MEMORY_ADDRESS_COL_WIDTH) plus ~23px per byte
// column, so each step keeps roughly the same per-column width as the others.
const MEMORY_ADDRESS_COL_WIDTH = 70;
const MEMORY_ROW_STEPS = [32, 16, 8, 4, 2] as const;
// Width of the blank spacer column dropped in after every completed fullword (except the last
// one in a row), approximating the look of a classic hex-dump listing.
const MEMORY_GROUP_GAP = 8;
// How many such gaps a row of this many bytes needs - one after every 4 bytes except the final
// group, which butts up against the row's own edge with nothing to separate from.
function fullwordGapsInRow(bytesPerRow: number): number {
    return Math.floor((bytesPerRow - 1) / 4);
}

// Splits a row into its fullword-sized (or smaller, for the last partial one) groups - e.g. 16
// bytes -> [4, 4, 4, 4], 2 bytes -> [2]. Used to build the header row with the same per-group +
// spacer structure as the body: table-layout:fixed only reads column widths from a table's FIRST
// row, so a single header cell spanning every column (spacers included) would have no way to
// tell the browser the spacer columns should be narrow - each needs its own <th> with an actual
// width, sized the same way the body's spacer <td>s are.
function memoryColumnGroups(bytesPerRow: number): number[] {
    const groups: number[] = [];
    for (let remaining = bytesPerRow; remaining > 0; remaining -= 4) {
        groups.push(Math.min(4, remaining));
    }
    return groups;
}
const MEMORY_ROW_MIN_WIDTH: Record<number, number> = {
    2: 115 + fullwordGapsInRow(2) * MEMORY_GROUP_GAP,
    4: 165 + fullwordGapsInRow(4) * MEMORY_GROUP_GAP,
    8: 255 + fullwordGapsInRow(8) * MEMORY_GROUP_GAP,
    16: 440 + fullwordGapsInRow(16) * MEMORY_GROUP_GAP,
    32: 810 + fullwordGapsInRow(32) * MEMORY_GROUP_GAP,
};

function MemoryPanel(props: { onHeaderMinWidthChange?: (width: number) => void }) {
    const { machine, changedAddresses, changeSource } = useMachineStore();
    const { accentColor } = useThemeStore();
    const memory = machine.memory.memory;
    // Each CSECT's own block (its code plus its declared storage and literal pool) is presented by
    // the Code panel's Object tab instead, laid out statement by statement - showing it here too,
    // as an unexplained hex block among the DSECTs, was more confusing than useful.
    const csectBlockAddresses = new Set(machine.csects.map(csect => csect.loadAddress));
    const addresses = Object.keys(memory).filter(addr => !csectBlockAddresses.has(Number(addr)));
    const [page, setPage] = useState<string>('');
    const [mode, setMode] = useState<ByteMode>('hex');
    const containerRef = useRef<HTMLDivElement>(null);
    const [bytesPerRow, setBytesPerRow] = useState<number>(16);
    // Set whenever a change elsewhere (Run/Step, or a Fields-panel edit) lands somewhere this
    // panel should jump to - drives both the DSECT dropdown switch and the row scroll below.
    // Kept as the raw address (not a precomputed row index) so it stays correct across
    // bytesPerRow's own responsive changes, which the effect that computes it doesn't depend on.
    const [scrollToAddress, setScrollToAddress] = useState<number | null>(null);

    // Measures the space actually available for the table (not the table itself, which would
    // create a feedback loop) so it can switch from 16 to 32 bytes per row once there's enough
    // room, instead of staying fixed at 16 and going needlessly wide/narrow.
    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;

        const observer = new ResizeObserver(entries => {
            const width = entries[0].contentRect.width;
            const fit = MEMORY_ROW_STEPS.find(n => width >= MEMORY_ROW_MIN_WIDTH[n]);
            setBytesPerRow(fit ?? 2);
        });
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    // dsectParsed[i][0] is each DSECT's own header entry - its `offset` is the base address
    // that entire DSECT was allocated at (see allocateMemory in AsmViewProvider), and its
    // `Name` is the DSECT's name, so this maps each memory block back to the DSECT it holds.
    const dsectNameByAddress = new Map<number, string>();
    machine.dsectParsed.forEach(dsect => {
        if (dsect[0]) dsectNameByAddress.set(dsect[0].offset, dsect[0].Name);
    });
    const activePage = addresses.includes(page) ? page : addresses[0];
    const toDisplay = activePage ? memory[parseInt(activePage, 10)] : [];

    // A change elsewhere (Run/Step, or an edit made through the Fields panel) should bring
    // whatever block it landed in into view here automatically, rather than leaving the view
    // sitting on whatever DSECT happened to be shown before - e.g. a write into DSA shouldn't
    // require manually finding and selecting DSA from the dropdown first. Skipped when THIS
    // panel is what caused the change (same convention the highlighting below already uses) -
    // jumping the view while the user is mid-edit here would fight them.
    useEffect(() => {
        if (changeSource === 'memory-panel' || changedAddresses.size === 0) return;
        // Insertion order matches write order (see MachineStore's Set construction from the
        // backend's own touched-address list) - the first one is as good a representative as
        // any when a single instruction touches several bytes at once (e.g. STM).
        const changedAddr = changedAddresses.values().next().value as number;
        const blockBase = addresses.map(Number).find(base => changedAddr >= base && changedAddr < base + memory[base].length);
        if (blockBase === undefined) return;
        setPage(String(blockBase));
        setScrollToAddress(changedAddr);
    }, [changedAddresses, changeSource]);

    const changedRowRef = useRef<HTMLTableRowElement>(null);
    useEffect(() => {
        const row = changedRowRef.current;
        // The actual scrolling container is PanelBody's own div (containerRef's direct parent,
        // set to overflow:'auto') - scrollIntoView() isn't used here because it walks the WHOLE
        // ancestor chain looking for scrollable containers, and can nudge outer ones by a stray
        // pixel even when they have no visible scrollbar (overflow:hidden is still a valid
        // programmatic scroll target) - visible as the whole webview jittering on every scroll.
        // Computing the offset directly against just this one container avoids that entirely.
        const container = containerRef.current?.parentElement;
        if (!row || !container) return;
        const rowRect = row.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect();
        const rowTopWithinContainer = rowRect.top - containerRect.top + container.scrollTop;
        container.scrollTop = rowTopWithinContainer - (container.clientHeight - rowRect.height) / 2;
    }, [scrollToAddress, activePage]);
    // Recomputed from bytesPerRow every render (not stored alongside scrollToAddress) so a
    // responsive column-count change doesn't leave it pointing at a stale row.
    const scrollToRowIdx = scrollToAddress !== null && activePage && Number(activePage) <= scrollToAddress
        ? Math.floor((scrollToAddress - Number(activePage)) / bytesPerRow)
        : null;

    const rows: number[][] = [];
    for (let i = 0; i < toDisplay.length; i++) {
        const rowIdx = Math.floor(i / bytesPerRow);
        if (!rows[rowIdx]) rows[rowIdx] = [];
        rows[rowIdx].push(toDisplay[i]);
    }

    // Only the "Memory" label + DSECT dropdown should be prevented from ever wrapping - the
    // mode toggle buttons are fine dropping to their own line when space is tight.
    const dsectGroup = (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <PanelLabel text="Memory"/>
            {addresses.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {/* "BLOCK" rather than "DSECT" because the list isn't only DSECTs - the
                        interpreter-provided register save area is in here too. Each CSECT's own
                        block lives in the Code panel's Object tab instead. */}
                    <span style={{ color: DIM, fontSize: 11, fontFamily: UI_FONT, textTransform: 'uppercase' }}>BLOCK:</span>
                    <select
                        value={activePage}
                        onChange={(evt) => setPage(evt.target.value)}
                        style={{ background: PANEL_BG, color: 'white', border: BORDER, fontSize: 11, fontFamily: MONO }}
                    >
                        {addresses.map(addr => {
                            const name = dsectNameByAddress.get(parseInt(addr, 10));
                            return <option key={addr} value={addr}>{name || `0x${parseInt(addr).toString(16).toUpperCase()}`}</option>;
                        })}
                    </select>
                </div>
            )}
        </div>
    );

    // Measures how wide just the DSECT group needs to be to fit on one line, unwrapped, so the
    // parent (RunScreen) can stop the column divider from ever dragging the panel narrower than
    // that - an actual measurement of the real rendered content (DSECT name/count) rather than a
    // guessed constant, since it varies with what's loaded. The mode toggle is deliberately left
    // out of this measurement since it's fine for it to wrap to its own line.
    const measureRef = useRef<HTMLDivElement>(null);
    // Only the DSECT names/count actually affect this group's width - re-measuring (which forces
    // a synchronous layout reflow) on every render would add needless overhead during a fast Run
    // loop, where machine.memory updates every step.
    const dsectKey = addresses.map(a => dsectNameByAddress.get(parseInt(a, 10)) ?? a).join('|');
    useEffect(() => {
        const el = measureRef.current;
        if (!el || !props.onHeaderMinWidthChange) return;
        props.onHeaderMinWidthChange(el.getBoundingClientRect().width);
    }, [dsectKey]);

    return (
        <PanelFrame>
            <div
                ref={measureRef}
                style={{ position: 'fixed', top: -9999, left: -9999, visibility: 'hidden', pointerEvents: 'none', display: 'flex', alignItems: 'center', whiteSpace: 'nowrap', width: 'max-content', padding: '6px 8px' }}
            >
                {dsectGroup}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', rowGap: 6, padding: '6px 8px', background: PANEL_BG, borderBottom: BORDER, flexShrink: 0 }}>
                {dsectGroup}
                <ByteModeToggle mode={mode} onChange={setMode}/>
            </div>
            <PanelBody>
                <div ref={containerRef} style={{ width: '100%' }}>
                    {rows.length === 0
                        ? <EmptyState text="No memory allocated"/>
                        : (
                            <table style={{ width: '100%', minWidth: MEMORY_ROW_MIN_WIDTH[bytesPerRow], tableLayout: 'fixed', borderCollapse: 'collapse' }}>
                                <tbody>
                                    <tr>
                                        <th style={{ width: MEMORY_ADDRESS_COL_WIDTH, textAlign: 'left', color: 'white', fontFamily: UI_FONT, fontSize: 12, fontWeight: 700, padding: '4px 8px', background: TABLE_HEADER_BG, border: BORDER }}>Address</th>
                                        {memoryColumnGroups(bytesPerRow).map((groupSize, gi, groups) => (
                                            <Fragment key={gi}>
                                                <th colSpan={groupSize} style={{ textAlign: 'left', color: 'white', fontFamily: UI_FONT, fontSize: 12, fontWeight: 700, padding: '4px 8px', background: TABLE_HEADER_BG, border: BORDER, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                    {gi === 0 ? 'Content' : null}
                                                </th>
                                                {/* Plain border here, not the flanking FULLWORD_BORDER the body spacer gets below -
                                                    with border-collapse, that thicker border rendered inconsistently against this
                                                    empty header cell's different height, sticking up above the header bar. */}
                                                {gi < groups.length - 1 && <th style={{ width: MEMORY_GROUP_GAP, padding: 0, background: TABLE_HEADER_BG, border: BORDER }}/>}
                                            </Fragment>
                                        ))}
                                    </tr>
                                    {rows.map((row, i) => {
                                        const addr = parseInt(activePage, 10) + bytesPerRow * i;
                                        return (
                                            <tr key={i} ref={i === scrollToRowIdx ? changedRowRef : undefined}>
                                                <th style={{ textAlign: 'left', color: 'white', fontFamily: MONO, fontSize: 12, fontWeight: 400, padding: '4px 8px', border: BORDER, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                    0x{addr.toString(16).toUpperCase()}
                                                </th>
                                                {row.map((val, col) => {
                                                    const idx = i * bytesPerRow + col;
                                                    // Not highlighted if editing THIS panel is what caused it - Memory and Fields
                                                    // both read/write the same underlying bytes, so an edit here always
                                                    // "changes a field" too, but there's no point highlighting the exact byte
                                                    // the user just typed into themselves.
                                                    const changed = changeSource !== 'memory-panel' && changedAddresses.has(Number(activePage) + idx);
                                                    // A blank spacer column after every completed fullword (except the
                                                    // row's last one, which has nothing after it to separate from)
                                                    // approximates the gaps in a classic hex-dump listing.
                                                    const endsFullword = col % 4 === 3 && col !== row.length - 1;
                                                    return (
                                                        <Fragment key={col}>
                                                            <td style={{ padding: 2, border: BORDER, borderRight: byteGroupBorder(col), boxSizing: 'border-box', background: changed ? darkenHex(accentColor, 0.4) : undefined }}>
                                                                <MemoryByteCell page={Number(activePage)} idx={idx} value={val} mode={mode}/>
                                                            </td>
                                                            {endsFullword && <td style={{ width: MEMORY_GROUP_GAP, padding: 0, border: 'none', borderRight: FULLWORD_BORDER }}/>}
                                                        </Fragment>
                                                    );
                                                })}
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        )
                    }
                </div>
            </PanelBody>
        </PanelFrame>
    );
}

function MemoryByteCell(props: { page: number, idx: number, value: number, mode: ByteMode }) {
    const { setMem } = useMachineStore();

    const storedValue = formatByte(props.mode, props.value);
    const [text, setText] = useState(storedValue);
    const [focused, setFocused] = useState(false);

    // Same fix as RegisterCell: keep whatever's typed verbatim while focused instead of
    // re-formatting on every render, which would otherwise reset the cursor to the end.
    // Resync to the canonical formatted value on blur, when the byte changes elsewhere
    // (Run/Step/Clear), or when the display mode itself changes.
    useEffect(() => {
        if (!focused) setText(storedValue);
    }, [storedValue, focused]);

    const onChange = (evt: ChangeEvent<HTMLInputElement>) => {
        let raw = evt.target.value;
        if (raw.length > BYTE_MODE_MAXLEN[props.mode]) return;

        let byteValue: number;
        if (props.mode === 'hex') {
            raw = raw.toUpperCase();
            if (!/^[0-9A-F]*$/.test(raw)) return;
            byteValue = raw.length ? parseInt(raw, 16) : 0;
        } else if (props.mode === 'dec') {
            if (!/^[0-9]*$/.test(raw)) return;
            if (raw.length && parseInt(raw, 10) > 255) return;
            byteValue = raw.length ? parseInt(raw, 10) : 0;
        } else if (props.mode === 'bin') {
            if (!/^[01]*$/.test(raw)) return;
            byteValue = raw.length ? parseInt(raw, 2) : 0;
        } else {
            byteValue = raw.length ? asciiToEbcdic(raw.charCodeAt(0)) : 0;
        }

        setText(raw);
        setMem(props.page, props.idx, byteValue.toString(16));
    };

    return (
        <input
            value={text}
            onChange={onChange}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={{ width: '100%', minWidth: 0, boxSizing: 'border-box', background: 'transparent', border: 'none', color: 'white', fontFamily: MONO, fontSize: 12, textAlign: 'center' }}
        />
    );
}

function PanelFrame(props: { children: ReactNode }) {
    return (
        <div style={{ height: '100%', width: '100%', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0, border: BORDER, overflow: 'hidden', background: PANEL_BG }}>
            {props.children}
        </div>
    );
}

function PanelHeader(props: { children: ReactNode }) {
    return (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, rowGap: 6, padding: '6px 8px', background: PANEL_BG, borderBottom: BORDER, flexShrink: 0 }}>
            {props.children}
        </div>
    );
}

// noPadding drops the padding from THIS element (the actual scrolling container) - needed by
// FieldsTable's sticky DSECT headers, which stick relative to their nearest scrolling ancestor's
// own padding box. With padding here, a `position: sticky; top: 0` child still leaves a persistent
// gap above it (a well-known CSS quirk, not fixable by styling the sticky child itself), through
// which scrolled-past content stays visible. The caller re-applies the same 8px via a plain,
// non-scrolling inner wrapper instead, which sticky positioning correctly ignores.
function PanelBody(props: { children: ReactNode, noPadding?: boolean }) {
    return <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', padding: props.noPadding ? 0 : 8 }}>{props.children}</div>;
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
    const { accentColor } = useThemeStore();
    return (
        <div
            onClick={props.onClick}
            style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer', color: props.active ? 'white' : DIM, fontSize: 12, fontFamily: UI_FONT, textTransform: 'uppercase' }}
        >
            {props.label}
            {props.dot && <span style={{ width: 6, height: 6, borderRadius: '50%', background: accentColor }}/>}
        </div>
    );
}

function TableHeaderCell(props: { text: string }) {
    return <th style={{ textAlign: 'left', color: 'white', fontFamily: UI_FONT, fontSize: 12, fontWeight: 700, padding: '4px 8px', background: TABLE_HEADER_BG, border: BORDER }}>{props.text}</th>;
}

function EmptyState(props: { text: string }) {
    return <div style={{ color: DIM, fontFamily: UI_FONT, fontSize: 12 }}>{props.text}</div>;
}

// A "target" names a `data-tour="..."` attribute placed on the element the step should spotlight;
// omitting it (the last step) just shows a plain centered callout with no cutout.
interface TourStep { target?: string, title: string, body: string }

const TOUR_STEPS: TourStep[] = [
    { target: 'controls', title: 'Run Controls', body: 'Run executes the loaded program continuously, turning into a red Stop button while running - click it again to pause mid-run. Step executes a single instruction at a time, and Step Back undoes the last instruction (from either Step or Run), restoring registers, memory, and the PSW to how they were right before it ran. Clear resets the registers, memory, and loaded code back to empty.' },
    { target: 'feedback', title: 'Feedback', body: 'Found a bug, or have an idea for a feature? Click here to fill in a title and description (screenshots can be pasted or dragged in) - it opens your email client with everything pre-filled and ready to send.' },
    { target: 'psw', title: 'Program Status Word', body: 'The index of the next instruction that will execute within the loaded code. Watch it advance as you Step or Run.' },
    { target: 'code', title: 'Code / WTO', body: 'The Code tab always shows the entire module - whatever you highlighted before loading (or the whole file, if nothing was selected) appears in color, everything else grayed out. A branch can still run code outside that highlighted area (e.g. a subroutine elsewhere in the same CSECT, or even another CSECT) - any line actually executed lights up and stays colored too, wherever it is. It auto-scrolls to and highlights the instruction currently queued to run. If the module has more than one CSECT, a dropdown appears here to switch which one is shown - switching (by hand, or automatically when the program itself branches into another CSECT) re-establishes that CSECT’s own addressing without touching registers or memory. Click on or to the left of a line number to set a breakpoint (shown as a colored dot) - Run will stop right before executing that line. Switch to the WTO tab to see program output - a small dot appears on the tab when there’s new output you haven’t looked at yet.' },
    { target: 'registers', title: 'Registers', body: 'The current value of every general-purpose register. Click a value to edit it directly, and use the HEX / DEC / BIN / CHR buttons to change how values are displayed. A register lights up in the accent color right after an instruction writes to it - even if the value didn’t actually change - until the next instruction runs.' },
    { target: 'fields', title: 'Fields', body: 'Every field from each loaded DSECT, grouped by DSECT name, with its type, byte length, offset, and current value - values are editable here too, and a field highlights the same way Registers/Memory do right after it’s written. Switch to the Equates tab to see the symbol table built from EQU lines (this is what lets a register operand be written as a name or plain number instead of R0-R15), or JSON for the raw parsed structure.' },
    { target: 'memory', title: 'Memory', body: 'The raw bytes backing the selected DSECT. Use the dropdown to switch which DSECT you’re viewing, edit any byte directly, and use the HEX / DEC / BIN / CHR buttons to change the display mode (character data is stored as EBCDIC and only converted to plain text for CHR display). Thicker dividers, with a small gap after each fullword, mark halfword and fullword boundaries - and like Registers/Fields, a byte highlights right after it’s written, whether or not its value actually changed.' },
    { title: 'Resizing Panels', body: 'Drag the thin divider between any two panels to resize them. Drag the spot where the vertical and horizontal dividers cross to resize all four panels together.' },
    { target: 'theme', title: 'Accent Color', body: 'Click the paintbrush to pick a different accent color for the UI - choose one of the presets, or use the color wheel for something custom.' },
];

const TOUR_CALLOUT_WIDTH = 320;
// Leaves an 8px margin on every edge - the callout (and, within it, the scrollable body text)
// must never actually reach the viewport's boundary.
const TOUR_VIEWPORT_MARGIN = 8;

function TutorialOverlay(props: { stepIndex: number, onNext: () => void, onPrev: () => void, onClose: () => void }) {
    const { accentColor, accentTextColor } = useThemeStore();
    const [rect, setRect] = useState<DOMRect | null>(null);
    const step = TOUR_STEPS[props.stepIndex];
    const calloutRef = useRef<HTMLDivElement>(null);
    const [calloutPos, setCalloutPos] = useState<{ left: number, top: number }>({ left: TOUR_VIEWPORT_MARGIN, top: TOUR_VIEWPORT_MARGIN });

    // Re-measures on a short interval (not just on window resize) so the spotlight tracks the
    // target even when a divider drag reflows the layout - that doesn't fire a resize event since
    // the viewport itself hasn't changed size.
    useEffect(() => {
        const measure = () => {
            if (!step.target) { setRect(null); return; }
            const el = document.querySelector(`[data-tour="${step.target}"]`);
            setRect(el ? el.getBoundingClientRect() : null);
        };
        measure();
        window.addEventListener('resize', measure);
        const id = window.setInterval(measure, 200);
        return () => { window.removeEventListener('resize', measure); window.clearInterval(id); };
    }, [step.target]);

    // Positions the callout from its own ACTUAL measured size (a fixed height guess falls apart
    // the moment a step's body text needs more room than assumed, pushing Skip/Back/Next off-
    // screen with no way to reach them) - runs synchronously before paint so there's no visible
    // jump from a wrong initial position. The body text itself also has its own max-height/scroll
    // below as a backstop, so even a viewport too short for the whole callout still leaves the
    // title and button row on screen.
    useLayoutEffect(() => {
        const el = calloutRef.current;
        if (!el) return;
        const { width, height } = el.getBoundingClientRect();
        let top: number;
        let left: number;
        if (rect) {
            const spaceBelow = window.innerHeight - rect.bottom;
            top = spaceBelow >= height + 12 ? rect.bottom + 12 : Math.max(TOUR_VIEWPORT_MARGIN, rect.top - height - 12);
            left = rect.left;
        } else {
            top = (window.innerHeight - height) / 2;
            left = (window.innerWidth - width) / 2;
        }
        // Final clamp - guarantees the whole callout stays fully on screen regardless of the
        // target's position or how tall this step's body text made it.
        top = Math.min(Math.max(TOUR_VIEWPORT_MARGIN, top), Math.max(TOUR_VIEWPORT_MARGIN, window.innerHeight - height - TOUR_VIEWPORT_MARGIN));
        left = Math.min(Math.max(TOUR_VIEWPORT_MARGIN, left), Math.max(TOUR_VIEWPORT_MARGIN, window.innerWidth - width - TOUR_VIEWPORT_MARGIN));
        setCalloutPos({ left, top });
    }, [rect, step, props.stepIndex]);

    const isLast = props.stepIndex === TOUR_STEPS.length - 1;

    return (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1000 }}>
            {rect ? (
                <div style={{
                    position: 'fixed',
                    left: rect.left - 6,
                    top: rect.top - 6,
                    width: rect.width + 12,
                    height: rect.height + 12,
                    borderRadius: 6,
                    border: `2px solid ${accentColor}`,
                    // The huge spread on this box-shadow is what dims everything outside the
                    // highlighted rectangle, without needing an SVG mask or a separate backdrop
                    // element with a cutout - the box itself stays fully transparent.
                    boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.65)',
                    pointerEvents: 'none',
                    zIndex: 1001,
                }}/>
            ) : (
                <div style={{ position: 'fixed', inset: 0, background: 'rgba(0, 0, 0, 0.65)', zIndex: 1000 }}/>
            )}

            <div ref={calloutRef} style={{
                position: 'fixed',
                left: calloutPos.left,
                top: calloutPos.top,
                width: TOUR_CALLOUT_WIDTH,
                maxWidth: `calc(100vw - ${TOUR_VIEWPORT_MARGIN * 2}px)`,
                maxHeight: `calc(100vh - ${TOUR_VIEWPORT_MARGIN * 2}px)`,
                display: 'flex',
                flexDirection: 'column',
                zIndex: 1002,
                background: PANEL_BG,
                border: `1px solid ${accentColor}`,
                borderRadius: 6,
                padding: 14,
                boxSizing: 'border-box',
                boxShadow: '0 8px 24px rgba(0, 0, 0, 0.5)',
                fontFamily: UI_FONT,
            }}>
                <div style={{ color: accentTextColor, fontSize: 13, fontWeight: 700, marginBottom: 6, flexShrink: 0 }}>{step.title}</div>
                <div style={{ color: TEXT, fontSize: 12, lineHeight: 1.5, marginBottom: 12, overflowY: 'auto', flex: '1 1 auto', minHeight: 0 }}>{step.body}</div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0 }}>
                    <span style={{ color: DIM, fontSize: 11 }}>{props.stepIndex + 1} / {TOUR_STEPS.length}</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                        <TourButton label="Skip" onClick={props.onClose}/>
                        {props.stepIndex > 0 && <TourButton label="Back" onClick={props.onPrev}/>}
                        <TourButton label={isLast ? 'Done' : 'Next'} onClick={isLast ? props.onClose : props.onNext} accent/>
                    </div>
                </div>
            </div>
        </div>
    );
}

function TourButton(props: { label: string, onClick: () => void, accent?: boolean }) {
    const { accentColor } = useThemeStore();
    // accentTextColor is just a lightened variant of the accent, meant for text ON a dark
    // background (like the PSW badge) - not contrast-checked against the accent color itself,
    // which is what this button's own background is when `accent` is set. getContrastColor picks
    // whichever of black/white actually reads against that specific color instead.
    const onAccentTextColor = getContrastColor(accentColor);
    return (
        <button
            onClick={props.onClick}
            style={{
                background: props.accent ? accentColor : 'transparent',
                color: props.accent ? onAccentTextColor : TEXT,
                border: props.accent ? `1px solid ${accentColor}` : BORDER,
                borderRadius: 4,
                padding: '4px 10px',
                fontSize: 12,
                fontFamily: UI_FONT,
                cursor: 'pointer',
            }}
        >
            {props.label}
        </button>
    );
}
