import * as vscode from 'vscode';
import IMachineState, { deserializeMachine, serializeMachine, getCurrentLineIdx, RegisterName, RegisterNames, RETURN_TO_CALLER_ADDRESS, UNNAMED_CSECT_LABEL, LinkageStackEntry } from './IMachineState';
import { dsect_parser } from './DsectParser';
import Memory, { IMemoryBank } from './Memory';
import { csectParser, computeCsectLayout } from './CsectParser';
import { encodeInstruction } from './Encode';
import { execute, resetExecutionState } from './execute';
import { DCinterface, DSinterface, Instruction } from "./ParserInterfaces";
import { off } from 'process';
import * as fs from 'fs';
import * as path from 'path';
import { datasets, DdMapping, DispMode, writeDcb } from './Datasets';
import { joinContinuations } from './IoMacros';
import { editorHighlight } from './execute';

// A fresh, all-zero register file, derived from RegisterNames so it can't drift out of sync with it.
function zeroRegisters(): { [R in RegisterName]: bigint } {
    return Object.fromEntries(RegisterNames.map(reg => [reg, 0n])) as { [R in RegisterName]: bigint };
}

// Everything a single instruction can actually mutate - enough to fully restore the machine to
// how it looked right before that instruction ran. Doesn't include parsedCode/dsectParsed/rawCode
// etc. since those only ever change on a fresh Load, never mid-execution.
interface MachineSnapshot {
    registers: { [R in RegisterName]: bigint };
    memory: IMemoryBank;
    psw: number;
    pswStored: number;
    conditionCode: number;
    wto: string;
    // Whatever was highlighted right before this instruction ran (i.e. what the instruction
    // BEFORE it touched) - restoring this on a Step Back shows the highlight state as it
    // genuinely looked at this point in history, instead of just going blank.
    touchedRegisters: RegisterName[];
    touchedAddresses: number[];
    // Change every step like psw does, so they need the same undo treatment - stepping back should
    // show where execution actually was, not where the undone instruction left off.
    wasInRange: boolean;
    lastHighlightedLine: number;
    // executedLines as of before the undone instruction, so stepping back past a line's first
    // execution un-highlights it again rather than leaving it marked forever.
    executedLines: number[];
    // BAKR pushes and PR pops during a run, so stepping back has to restore the stack too - or an
    // undone BAKR would leave its entry behind for a later PR to return through.
    linkageStack: LinkageStackEntry[];
    // Where each open dataset's read position and output had got to (see DatasetManager.snapshot).
    datasets: ReturnType<typeof datasets.snapshot>;
}

// Caps how many instructions "Step Back" can undo - mostly a safety net against unbounded memory
// growth if a buggy test program loops for a very long time under Run, not a limit anyone's
// likely to actually hit while debugging by hand.
const MAX_STEP_HISTORY = 1000;

// Where the DD tab's assignments live in the workspace state.
const DD_STATE_KEY = 'gait.ddMappings';

// Minimum gap between webview updates during a continuous Run. One per instruction floods the
// webview's message queue on a fast loop, so the extension finishes long before the webview drains
// the stale backlog and the UI looks like it's still running. runInterpreter still guarantees the
// true final state reaches the frontend, never a skipped one.
const RUN_UI_UPDATE_INTERVAL_MS = 50;

export default class AsmViewProvider implements vscode.WebviewViewProvider {

    public static readonly viewType = 'hlasmview';

    private _view?: vscode.WebviewView;
    machineState: IMachineState;
    private running: boolean;
    private loaded: boolean;
    // Source line numbers (matching codeLine.lineNum, via getCurrentLineIdx) the user has set a
    // breakpoint on. Kept in sync by the webview via 'set-breakpoints' - checked directly inside
    // the run loop below rather than round-tripping through the webview per instruction, since
    // execute() runs far faster than that round trip and would otherwise blow straight past
    // wherever the breakpoint was by the time a stop request came back.
    private breakpoints: Set<number>;
    // The line arrays behind each machineState.csects entry, cached at Load time so switchCsect can
    // re-run csectParser for whichever CSECT becomes active (re-establishing its USING
    // addressability) without re-reading the editor. These cover each CSECT's FULL body, so
    // USING/DSECT/equate resolution sees all of it; csectStartLine/displayStart/displayEnd are what
    // let interpret_code work out where execution starts and where its highlighted range ends.
    private discoveredCsects: { name: string, preCodeLines: string[], codeSegmentLines: string[], csectStartLine: number, csectEndLine: number, displayStart: number, displayEnd: number }[];
    // Registers WRITTEN by the most recently executed instruction, regardless of whether the
    // value actually ended up different (e.g. `LA R4,10` when R4 is already 10 still counts) -
    // reset before each instruction, populated via the Proxy set up in trackRegisterWrites, and
    // reported to the webview alongside the regular state update so it can highlight them.
    private touchedRegisters: Set<RegisterName>;
    // One snapshot per executed instruction (from either Step or Run), oldest first - "Step Back"
    // pops the most recent one and restores it. Reset on every fresh Load and on Clear.
    private stepHistory: MachineSnapshot[];

    // Wraps machine.registers in a Proxy that records every write into touchedRegisters. Must be
    // re-applied any time this.machineState.registers is replaced outright (deserializeMachine
    // hands back a brand new plain object each time), since the Proxy only covers the specific
    // object instance it wraps.
    private trackRegisterWrites() {
        const target = this.machineState.registers;
        const tracked = this.touchedRegisters;
        this.machineState.registers = new Proxy(target, {
            set(obj, prop, value) {
                tracked.add(prop as RegisterName);
                (obj as any)[prop] = value;
                return true;
            }
        });
    }

    private cloneMemoryBank(bank: IMemoryBank): IMemoryBank {
        const clone: IMemoryBank = {};
        for (const key of Object.keys(bank)) {
            clone[Number(key)] = [...bank[Number(key)]];
        }
        return clone;
    }

    // Captures everything an instruction could mutate, right before it runs - called before
    // touchedRegisters/memory.touched get cleared for that instruction, so the snapshot's touched
    // sets still hold what the PREVIOUS instruction touched (restored on a later Step Back).
    private pushHistory() {
        this.stepHistory.push({
            registers: { ...this.machineState.registers },
            memory: this.cloneMemoryBank(this.machineState.memory.memory),
            psw: this.machineState.psw,
            pswStored: this.machineState.pswStored,
            conditionCode: this.machineState.conditionCode,
            wto: this.machineState.wto,
            touchedRegisters: Array.from(this.touchedRegisters),
            touchedAddresses: Array.from(this.machineState.memory.touched),
            wasInRange: this.machineState.wasInRange,
            lastHighlightedLine: this.machineState.lastHighlightedLine,
            executedLines: [...this.machineState.executedLines],
            linkageStack: this.machineState.linkageStack.map(e => ({ returnAddress: e.returnAddress, registers: { ...e.registers } })),
            datasets: datasets.snapshot(),
        });
        if (this.stepHistory.length > MAX_STEP_HISTORY) {
            this.stepHistory.shift();
        }
    }

