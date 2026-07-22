import * as vscode from 'vscode';
import IMachineState, { deserializeMachine, nextInstruction, serializeMachine } from './IMachineState';
import { dsect_parser } from './DsectParser';
import Memory from './Memory';
import { csectParser } from './CsectParser';
import { execute } from './execute';
import { DCinterface } from "./ParserInterfaces";
import { off } from 'process';
import { editorHighlight } from './execute';

export default class AsmViewProvider implements vscode.WebviewViewProvider {

    public static readonly viewType = 'hlasmview';

    private _view?: vscode.WebviewView;
    machineState: IMachineState;
    private running: boolean;



    constructor(private readonly _extensionUri: vscode.Uri) { 
        this.running = false;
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
				case 'run-interpreter':
					{
                        this.machineState = deserializeMachine(data.machineState);
                        this.runInterpreter();
						break;
					}
                case 'run-interpreter-sbs':
                    {
                        this.machineState = deserializeMachine(data.machineState);
                        this.runInterpreterSBS();
                        break;
                    }
                case 'reset-machine-state':
                    {
                        //Initilize registers to zero
                        this.machineState = blankMachine();
                        this.startLine = 0;
                        this.endLine = 0;
                        this.updateUI();
                        break;
                    }
                    
                case 'stop-interpreter':
                    {
                        this.running = false;
                        break;
                    }
			}
		});
    }
    
    //interpret function that pulls highlighted code and moves it to view/processing
    public interpret_code() {
        this.interpret_dsect();
        let [codePlaintext, startLine] = highlighted_section();
        let preCodePlaintext = get_up_to_highlighted_code();
        this.machineState.rawCode = codePlaintext;
        this.machineState.hiStart = +startLine;
        try{
            csectParser(preCodePlaintext.split("\n"), codePlaintext.split("\n"), this.machineState, start);
        } catch (e) {
            this.displayError(e as Error);
        }
        console.log(this.machineState);
        this.updateUI();
        console.log(codePlaintext);
    }
    
    //runner for when run button pressed
    public async runInterpreter() {
        let ranInstruction = true, abend = false;
        this.running = true;
        this.machineState.willJump = false;
        let breakpoints: number[] = [];

        while (this.running && ranInstruction && !abend) {
            let wtoLen = this.machineState.wto.length;
            const nextInstr = nextInstruction(this.machineState);
            if (nextInstr && breakpoints.includes(nextInstr.codeLine.lineNum)) break;

            try {
                ranInstruction = execute(this.machineState);
                this.updateUI();
                // yield to any processes waiting to execute
                // awaiting a promise puts us at the back of the event loop until the promise resolves
                // setImmediate schedules a callback (the resolve of the promise) to run after all waiting IO callbacks have been processed
                await new Promise(resolve => setImmediate(resolve));

            } catch (e) {
                this.displayError(e as Error);
                abend = true;
            }
            
            if (this.machineState.wto.length !== wtoLen) {
                this._view?.webview.postMessage({type: 'vm-new-wto', wto: this.machineState.wto});
            }

            // update breakpoints AFTER running, so that if a breakpoint is hit, and the user hits
            // run again, the breakpointed instruction will be executed
            breakpoints = this.getBreakpointLines();
        }

        this.running = false;

        // Once done, this updates the UI
        this.checkForNextBranch();
        this.updateUI();
        this._view?.webview.postMessage({ type: 'vm-termination'});
    }

    public getBreakpointLines() {
        const breakpoints = vscode.debug.breakpoints;
        if (breakpoints.length === 0) return [];

        let breakpointLines: number[] = [];
        breakpoints.forEach((bp, index) => {
            if (bp instanceof vscode.SourceBreakpoint && bp.enabled) {
                breakpointLines.push(bp.location.range.start.line);
            }
        });

        return breakpointLines;
    }

    //runner for when step button pressed
    public runInterpreterSBS() {
        //The two code lines below execute instructions
        try {
            let ranInstruction = execute(this.machineState);
            if(!ranInstruction) this.machineState.psw = 0;
            this.checkForNextBranch();
        } catch (e) {
            this.displayError(e as Error);
        }
        
        // Once done, this updates the UI
        this.updateUI();
    }

    // Check if the next instruction will branch
    private checkForNextBranch() {
        // quick and dirty, probably pretty expensive, so we should only do it when running SBS
        let copy = deserializeMachine(serializeMachine(this.machineState)); // create copy of machine
        try {
            execute(copy);
        } catch (e) {console.log('Error simulating jump', e);}

        this.machineState.willJump = copy.didJump;
        this.machineState.nextIsJump = copy.wasJump;
    }

    private myDecorationType = vscode.window.createTextEditorDecorationType({
        backgroundColor: 'rgba(78, 78, 70, 0.3)', // Light yellow background
        color: 'rgb(0, 152, 255)', // Black text color
    });

    private jumpDecoration = vscode.window.createTextEditorDecorationType({
        after: {
            fontStyle: 'italic',
            contentText: ' Branch'
        }
    });

    private noJumpDecoration = vscode.window.createTextEditorDecorationType({
        after: {
            fontStyle: 'italic',
            contentText: ' No Branch'
        }
    });

    public updateUI() {
        //update react frontend
        let state = serializeMachine(this.machineState);
        this._view?.show?.(true);
        this._view?.webview.postMessage({ type: 'vm-run-update', machineState: state});

        const editor = vscode.window.activeTextEditor;
        if (!editor) return;

        editor.setDecorations(this.myDecorationType, []); // clear existing decorations
        editor.setDecorations(this.jumpDecoration, []);
        editor.setDecorations(this.noJumpDecoration, []);

        let nextInstr = nextInstruction(this.machineState);
        if (!nextInstr) return;

        let range = new vscode.Range(nextInstr.codeLine.lineNum, 0, nextInstr.codeLine.lineNum, 72);
        editor.setDecorations(this.myDecorationType, [range]);
        editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);

        if (this.machineState.willJump) {
            editor.setDecorations(this.jumpDecoration, [range]);
        } else if (this.machineState.nextIsJump) {
            editor.setDecorations(this.noJumpDecoration, [range]);
        }
    }

    public displayError(e: Error) {
        const opts: vscode.MessageOptions = {
            detail: e.cause as string,
            modal: !!e.cause,
        }; 

        vscode.window.showErrorMessage(e.message, opts);
    }

    public interpret_dsect() {

        // Splits lines from entire module text input
        let dsectPlaintext = get_entire_module();
        let dsectLines = dsectPlaintext.split("\n");
        let offsetCounter = 0;

        //create variables for counting dsect and flag for in dsect
        let dsectcounter = 0;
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

                let temptokens = dsectLines[i].match(/^(\S+)?\s+(\S+)\s+(\S+)/) || [];
                let tokens = temptokens.splice(1);

                if(tokens[1] === "CSECT" && indsect === true){
                    indsect = false;
                    dsectcounter++;
                }else if(tokens[1] === "DSECT" && indsect === true){
                    indsect = true;
                    this.machineState.dsectParsed.push([]);
                    dsectcounter++;
                }else if(tokens[1] === "DSECT" && indsect === false){
                    indsect = true;
                    this.machineState.dsectParsed.push([]);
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
                    let parsedobj = dsect_parser(dsectLines[i], offsetCounter);
                    if(parsedobj.DStype === 'Unsupported'){
                        //do nothing
                    }else{
                        
                        this.machineState.dsectParsed[dsectcounter].push(parsedobj);
                        //add offset to counter after calculating in parser
                        offsetCounter += this.machineState.dsectParsed[dsectcounter][this.machineState.dsectParsed[dsectcounter].length - 1].bytelength;
                    }
                }
            }
            
        }
        console.log(this.machineState.dsectParsed);
        console.log(this.machineState.DClist);
        console.log('Creating memory from DSECT...');

        //create memory and place into title offset
        //this.machineState.dsectParsed.length;
        let i = 0;
        while(i <= dsectcounter){
            this.machineState.dsectParsed[i][0].offset = this.machineState.memory.allocateMemory(offsetCounter);
            i++;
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
function highlighted_section(): [string, number, number] {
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
