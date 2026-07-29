import * as vscode from 'vscode';
import IMachineState, { deserializeMachine, serializeMachine, getCurrentLineIdx, RegisterName, RegisterNames } from './IMachineState';
import { dsect_parser } from './DsectParser';
import Memory, { IMemoryBank } from './Memory';
import { csectParser } from './CsectParser';
import { execute } from './execute';
import { DCinterface } from "./ParserInterfaces";
import { off } from 'process';
import { editorHighlight } from './execute';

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
}

// Caps how many instructions "Step Back" can undo - mostly a safety net against unbounded memory
// growth if a buggy test program loops for a very long time under Run, not a limit anyone's
// likely to actually hit while debugging by hand.
const MAX_STEP_HISTORY = 1000;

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

    // Captures everything an instruction could mutate, right before it runs - called once per
    // execute() in both the Run loop and Step, and BEFORE touchedRegisters/memory.touched get
    // cleared for that upcoming instruction. That ordering matters: at this point those sets
    // still hold whatever the PREVIOUS instruction touched, which is exactly the highlight state
    // that should reappear if this instruction is later undone via Step Back.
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
        });
        if (this.stepHistory.length > MAX_STEP_HISTORY) {
            this.stepHistory.shift();
        }
    }

    // Restores a snapshot captured by pushHistory. Register writes go through the same Proxy a
    // forward Step/Run would use (assigning into the existing object, not replacing it, so the
    // Proxy set up by trackRegisterWrites keeps working for future instructions) - so they'd
    // normally show up as "touched"/highlighted, which doesn't make sense for a step BACKWARD;
    // restoring the snapshot's own touched sets afterward (in place, not by reassigning - the
    // Proxy/Memory instance both hold onto these exact Set objects) replaces that with the
    // highlight state that genuinely applied at this point in history, rather than leaving it
    // blank.
    private restoreSnapshot(snapshot: MachineSnapshot) {
        for (const reg of RegisterNames) {
            this.machineState.registers[reg] = snapshot.registers[reg];
        }
        this.machineState.memory.memory = this.cloneMemoryBank(snapshot.memory);
        this.machineState.psw = snapshot.psw;
        this.machineState.pswStored = snapshot.pswStored;
        this.machineState.conditionCode = snapshot.conditionCode;
        this.machineState.wto = snapshot.wto;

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

    constructor(private readonly _extensionUri: vscode.Uri) {
        this.running = false;
        this.loaded = false;
        this.touchedRegisters = new Set();
        this.stepHistory = [];
        this.breakpoints = new Set();
        this.machineState = {
            registers: {
                R0: 0n,
                R1: 0n,
                R2: 0n,
                R3: 0n,
                R4: 0n,
                R5: 0n,
                R6: 0n,
                R7: 0n,
                R8: 0n,
                R9: 0n,
                R10: 0n,
                R11: 0n,
                R12: 0n,
                R13: 0n,
                R14: 0n,
                R15: 0n,
            },
            psw: 0,
            pswStored: 0,
            wto: '',
            rawCode: '',
            conditionCode: 0,
            memory: new Memory(),
            parsedCode: [],
            dsectParsed: [],
            DClist: [],
            LogoUri: "",
            hiStart: 0,
            equates: {},
            loadCount: 0,
        };
    }

    public resolveWebviewView(
        webviewView: vscode.WebviewView,
        _context: vscode.WebviewViewResolveContext,
        _token: vscode.CancellationToken,
    ) {
        this._view = webviewView;

        //load in logo image
        const logoPath = vscode.Uri.joinPath(this._extensionUri, 'media', '../graphics/FORGE-Logo.svg');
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
                case 'reset-machine-state':
                    {
                        //Initilize registers to zero
                        this.machineState.registers.R0 = 0n;
                        this.machineState.registers.R1 = 0n;
                        this.machineState.registers.R2 = 0n;
                        this.machineState.registers.R3 = 0n;
                        this.machineState.registers.R4 = 0n;
                        this.machineState.registers.R5 = 0n;
                        this.machineState.registers.R6 = 0n;
                        this.machineState.registers.R8 = 0n;
                        this.machineState.registers.R9 = 0n;
                        this.machineState.registers.R10 = 0n;
                        this.machineState.registers.R11 = 0n;
                        this.machineState.registers.R12 = 0n;
                        this.machineState.registers.R13 = 0n;
                        this.machineState.registers.R14 = 0n;
                        this.machineState.registers.R15 = 0n;


                        this.machineState.psw = 0;  //Reset the psw.

                        this.machineState.pswStored = 0;    //Clear the data out of the psw.

                        this.machineState.wto = '';    //Initlize wto with empty string to reset.

                        this.machineState.rawCode = '';    //Initlaize rawCode with empty string to reset.

                        this.machineState.conditionCode = 0;   //Reset the condition code.

                        let newMem = new Memory();  //Object acting as new memory allocation.

                        this.machineState.memory = newMem; //Reset the memory by initilizing
                                                           //current memory state with object
                                                           //containing new memory allocation.

                        this.machineState.parsedCode.splice(0, this.machineState.parsedCode.length); //Clear the allocated instructions within the CSECT.

                        this.machineState.dsectParsed.splice(0, this.machineState.dsectParsed.length); //Clear the allocated labeles within the DSECT.

                        this.machineState.equates = {};    //Clear the equate symbol table.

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
                case 'set-breakpoints':
                    {
                        this.breakpoints = new Set(data.lines);
                        break;
                    }
			}
		});
    }
    
    //interpret function that pulls highlighted code and moves it to view/processing
    public interpret_code() {
        this.machineState.memory = new Memory();
        this.machineState.psw = 0;
        this.machineState.loadCount++;
        this.stepHistory = [];
        try {
            this.interpret_dsect();
        } catch (e) {
            // Unlike csectParser just below, this used to have no try/catch at all - any error
            // here (e.g. a malformed DSECT) aborted interpret_code entirely before it ever reached
            // updateUI(), leaving the webview showing whatever it had before (the black Welcome
            // Screen, on a first load) with no visible error anywhere.
            this.displayError(e as Error);
        }
        let [codePlaintext, startLine] = highlighted_section();
        let preCodePlaintext = get_up_to_highlighted_code();
        this.machineState.rawCode = codePlaintext;
        this.machineState.hiStart = +startLine;
        try{
            csectParser(preCodePlaintext.split("\n"), codePlaintext.split("\n"), this.machineState);
        } catch (e) {
            this.displayError(e as Error);
        }
        // Reset AFTER csectParser, not before - USING lines in the pre-code can write a base
        // register as a side effect of resolving a DSECT offset, which would otherwise show up
        // as "touched" on load even though no instruction has executed yet. Clearing in place
        // (not reassigning) so trackRegisterWrites' Proxy - which closes over this exact Set
        // instance - keeps writing into the same object future reads will see.
        this.touchedRegisters.clear();
        console.log(this.machineState);
        this.updateUI();
        console.log(codePlaintext);

        if (this._view) {
            this._view.show?.(true); // `show` is not implemented in 1.49 but is for 1.50 insiders
            this.updateUI();
        }
    }
    
    //runner for when run button pressed
    public async runInterpreter() {
        let ranInstruction = true;
        this.running = true;

        while (this.running && ranInstruction) {
            let wtoLen = this.machineState.wto.length;
            // Must run before the clears below - pushHistory needs to see this instruction's
            // as-yet-uncleared touched sets (i.e. what the PREVIOUS instruction touched) so a
            // later Step Back can restore that highlight state instead of just blanking it.
            this.pushHistory();
            this.touchedRegisters.clear();
            this.machineState.memory.touched.clear();

            try {
                ranInstruction = execute(this.machineState);
                this.updateUI();
                // yield to any processes waiting to execute
                // awaiting a promise puts us at the back of the event loop until the promise resolves
                // setImmediate schedules a callback (the resolve of the promise) to run after all waiting IO callbacks have been processed
                await new Promise(resolve => setImmediate(resolve));

            } catch (e) {
                this.displayError(e as Error);
                ranInstruction = false;
            }

            if (this.machineState.wto.length !== wtoLen) {
                this._view?.webview.postMessage({type: 'vm-new-wto', wto: this.machineState.wto});
            }

            // Checked here - synchronously, right in this same loop - rather than waiting on a
            // message back from the webview, since execute() can blow through many instructions
            // faster than a round trip to the webview and back would ever catch up. psw now
            // points at whatever's next, so this stops with the machine left exactly as-is,
            // right before running the breakpointed line - same state as a single Step. Reuses
            // the same 'vm-termination' message the natural-end/Stop paths send (the webview just
            // needs `running` flipped back off and the current machine state), just skipping the
            // psw reset those do, since here the whole point is to *not* lose the paused position.
            if (this.breakpoints.has(getCurrentLineIdx(this.machineState))) {
                this.running = false;
                this._view?.show?.(true);
                this._view?.webview.postMessage({ type: 'vm-termination', machineState: serializeMachine(this.machineState)});
                return;
            }
        }
        this.running = false;
        this.machineState.psw = 0;
        // Once done, this updates the UI
        this._view?.show?.(true);
        this._view?.webview.postMessage({ type: 'vm-termination', machineState: serializeMachine(this.machineState)});
    }


    //runner for when step button pressed
    public runInterpreterSBS() {
        // Must run before the clears below - see the identical comment in runInterpreter().
        this.pushHistory();
        this.touchedRegisters.clear();
        this.machineState.memory.touched.clear();

        //The two code lines below execute instructions
        try {
            let ranInstruction = execute(this.machineState);
            if(!ranInstruction) this.machineState.psw = 0;
        } catch (e) {
            this.displayError(e as Error);
        }



        // Once done, this updates the UI
        this._view?.show?.(true);
        this.updateUI();
    }

    public updateUI() {
        //update react frontend
        this.loaded = true;
        let state = serializeMachine(this.machineState);
        this._view?.webview.postMessage({
            type: 'vm-run-update',
            machineState: state,
            // What the most recently executed instruction actually WROTE to, regardless of
            // whether the value ended up different - lets the webview highlight e.g. `LA R4,10`
            // reloading a register that already held 10.
            touchedRegisters: Array.from(this.touchedRegisters),
            touchedAddresses: Array.from(this.machineState.memory.touched),
            canStepBack: this.stepHistory.length > 0,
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
        // One running byte-offset counter per DSECT (indexed the same as dsectParsed - always
        // dsectParsed.length-1 for whichever DSECT is currently open), instead of a single counter
        // shared across all of them - otherwise each DSECT's fields keep accumulating onto the
        // SAME running total, and every DSECT ends up allocated a memory block sized to the
        // combined length of every DSECT in the file instead of just its own.
        //
        // There used to be a separately-tracked `dsectcounter` index here, incremented once when a
        // CSECT closed an open DSECT and again when a fresh DSECT began - but the CSECT-closing
        // increment doesn't push a new dsectParsed/offsetCounters slot itself, it just assumes one
        // will show up later when the next DSECT does. A DSECT placed before the CSECT (valid
        // HLASM - a DSECT can appear anywhere, closed by another DSECT, a CSECT, or EOF) breaks
        // that assumption whenever it isn't followed by another DSECT, leaving the counter pointing
        // past the end of the array and crashing the allocation loop below on dsectParsed[i][0]
        // being undefined. Deriving the index directly from the array's own length instead means
        // it can never drift out of sync with what's actually been pushed.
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

                // The third token is optional (not just its value, the whole `\s+token` bit) -
                // a bare directive like `HFIBDEMO CSECT` with no operand at all otherwise fails
                // to match this regex entirely, leaving tokens[1] undefined instead of "CSECT".
                // That silently breaks the indsect=false reset below, which normally doesn't
                // matter (indsect is already false by the time a CSECT with no operand is this
                // reached in every file that puts its DSECTs after the CSECT) - but leaves indsect
                // stuck true forever for a DSECT placed before such a CSECT, so real CSECT-body
                // code afterward keeps getting misparsed as more DSECT fields.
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
        
        vscode.workspace.openTextDocument(indexUri).then(doc => {
            let content = doc.getText();
            content = content.replaceAll('/ui/dist', baseWebviewUri.toString());
            webview.html = content;
        });
    }
}

function get_entire_module() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return '';

    const module_text = editor.document.getText();
    return module_text;
}

// gets code before and through section user highlights
function get_up_to_highlighted_code(){
    const editor = vscode.window.activeTextEditor;
    if (!editor) return '';
    const selection = editor.selection;
    if(selection && !selection.isEmpty) {
        const selectionRange = new vscode.Range(0, 0, selection.start.line - 1, 72);
        const upToHighlight = editor.document.getText(selectionRange);
        return upToHighlight;
    }
    return '';
}

//gets section of code that user highlights and returns it as string
function highlighted_section() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return ['',''];
    
    const selection = editor.selection;
    if (selection && !selection.isEmpty) {
        const selectionRange = new vscode.Range(selection.start.line, 0, selection.end.line, 72);
        const highlighted = editor.document.getText(selectionRange);
        return [highlighted, String(selection.start.line)];
    }
    return ['',''];
}