    // Restores a snapshot captured by pushHistory. Register writes go through the same Proxy a
    // forward Step/Run uses (assigning into the existing object, not replacing it), which would
    // normally mark them touched/highlighted - restoring the snapshot's own touched sets
    // afterward (in place, not by reassigning - the Proxy/Memory instance hold onto these exact
    // Set objects) overrides that with the highlight state that actually applied here.
    private restoreSnapshot(snapshot: MachineSnapshot) {
        for (const reg of RegisterNames) {
            this.machineState.registers[reg] = snapshot.registers[reg];
        }
        this.machineState.memory.memory = this.cloneMemoryBank(snapshot.memory);
        this.machineState.psw = snapshot.psw;
        this.machineState.pswStored = snapshot.pswStored;
        this.machineState.conditionCode = snapshot.conditionCode;
        this.machineState.wto = snapshot.wto;
        this.machineState.wasInRange = snapshot.wasInRange;
        this.machineState.lastHighlightedLine = snapshot.lastHighlightedLine;
        this.machineState.executedLines = snapshot.executedLines;
        this.machineState.linkageStack = snapshot.linkageStack.map(e => ({ returnAddress: e.returnAddress, registers: { ...e.registers } }));
        datasets.restore(snapshot.datasets);

        this.touchedRegisters.clear();
        for (const reg of snapshot.touchedRegisters) {
            this.touchedRegisters.add(reg);
        }
        this.machineState.memory.touched.clear();
        for (const addr of snapshot.touchedAddresses) {
            this.machineState.memory.touched.add(addr);
        }
    }

    // Handler for the "Step Back" button - pops and restores the last pushHistory snapshot, if
    // there is one.
    public runInterpreterSBSBack() {
        if (this.running) return;
        const snapshot = this.stepHistory.pop();
        if (!snapshot) return;
        this.restoreSnapshot(snapshot);
        this._view?.show?.(true);
        this.updateUI();
    }

    // DD name -> file assignments from the DD tab, kept per workspace.
    private ddMappings: DdMapping[] = [];

    constructor(private readonly _extensionUri: vscode.Uri, private readonly _state?: vscode.Memento) {
        this.ddMappings = this._state?.get<DdMapping[]>(DD_STATE_KEY) ?? [];
        this.syncDatasets();
        this.running = false;
        this.loaded = false;
        this.touchedRegisters = new Set();
        this.stepHistory = [];
        this.breakpoints = new Set();
        this.discoveredCsects = [];
        this.machineState = {
            registers: zeroRegisters(),
            psw: 0,
            initialPsw: 0,
            initialCsectIndex: 0,
            pswStored: 0,
            wto: '',
            rawCode: '',
            conditionCode: 0,
            memory: new Memory(),
            moduleText: '',
            parsedCode: [],
            csects: [],
            activeCsectIndex: 0,
            linkageStack: [],
            dsectParsed: [],
            DClist: [],
            LogoUri: "",
            hiStart: 0,
            hiEnd: 0,
            wasInRange: true,
            lastHighlightedLine: -1,
            executedLines: [],
            dcbs: [],
            equates: {},
            loadCount: 0,
        };
    }

    // Hands the DD assignments (and the folder relative paths resolve against) to the dataset
    // manager, which is what OPEN actually consults.
    private syncDatasets() {
        datasets.setBaseDir(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
        datasets.setMappings(this.ddMappings);
    }

    // Sends the DD tab what it shows: each assignment plus where it resolves to and whether that
    // file exists right now.
    private postDdState() {
        const baseDir = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
        this._view?.webview.postMessage({
            type: 'dd-state',
            baseDir,
            mappings: this.ddMappings.map(m => {
                const resolved = m.path ? datasets.resolvePath(m.path) : '';
                const exists = resolved !== '' && fs.existsSync(resolved);
                // Try to get file size and record count if file exists
                let fileSize: number | undefined;
                let recordCount: number | undefined;
                if (exists && fs.statSync(resolved).isFile()) {
                    try {
                        const stats = fs.statSync(resolved);
                        fileSize = stats.size;
                        // Try to count records if this is an output dataset (input files are already loaded)
                        const dcb = this.machineState.dcbs?.find(d => d.ddname === m.ddname);
                        if (dcb) {
                            // Count non-empty lines as records
                            const content = fs.readFileSync(resolved, 'latin1');
                            recordCount = content.split(/\r?\n/).filter(line => line.trim().length > 0).length;
                        }
                    } catch (e) {
                        // Ignore errors reading file metadata
                    }
                }
                return { ...m, resolved, exists, fileSize, recordCount };
            }),
        });
    }

    private async saveDdMappings(mappings: DdMapping[]) {
        // Warn about DD names longer than 8 characters
        for (const m of mappings) {
            const trimmed = m.ddname.trim();
            if (trimmed.length > 8) {
                console.warn(`DD name "${trimmed}" is longer than 8 characters - will be truncated to "${trimmed.toUpperCase().slice(0, 8)}"`);
            }
        }
        
        this.ddMappings = mappings
            .filter(m => m.ddname && m.ddname.trim() !== '')
            .map(m => ({
                ddname: m.ddname.trim().toUpperCase().slice(0, 8),
                path: (m.path ?? '').trim(),
                ...(m.recfm ? { recfm: m.recfm.toUpperCase() } : {}),
                ...(m.lrecl && m.lrecl > 0 ? { lrecl: Math.floor(m.lrecl) } : {}),
                ...(m.disp ? { disp: m.disp.toUpperCase() as DispMode } : {}),
                ...(m.createMode ? { createMode: m.createMode.toUpperCase() as 'WORKING_DS' | 'SAME_DIR' } : {}),
            }));
        this.syncDatasets();
        await this._state?.update(DD_STATE_KEY, this.ddMappings);
        this.postDdState();
    }

    // File dialog for one DD's row: Browse picks an existing file, New names one to be created.
    private async browseDd(ddname: string, kind: 'open' | 'save') {
        const baseDir = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        const defaultUri = baseDir ? vscode.Uri.file(baseDir) : undefined;
        const label = `Use for ${ddname}`;
        const picked = kind === 'save'
            ? await vscode.window.showSaveDialog({ defaultUri, saveLabel: label })
            : (await vscode.window.showOpenDialog({ defaultUri, canSelectMany: false, openLabel: label }))?.[0];
        if (!picked) return;

        // Kept relative when it's inside the workspace, so the assignment survives the folder
        // moving.
        let chosen = picked.fsPath;
        if (baseDir) {
            const relative = path.relative(baseDir, chosen);
            if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) chosen = relative;
        }
        const next = this.ddMappings.map(m => ({ ...m }));
        const existing = next.find(m => m.ddname === ddname);
        if (existing) existing.path = chosen;
        else next.push({ ddname, path: chosen });
        await this.saveDdMappings(next);
    }

    // The program ended, or abended: close whatever it left open, which writes its output files.
    private finishDatasets() {
        for (const problem of datasets.closeAll(this.machineState.memory)) {
            this.displayError(new Error(problem));
        }
        this.postDdState();
    }

    public resolveWebviewView(
        webviewView: vscode.WebviewView,
        _context: vscode.WebviewViewResolveContext,
        _token: vscode.CancellationToken,
    ) {
        this._view = webviewView;

        //load in logo image
        const logoPath = vscode.Uri.joinPath(this._extensionUri, 'media', '../graphics/Gait-Logo.svg');
        const imageUri = this._view?.webview.asWebviewUri(logoPath);
        
        this.machineState.LogoUri = imageUri.toString();

        webviewView.webview.options = {
            // Allow scripts in the webview
            enableScripts: true,

            localResourceRoots: [
                this._extensionUri,
                vscode.Uri.joinPath(this._extensionUri, 'out'),
                vscode.Uri.joinPath(this._extensionUri, 'ui'),
                vscode.Uri.joinPath(this._extensionUri, 'ui', 'src'),
                vscode.Uri.joinPath(this._extensionUri, 'ui', 'dist')
            ]
        };

        

        this._getHtmlForWebview(webviewView.webview);
        webviewView.webview.onDidReceiveMessage(async data => {
			switch (data.type) {
                case 'webview-ready':
                    {
                        webviewView.webview.postMessage({ type: 'vm-init-logo', logoUri: this.machineState.LogoUri });
                        this.postDdState();
                        if (this.loaded) {
                            this.updateUI();
                        }
                        break;
                    }
				case 'run-interpreter':
					{
                        this.machineState = deserializeMachine(data.machineState);
                        this.trackRegisterWrites();
                        this.runInterpreter();
						break;
					}
                case 'run-interpreter-sbs':
                    {
                        this.machineState = deserializeMachine(data.machineState);
                        this.trackRegisterWrites();
                        this.runInterpreterSBS();
                        break;
                    }
                case 'step-back':
                    {
                        this.runInterpreterSBSBack();
                        break;
                    }
                case 'switch-csect':
                    {
                        this.switchCsect(data.index);
                        break;
                    }
                case 'reset-machine-state':
                    {
                        this.machineState.registers = zeroRegisters();

                        this.machineState.psw = 0;  //Reset the psw.
                        this.machineState.initialPsw = 0;
                        this.machineState.initialCsectIndex = 0;
                        this.machineState.executedLines = [];
                        this.machineState.linkageStack = [];

                        this.machineState.pswStored = 0;    //Clear the data out of the psw.

                        this.machineState.wto = '';    //Initlize wto with empty string to reset.

                        this.machineState.rawCode = '';    //Initlaize rawCode with empty string to reset.

                        this.machineState.moduleText = '';    //Clear the whole-module text shown behind the Code panel.

                        this.machineState.hiEnd = 0;
                        this.machineState.wasInRange = true;
                        this.machineState.lastHighlightedLine = -1;
                        resetExecutionState();    //Clears editorHighlight's comment-line drift compensation.

                        this.machineState.conditionCode = 0;   //Reset the condition code.

                        let newMem = new Memory();  //Object acting as new memory allocation.

                        this.machineState.memory = newMem; //Reset the memory by initilizing
                                                           //current memory state with object
                                                           //containing new memory allocation.

                        this.machineState.parsedCode.splice(0, this.machineState.parsedCode.length); //Clear the allocated instructions within the CSECT.

                        this.machineState.csects = [];
                        this.machineState.activeCsectIndex = 0;
                        this.discoveredCsects = [];

                        this.machineState.dsectParsed.splice(0, this.machineState.dsectParsed.length); //Clear the allocated labeles within the DSECT.

                        this.machineState.equates = {};    //Clear the equate symbol table.
                        this.machineState.dcbs = [];    //No DCBs left to assign files to.
                        datasets.reset();    //Open datasets belonged to the run being thrown away.

                        this.stepHistory = [];    //Nothing left to step back into once everything's been reset.

                        this.machineState.loadCount++;    //Same "something loaded" signal a fresh Load Assembly Code sends.

                        // Reset AFTER the zeroing above, not before - those assignments go through
                        // the same registers Proxy that tracks real writes, so resetting first
                        // would just have every register end up marked "touched" again. Clearing
                        // in place (not reassigning) matters here - trackRegisterWrites' Proxy
                        // closes over this exact Set instance, so a reassignment would leave the
                        // Proxy writing into an orphaned old Set forever.
                        this.touchedRegisters.clear();

                        this.clearFunc(); //Call the function clearFunc to update the UI.
                        
                        break;

                    }
                case 'stop-interpreter':
                    {
                        this.running = false;
                        break;
                    }
                case 'dd-request':
                    {
                        this.postDdState();
                        break;
                    }
                case 'dd-save':
                    {
                        await this.saveDdMappings(data.mappings ?? []);
                        break;
                    }
                case 'dd-browse':
                    {
                        await this.browseDd(String(data.ddname ?? ''), data.kind === 'save' ? 'save' : 'open');
                        break;
                    }
                case 'set-breakpoints':
                    {
                        this.breakpoints = new Set(data.lines);
                        break;
                    }
			}
		});
    }
    
    // Finds every CSECT in the module and parses each independently, keeping each one's FULL body as
    // its parsedCode so a branch can reach a label outside the highlighted range. The selection only
    // controls where execution STARTS (findInitialPsw) and where a plain fallthrough ends the run
    // (hiStart/hiEnd, in execute.ts). A CSECT is shown only if the selection overlaps it, so a later
    // selection change can narrow or widen the list.
    public interpret_code() {
        this.machineState.memory = new Memory();
        this.machineState.psw = 0;
        this.machineState.executedLines = [];
        this.machineState.linkageStack = [];
        this.machineState.loadCount++;
        this.stepHistory = [];
        datasets.reset();
        try {
            this.interpret_dsect();
        } catch (e) {
            // Without this, an error here (e.g. a malformed DSECT) would abort interpret_code
            // before updateUI() ever ran, leaving the webview stuck with no visible error.
            this.displayError(e as Error);
        }

        const moduleLines = get_entire_module().split("\n");
        this.machineState.moduleText = moduleLines.join("\n");
        // What the parser reads: continued statements (a DCB spread over several lines) joined
        // onto their first line. Line count is unchanged, so every line number still matches
        // moduleLines, which is what's displayed.
        const parseLines = joinContinuations(moduleLines);
        const regions = findCsectRegions(parseLines);
        const selectedRange = get_selected_line_range();
        const overlapsSelection = (region: CsectRegion) =>
            !selectedRange || (region.startLine <= selectedRange.end && region.endLine > selectedRange.start);
        const keptRegions = regions.filter(overlapsSelection);

        this.discoveredCsects = keptRegions.map(region => ({
            name: region.name,
            preCodeLines: parseLines.slice(0, region.startLine),
            codeSegmentLines: parseLines.slice(region.startLine, region.endLine),
            csectStartLine: region.startLine,
            csectEndLine: region.endLine,
            // Clamped to the CSECT's bounds, so a selection past either edge (or none at all)
            // still just shows the whole CSECT.
            displayStart: selectedRange ? Math.max(region.startLine, selectedRange.start) : region.startLine,
            displayEnd: selectedRange ? Math.min(region.endLine, selectedRange.end + 1) : region.endLine,
        }));

        // FIRST PASS, per CSECT: run its location counter over the whole body to place every
        // instruction and DS/DC field (see CsectParser.computeCsectLayout), then LOAD it - one
        // contiguous block of code followed by its own storage, as a link-edit would place it.
        // Everything downstream (instruction addresses, return addresses, `LA reg,LABEL`,
        // cross-CSECT branches) is an offset from these, so it precedes the second pass below.
        const layouts = this.discoveredCsects.map(csect => computeCsectLayout(csect.codeSegmentLines));
        const loadAddresses = layouts.map(layout => this.machineState.memory.allocateMemory(Math.max(layout.totalLength, 1)));

        // Place each CSECT's literal pool into its block: assembling a literal means emitting its
        // value as real storage, so `CLC FIELD,=F'0'` genuinely fetches that fullword from memory.
        layouts.forEach((layout, i) => {
            for (const literal of layout.literals.values()) {
                literal.bytes.forEach((byte, k) => this.machineState.memory.writeByte(loadAddresses[i] + literal.offset + k, byte));
            }
        });

        // Build each DCB into its CSECT's storage, and list them for the DD tab.
        this.machineState.dcbs = [];
        // Track DD names to warn about duplicates
        const ddNames = new Set<string>();
        layouts.forEach((layout, i) => {
            const labelAddress = (label: string, dcbLabel: string, keyword: string): number => {
                if (!label) return 0;
                const offset = layout.labelOffsets.get(label);
                if (offset === undefined) {
                    this.displayError(new Error(`DCB ${dcbLabel}: ${keyword} routine '${label}' was not found in this CSECT.`));
                    return 0;
                }
                return loadAddresses[i] + offset;
            };
            for (const dcb of layout.dcbs) {
                // Warn about duplicate DD names
                if (ddNames.has(dcb.spec.ddname)) {
                    console.warn(`Duplicate DD name: ${dcb.spec.ddname} - last definition will be used`);
                }
                ddNames.add(dcb.spec.ddname);
                
                writeDcb(this.machineState.memory, loadAddresses[i] + dcb.offset, dcb.spec,
                    labelAddress(dcb.spec.eodad, dcb.spec.label, 'EODAD'), labelAddress(dcb.spec.synad, dcb.spec.label, 'SYNAD'));
                this.machineState.dcbs.push({
                    label: dcb.spec.label,
                    ddname: dcb.spec.ddname,
                    csect: this.discoveredCsects[i].name || UNNAMED_CSECT_LABEL,
                    recfm: dcb.spec.recfm,
                    lrecl: dcb.spec.lrecl,
                    macrf: dcb.spec.macrf,
                });
            }
        });

        // Keyed by name so a bare CSECT name in any of these CSECTs (e.g. `LA R15,OTHERCSECT`)
        // resolves to that CSECT's real entry point - all a branch through it needs.
        const csectAddresses = new Map(this.discoveredCsects.map((c, i) => [c.name, loadAddresses[i]]));

        // A CSECT can define its own DS/DC storage in its body, addressed via `USING *,reg` (e.g.
        // `BALR 12,0` / `USING *,12`), rather than through a separate DSECT. Registered here only
        // so the Fields/Memory panels can show it at the addresses the running code uses. Operand
        // resolution reads the layout directly instead (see parseOperand), so two CSECTs with
        // identically-named fields can't resolve to each other's storage.
        this.discoveredCsects.forEach((csect, i) => {
            const selfFields = layouts[i].selfStorageFields;
            if (selfFields.length === 0) return;
            const nameField: DSinterface = { Name: csect.name || UNNAMED_CSECT_LABEL, DStype: 'name field', bytelength: 0, multiplier: 0, offset: loadAddresses[i], isDC: false };
            this.machineState.dsectParsed.push([nameField, ...selfFields]);
        });

        // Built in REVERSE file order so csect 0 (the default active one) is parsed LAST, leaving
        // its own USINGs in effect on the shared register file - no redundant re-parse (and
        // duplicate error popups) needed afterwards.
        let mergedEquates: Record<string, number> = {};
        const built: IMachineState['csects'] = new Array(this.discoveredCsects.length);
        for (let i = this.discoveredCsects.length - 1; i >= 0; i--) {
            const csect = this.discoveredCsects[i];
            try {
                // SECOND PASS: resolves operands against the symbol table and real load address.
                const { parsedCode, equates } = csectParser(csect.preCodeLines, csect.codeSegmentLines, this.machineState, csectAddresses, layouts[i], loadAddresses[i]);
                mergedEquates = { ...mergedEquates, ...Object.fromEntries(equates) };
                built[i] = {
                    name: csect.name,
                    rawCode: moduleLines.slice(csect.displayStart, csect.displayEnd).join("\n"),
                    hiStart: csect.displayStart,
                    hiEnd: csect.displayEnd,
                    csectStartLine: csect.csectStartLine,
                    csectEndLine: csect.csectEndLine,
                    loadAddress: loadAddresses[i],
                    codeLength: layouts[i].codeLength,
                    totalLength: layouts[i].totalLength,
                    selfStorageFields: layouts[i].selfStorageFields,
                    literals: [...layouts[i].literals.values()],
                    // The FULL body, not trimmed to the display range, so a branch can reach a
                    // label outside it - see execute.ts.
                    parsedCode: toAbsoluteLines(parsedCode, csect.csectStartLine),
                };
            } catch (e) {
                this.displayError(e as Error);
                built[i] = { name: csect.name, rawCode: '', hiStart: csect.displayStart, hiEnd: csect.displayEnd, csectStartLine: csect.csectStartLine, csectEndLine: csect.csectEndLine, loadAddress: loadAddresses[i], codeLength: layouts[i].codeLength, totalLength: layouts[i].totalLength, selfStorageFields: layouts[i].selfStorageFields, literals: [...layouts[i].literals.values()], parsedCode: [] };
            }
        }
        this.machineState.csects = built;

        // Assemble each instruction into machine code at its own address (see Encode). Must follow
        // the second pass, since an encoding is built from the resolved base/displacement fields.
        // Never read back to execute anything, so it's purely what the Object tab displays;
        // anything unencodable stays zeros.
        for (const csect of built) {
            for (const instr of csect.parsedCode) {
                const bytes = encodeInstruction(instr, csect.loadAddress);
                if (!bytes) continue;
                // Clamped to the reserved length so a mis-sized encoding can't bleed into the
                // next instruction.
                bytes.slice(0, instr.bytelength).forEach((byte, k) => this.machineState.memory.writeByte(csect.loadAddress + instr.offset + k, byte));
            }
        }
        // Loading isn't the program modifying storage - clear write-tracking so the Memory panel
        // doesn't flag every constant and instruction as changed on load.
        this.machineState.memory.touched.clear();

        // Surface DSECT-internal EQUs (`DSA_LEN EQU *-DSA`) in the Equates tab too: buildEquates
        // only picks up plain `NAME EQU <number>`, but dsect_parser resolves these into `offset`.
        for (const dsect of this.machineState.dsectParsed) {
            for (const field of dsect) {
                if (field.DStype === 'EQUATES') {
                    mergedEquates[field.Name] = field.offset;
                }
            }
        }
        this.machineState.equates = mergedEquates;

        if (built.length === 0) {
            this.machineState.rawCode = '';
            this.machineState.parsedCode = [];
            this.machineState.hiEnd = 0;
            this.machineState.initialPsw = 0;
            this.machineState.initialCsectIndex = 0;
            this.machineState.wasInRange = true;
            this.machineState.lastHighlightedLine = -1;
            this.displayError(new Error("No CSECT found in the current selection."));
        } else {
            // Mirror csect 0's fields; the reverse-order loop above already left its USINGs active.
            this.machineState.activeCsectIndex = 0;
            this.machineState.rawCode = built[0].rawCode;
            this.machineState.hiStart = built[0].hiStart;
            this.machineState.hiEnd = built[0].hiEnd;
            this.machineState.parsedCode = built[0].parsedCode;
            // parsedCode holds the whole CSECT, so execution still has to start at the first line
            // the user selected, not the CSECT's own first.
            const initialPsw = findInitialPsw(built[0].parsedCode, built[0].hiStart);
            this.machineState.psw = initialPsw;
            this.machineState.initialPsw = initialPsw;
            this.machineState.initialCsectIndex = 0;
            this.machineState.wasInRange = true;
            this.machineState.lastHighlightedLine = initialPsw >= 0 && initialPsw < built[0].parsedCode.length
                ? built[0].parsedCode[initialPsw].codeLine.lineNum
                : -1;
            resetExecutionState();
            // A real OS loader passes a return address into the caller in R14; this interpreter IS
            // the caller, so it seeds RETURN_TO_CALLER_ADDRESS. A closing `BR R14` - having
            // round-tripped through the program's STM/LM epilogue - then ends the program.
            this.machineState.registers.R14 = BigInt(RETURN_TO_CALLER_ADDRESS);
            // A loader also hands the program a register-save area with R13 pointing at it, before
            // its entry linkage runs. 18 fullwords (72 bytes) is the standard IBM save-area size.
            this.machineState.registers.R13 = BigInt(this.machineState.memory.allocateMemory(72));
            // z/OS entry linkage also passes the entry-point address in R15, which is what makes
            // the usual `LR R12,R15` / `USING MYCSECT,R12` prologue work - R12 ends up holding the
            // CSECT's real base, the point every displacement off that USING is relative to.
            this.machineState.registers.R15 = BigInt(built[0].loadAddress);
            // Named so the Memory panel labels this block instead of showing a bare hex address
            // (it keys off dsectParsed[i][0].Name). The *...* form marks it interpreter-provided.
            this.machineState.dsectParsed.push([{ Name: '*SAVEAREA*', DStype: 'name field', bytelength: 0, multiplier: 0, offset: Number(this.machineState.registers.R13), isDC: false }]);
        }

        // Reset AFTER csectParser, not before - USING lines in the pre-code can write a base
        // register as a side effect of resolving a DSECT offset, which would otherwise show up
        // as "touched" on load even though no instruction has executed yet. Clearing in place
        // (not reassigning) so trackRegisterWrites' Proxy - which closes over this exact Set
        // instance - keeps writing into the same object future reads will see.
        this.touchedRegisters.clear();
        this.updateUI();

        if (this._view) {
            this._view.show?.(true); // `show` is not implemented in 1.49 but is for 1.50 insiders
            this.updateUI();
        }
    }

    // Makes csects[index] active: mirrors its fields into the top-level ones execute.ts and the Code
    // panel read, resets psw to the first instruction in ITS highlighted range, then re-scans just
    // that CSECT to re-establish ITS USING addressability. Registers, memory, condition code and
    // step history are left as they were (see switchCsect).
    private activateCsect(index: number) {
        const csect = this.machineState.csects[index];
        const cached = this.discoveredCsects[index];
        if (!csect || !cached) return;
        this.machineState.activeCsectIndex = index;
        this.machineState.rawCode = csect.rawCode;
        this.machineState.hiStart = csect.hiStart;
        this.machineState.hiEnd = csect.hiEnd;
        this.machineState.parsedCode = csect.parsedCode;
        const initialPsw = findInitialPsw(csect.parsedCode, csect.hiStart);
        this.machineState.psw = initialPsw;
        this.machineState.initialPsw = initialPsw;
        this.machineState.initialCsectIndex = index;
        this.machineState.wasInRange = true;
        this.machineState.lastHighlightedLine = initialPsw >= 0 && initialPsw < csect.parsedCode.length
            ? csect.parsedCode[initialPsw].codeLine.lineNum
            : -1;
        resetExecutionState();
        try {
            const csectAddresses = new Map(this.machineState.csects.map(c => [c.name, c.loadAddress]));
            // Reuses this CSECT's ALREADY-ALLOCATED load address - re-running the layout scan is
            // cheap, but re-allocating would hand back a fresh block and orphan whatever the
            // program has already written into its storage.
            csectParser(cached.preCodeLines, cached.codeSegmentLines, this.machineState, csectAddresses, computeCsectLayout(cached.codeSegmentLines), csect.loadAddress);
        } catch (e) {
            this.displayError(e as Error);
        }
    }

    // Puts psw back where the run started once it ends - not a hardcoded 0, since the highlighted
    // range's first instruction may sit elsewhere. wasInRange/lastHighlightedLine reset with it so
    // the Code panel's highlight snaps back too; that instruction IS what a further Step will run.
    // execute()'s postamble handles the normal end-of-range case itself, so this mainly covers the
    // rarer paths that return false without doing so (a crash, or psw already invalid on entry).
    private resetPswToStart() {
        this.finishDatasets();
        this.machineState.psw = this.machineState.initialPsw;
        this.machineState.wasInRange = true;
        this.machineState.lastHighlightedLine = this.machineState.parsedCode[this.machineState.initialPsw]?.codeLine.lineNum ?? -1;
    }

    // Handler for the Code panel's CSECT dropdown. Registers, memory, condition code and step-back
    // history persist across CSECTs (as one real load module's CSECTs share a register file); only
    // the active code and PSW change.
    public switchCsect(index: number) {
        if (this.running) return;
        this.activateCsect(index);
        this.touchedRegisters.clear();
        this.machineState.memory.touched.clear();
        this._view?.show?.(true);
        this.updateUI();
    }
    
    //runner for when run button pressed
    public async runInterpreter() {
        let ranInstruction = true;
        this.running = true;

        // Union of everything touched since the last update actually SENT, not just the most recent
        // instruction - otherwise a throttled-away update's touches are lost when the next
        // iteration's pushHistory clear wipes touchedRegisters/memory.touched.
        const accumulatedTouchedRegisters = new Set<RegisterName>();
        const accumulatedTouchedAddresses = new Set<number>();
        let lastUiUpdateTime = 0;
        // How much of machine.wto the frontend already has as of right now - since this.machineState
        // was itself just deserialized from the frontend's own last-known state (see the
        // 'run-interpreter' message handler), this starting point is already exactly correct.
        let wtoSentLength = this.machineState.wto.length;

        while (this.running && ranInstruction) {
            // Must run before the clears below - see pushHistory's own comment.
            this.pushHistory();
            this.touchedRegisters.clear();
            this.machineState.memory.touched.clear();

            try {
                ranInstruction = execute(this.machineState);

                for (const reg of this.touchedRegisters) accumulatedTouchedRegisters.add(reg);
                for (const addr of this.machineState.memory.touched) accumulatedTouchedAddresses.add(addr);

                // See RUN_UI_UPDATE_INTERVAL_MS - throttled to wall-clock time so a fast loop
                // doesn't flood the webview's message queue, but the run's last instruction
                // (ranInstruction false) always flushes, so the frontend never permanently lags
                // behind the true final state.
                const now = Date.now();
                if (!ranInstruction || now - lastUiUpdateTime >= RUN_UI_UPDATE_INTERVAL_MS) {
                    const wtoDelta = this.machineState.wto.slice(wtoSentLength);
                    wtoSentLength = this.machineState.wto.length;
                    this.updateUI(accumulatedTouchedRegisters, accumulatedTouchedAddresses, wtoDelta);
                    accumulatedTouchedRegisters.clear();
                    accumulatedTouchedAddresses.clear();
                    lastUiUpdateTime = now;
                }
                // yield to any processes waiting to execute
                // awaiting a promise puts us at the back of the event loop until the promise resolves
                // setImmediate schedules a callback (the resolve of the promise) to run after all waiting IO callbacks have been processed
                await new Promise(resolve => setImmediate(resolve));

            } catch (e) {
                this.displayError(e as Error);
                ranInstruction = false;
            }

            if (this.breakpoints.has(getCurrentLineIdx(this.machineState))) {
                this.running = false;
                this._view?.show?.(true);
                this._view?.webview.postMessage({ type: 'vm-termination', machineState: serializeMachine(this.machineState)});
                return;
            }
        }
        this.running = false;
        this.resetPswToStart();
        // Once done, this updates the UI
        this._view?.show?.(true);
        this._view?.webview.postMessage({ type: 'vm-termination', machineState: serializeMachine(this.machineState)});
    }


    //runner for when step button pressed
    public runInterpreterSBS() {
        // Must run before the clears below - see pushHistory's own comment.
        this.pushHistory();
        this.touchedRegisters.clear();
        this.machineState.memory.touched.clear();

        //The two code lines below execute instructions
        try {
            let ranInstruction = execute(this.machineState);
            if (!ranInstruction) {
                this.resetPswToStart();
            }
        } catch (e) {
            this.displayError(e as Error);
            this.finishDatasets();
        }



        // Once done, this updates the UI
        this._view?.show?.(true);
        this.updateUI();
    }

    // touchedRegisters/touchedAddresses default to whatever the single most recent instruction
    // touched (this.touchedRegisters/machine.memory.touched) - the normal case for every caller
    // except runInterpreter's own throttled loop, which passes the UNION of everything touched
    // across all the instructions a skipped update would otherwise have dropped, so a register or
    // memory cell changed only during a skipped instruction still shows up highlighted once the
    // next update actually sends.
    //
    // wtoDelta, if provided, means: don't include the full (potentially very large, ever-growing)
    // wto text in this update at all - send just this new slice instead, appended by the frontend
    // onto what it already has (see MachineStore's updateFromExtension). Only runInterpreter's own
    // throttled loop passes this - re-serializing/re-transmitting the ENTIRE accumulated wto text
    // on every tick would make each tick more expensive than the last as a long loop's output
    // grows, eventually slow enough to itself delay how promptly the extension host can process an
    // incoming Stop click. Every other caller keeps sending the plain, self-contained full value -
    // Step Back in particular can roll wto BACKWARD, which an always-append delta can't represent.
    public updateUI(touchedRegisters?: Iterable<RegisterName>, touchedAddresses?: Iterable<number>, wtoDelta?: string) {
        //update react frontend
        this.loaded = true;
        const stateForWire = wtoDelta === undefined ? this.machineState : { ...this.machineState, wto: '' };
        let state = serializeMachine(stateForWire);
        this._view?.webview.postMessage({
            type: 'vm-run-update',
            machineState: state,
            // What the most recently executed instruction actually WROTE to, regardless of
            // whether the value ended up different - lets the webview highlight e.g. `LA R4,10`
            // reloading a register that already held 10.
            touchedRegisters: Array.from(touchedRegisters ?? this.touchedRegisters),
            touchedAddresses: Array.from(touchedAddresses ?? this.machineState.memory.touched),
            canStepBack: this.stepHistory.length > 0,
            wtoDelta,
        });
    }

    public displayError(e: Error) {
        const opts: vscode.MessageOptions = {
            detail: e.cause as string,
            modal: !!e.cause,
        }; 

        vscode.window.showErrorMessage(e.message, opts);
    }

     //runner for when clear button pressed.
    public clearFunc() {

        //Once done, update the UI
        this._view?.show?.(true);
        this.updateUI();
    }

    public interpret_dsect() {

        // Splits lines from entire module text input
        let dsectPlaintext = get_entire_module();
        let dsectLines = dsectPlaintext.split("\n");
        // One running byte-offset counter per DSECT, indexed by dsectParsed.length-1 (the
        // currently-open DSECT) rather than a single shared counter - otherwise every DSECT's
        // fields would accumulate onto the same total instead of just its own. Deriving the index
        // from the array's own length (instead of a separately-tracked counter) keeps it from ever
        // pointing past what's actually been pushed, since a DSECT can be closed by another DSECT,
        // a CSECT, or EOF in any order.
        let offsetCounters: number[] = [];
        let indsect = false;

        //clear out arrays before interpreting dsect
        this.machineState.DClist = [];
        this.machineState.dsectParsed = [];

        // Loops through line by line
        for (let i = 0; i < dsectLines.length; i++) {
            

            //tests for comments at beginning of line
            let regex = /^[*]/;
            let result = regex.test(dsectLines[i]);
            if (result === true){
                //do nothing here, just ignoring comments   
            }else{

                // Third token is optional - a bare directive with no operand (e.g. `CSECT` alone)
                // would otherwise fail to match at all, leaving tokens[1] undefined instead of
                // "CSECT" and breaking the indsect=false reset below.
                let temptokens = dsectLines[i].match(/^(\S+)?\s+(\S+)(?:\s+(\S+))?/) || [];
                let tokens = temptokens.splice(1);

                if(tokens[1] === "CSECT"){
                    // A CSECT always closes whatever DSECT (if any) was open - a no-op if we
                    // weren't in one.
                    indsect = false;
                }else if(tokens[1] === "DSECT"){
                    // Starts a brand new DSECT regardless of whether one was already open - a
                    // DSECT immediately following another DSECT implicitly closes the previous
                    // one, same as a CSECT would.
                    indsect = true;
                    this.machineState.dsectParsed.push([]);
                    offsetCounters.push(0);
                }
                
                if(tokens[1] === "DC"){

                    //case for F
                    let duplicate = this.machineState.DClist.find(temp => tokens[0] === temp.Name);
                    if(duplicate === undefined){
                        if(tokens[2].startsWith("F")){
                            let DCobj: DCinterface = {
                                Name: tokens[0] || '',
                                DCtype: 'F',
                                Value: tokens[2].slice(2, -1)
                            };
                            this.machineState.DClist.push(DCobj);
                            
                        }else if(tokens[2].startsWith("C")){
                            let DCobj: DCinterface = {
                                Name: tokens[0] || '',
                                DCtype: 'C',
                                Value: tokens[2].slice(2, -1)
                            };
                            this.machineState.DClist.push(DCobj);
                        }else if(tokens[2].startsWith("A")){
                            let DCobj: DCinterface = {
                                Name: tokens[0] || '',
                                DCtype: 'A',
                                Value: tokens[2].slice(2, -1)
                            };
                            this.machineState.DClist.push(DCobj);
                        }else if(tokens[2].startsWith("B")){
                            let DCobj: DCinterface = {
                                Name: tokens[0] || '',
                                DCtype: 'B',
                                Value: tokens[2].slice(2, -1)
                            };
                            this.machineState.DClist.push(DCobj);
                        }else if(tokens[2].startsWith("P")){
                            let DCobj: DCinterface = {
                                Name: tokens[0] || '',
                                DCtype: 'P',
                                Value: tokens[2].slice(2, -1)
                            };
                            this.machineState.DClist.push(DCobj);
                        }else if(tokens[2].startsWith("E")){
                            let DCobj: DCinterface = {
                                Name: tokens[0] || '',
                                DCtype: 'E',
                                Value: tokens[2].slice(2, -1)
                            };
                            this.machineState.DClist.push(DCobj);
                        }else if(tokens[2].startsWith("G")){
                            let DCobj: DCinterface = {
                                Name: tokens[0] || '',
                                DCtype: 'G',
                                Value: tokens[2].slice(2, -1)
                            };
                            this.machineState.DClist.push(DCobj);
                        }else if(tokens[2].startsWith("X")){
                            let DCobj: DCinterface = {
                                Name: tokens[0] || '',
                                DCtype: 'X',
                                Value: tokens[2].slice(2, -1)
                            };
                            this.machineState.DClist.push(DCobj);
                        }else if(tokens[2].startsWith("Z")){
                            let DCobj: DCinterface = {
                                Name: tokens[0] || '',
                                DCtype: 'Z',
                                Value: tokens[2].slice(2, -1)
                            };
                            this.machineState.DClist.push(DCobj);
                        }
                    }else{
                        let errormsg = "ERROR With DC Label";
                        this.displayError(new Error(errormsg, {cause: "Label: " + tokens[0] + " has already been used as a DC."}));
                    }
                    
                }else if(indsect === true){
                    //handler for the offset counter for each DS/DC type
                    let dsectIdx = this.machineState.dsectParsed.length - 1;
                    let parsedobj = dsect_parser(dsectLines[i], offsetCounters[dsectIdx]);
                    if(parsedobj.DStype === 'Unsupported'){
                        //do nothing
                    }else{

                        this.machineState.dsectParsed[dsectIdx].push(parsedobj);
                        //add offset to this DSECT's own counter after calculating in parser
                        offsetCounters[dsectIdx] += this.machineState.dsectParsed[dsectIdx][this.machineState.dsectParsed[dsectIdx].length - 1].bytelength;
                    }
                }
            }
            
        }
        console.log(this.machineState.dsectParsed);
        console.log(this.machineState.DClist);
        console.log('Creating memory from DSECT...');

        //create memory and place into title offset
        for (let i = 0; i < this.machineState.dsectParsed.length; i++) {
            this.machineState.dsectParsed[i][0].offset = this.machineState.memory.allocateMemory(offsetCounters[i]);
        }
        

        if (this._view) {
            this._view.show?.(true); // `show` is not implemented in 1.49 but is for 1.50 insiders
            this.updateUI();
        }
        
    }

    private async _getHtmlForWebview(webview: vscode.Webview) {
        // Get the local path to main script run in the webview, then convert it to a uri we can use in the webview.
        const baseUri = vscode.Uri.joinPath(this._extensionUri, 'ui', 'dist');
        const indexUri = vscode.Uri.joinPath(baseUri, 'index.html');
        const baseWebviewUri = webview.asWebviewUri(baseUri);
        
        // Read the file directly instead of opening it as a text document. openTextDocument can fail
        // or stall if the file is being rewritten (a rebuild, a OneDrive sync), and with no catch the
        // webview was left with no HTML at all: a blank panel and no error anywhere.
        try {
            const bytes = await vscode.workspace.fs.readFile(indexUri);
            const content = new TextDecoder('utf-8').decode(bytes);
            webview.html = content.replaceAll('/ui/dist', baseWebviewUri.toString());
        } catch (err) {
            console.error('Gait: failed to load ui/dist/index.html', err);
            webview.html = `<body style="font-family: sans-serif; color: #ccc; padding: 16px;">Gait could not load its interface (${String(err)}). Close and reopen this panel, or reload the window.</body>`;
        }
    }
}

function get_entire_module() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return '';

    const module_text = editor.document.getText();
    return module_text;
}

interface CsectRegion { name: string; startLine: number; endLine: number; }

// Scans the module for CSECT boundaries: each runs from its CSECT/START statement up to whichever
// comes first - another CSECT/START, a DSECT, or EOF - the same rule interpret_dsect() applies to
// DSECTs. START is HLASM's other CSECT-opening statement, so it's treated identically.
function findCsectRegions(lines: string[]): CsectRegion[] {
    const regions: CsectRegion[] = [];
    let current: CsectRegion | null = null;
    // Where the first CSECT/DSECT/START statement appears, so the fallback below can tell "no code
    // before it" from "no such statement anywhere".
    let firstSectionLine = -1;

    for (let i = 0; i < lines.length; i++) {
        if (lines[i][0] === '*') continue;

        // Third token optional, same lenient tokenizer interpret_dsect() uses - a bare `CSECT`
        // with no operand would otherwise fail to match at all.
        const tokens = (lines[i].match(/^(\S+)?\s+(\S+)(?:\s+(\S+))?/) || []).slice(1);
        const instr = tokens[1];

        if (instr === 'CSECT' || instr === 'DSECT' || instr === 'START') {
            if (firstSectionLine === -1) firstSectionLine = i;
            if (current) {
                current.endLine = i;
                regions.push(current);
                current = null;
            }
            if (instr === 'CSECT' || instr === 'START') {
                current = { name: tokens[0] || '', startLine: i, endLine: lines.length };
            }
        }
    }
    if (current) regions.push(current);

    // HLASM allows the CSECT/START statement to be omitted: code before the first
    // CSECT/DSECT/START (or a file with none) belongs to an implicit, unnamed control section. Only
    // synthesized when there's something to run in it, so a DSECT-first file doesn't get a spurious
    // empty CSECT and a header of listing directives isn't parsed as code.
    const leadingEnd = firstSectionLine === -1 ? lines.length : firstSectionLine;
    if (hasImplicitCsectCode(lines.slice(0, leadingEnd))) {
        regions.unshift({ name: '', startLine: 0, endLine: leadingEnd });
    }

    return regions;
}

// Directives allowed before the first CSECT/DSECT/START that have no runtime effect: listing
// control, DCBD (already inert in csectParser), and EQU (a compile-time value, picked up anyway by
// buildEquates scanning what this leading span becomes - a CSECT's preCode). A header of only these
// plus comments isn't "code", so it shouldn't get an implicit CSECT synthesized around it.
const HEADER_ONLY_DIRECTIVES = new Set(['TITLE', 'SPACE', 'EJECT', 'PRINT', 'ICTL', 'ISEQ', 'PUNCH', 'REPRO', 'DCBD', 'EQU', 'YREGS']);

function hasImplicitCsectCode(lines: string[]): boolean {
    return lines.some(line => {
        if (!line.trim() || line[0] === '*') return false;
        const tokens = (line.match(/^(\S+)?\s+(\S+)(?:\s+(\S+))?/) || []).slice(1);
        const instr = tokens[1];
        return !!instr && !HEADER_ONLY_DIRECTIVES.has(instr);
    });
}

// A CSECT's parsedCode is built from its FULL body (codeSegmentLines run start-to-end through
// csectParser), so USING/DSECT/equate resolution sees the whole thing regardless of what's
// highlighted. `codeLine.lineNum` comes out relative to csectStartLine; this re-expresses it as
// an absolute file line instead, matching the Code panel's whole-module view and how execute.ts
// checks a branch target's line. Deliberately NOT filtered down to the display range - a
// jump/branch has to be able to reach a label outside it (e.g. a subroutine written elsewhere in
// the same CSECT); execute.ts's own hiStart/hiEnd check is what still ends a plain sequential
// fallthrough at the highlighted range's edge.
function toAbsoluteLines(parsedCode: Instruction[], csectStartLine: number): Instruction[] {
    return parsedCode.map(instr => ({
        ...instr,
        codeLine: { ...instr.codeLine, lineNum: csectStartLine + instr.codeLine.lineNum },
    }));
}

// Execution has to start at the first line the user actually selected, not the CSECT's own first
// line, now that parsedCode holds the whole CSECT - finds that instruction's index, or 0 if
// nothing in the CSECT falls within the display range at all (e.g. an all-comment selection).
function findInitialPsw(parsedCode: Instruction[], displayStart: number): number {
    const idx = parsedCode.findIndex(instr => instr.codeLine.lineNum >= displayStart);
    if (idx === -1) return 0;

    // DS/DC are pure storage-definition statements with no runtime effect - execute.ts's own
    // handler for them just advances psw and immediately recurses into the next instruction, so
    // a real Step would never actually stop "on" one. Starting there anyway would show that
    // inert line as the current/highlighted instruction instead of what a Step will really run -
    // skip forward past any leading run of them, same as the Code panel's own "Queued
    // Instruction" footer already does for display.
    let i = idx;
    while (i < parsedCode.length && (parsedCode[i].codeLine.operation === 'DS' || parsedCode[i].codeLine.operation === 'DC')) {
        i++;
    }
    return i < parsedCode.length ? i : idx;
}

// The current editor selection's line range, or null if there's no selection (or it's empty) -
// the caller treats null as "everything", matching how selecting the whole module already works.
function get_selected_line_range(): { start: number, end: number } | null {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return null;
    const selection = editor.selection;
    if (!selection || selection.isEmpty) return null;
    return { start: selection.start.line, end: selection.end.line };
}
