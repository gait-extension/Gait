import * as vscode from 'vscode';
import IMachineState from './IMachineState';
import { dsect_parser } from './DsectParser';
import Memory from './Memory';
import { csectParser } from './CsectParser';
import { execute } from './execute';
import { DCinterface } from "./ParserInterfaces";
import { off } from 'process';


export default class AsmViewProvider implements vscode.WebviewViewProvider {

    public static readonly viewType = 'hlasmview';

    private _view?: vscode.WebviewView;
    machineState: IMachineState;
    private running: boolean;

    constructor(private readonly _extensionUri: vscode.Uri) { 
        this.running = false;
        this.machineState = {
            registers: {
                R0: 0,
                R1: 0,
                R2: 0,
                R3: 0,
                R4: 0,
                R5: 0,
                R6: 0,
                R7: 0,
                R8: 0,
                R9: 0,
                R10: 0,
                R11: 0,
                R12: 0,
                R13: 0,
                R14: 0,
                R15: 0,
            },
            psw: 0,
            pswStored: 0,
            wto: '',
            rawCode: '',
            statusBits: 0,
            memory: new Memory(),
            parsedCode: [],
            dsectParsed: [],
            DClist: [],
        };
    }

    public resolveWebviewView(
        webviewView: vscode.WebviewView,
        _context: vscode.WebviewViewResolveContext,
        _token: vscode.CancellationToken,
    ) {
        this._view = webviewView;

        webviewView.webview.options = {
            // Allow scripts in the webview
            enableScripts: true,

            localResourceRoots: [
                this._extensionUri,
                vscode.Uri.joinPath(this._extensionUri, 'out'),
                vscode.Uri.joinPath(this._extensionUri, 'ui'),
                vscode.Uri.joinPath(this._extensionUri, 'ui', 'dist')
            ]
        };

        this._getHtmlForWebview(webviewView.webview);
        webviewView.webview.onDidReceiveMessage(async data => {
			switch (data.type) {
				case 'run-interpreter':
					{
                        this.machineState = data.machineState;
                        let newMem = new Memory();
                        let ref = data.machineState.memory;
                        newMem.memory = ref.memory;
                        newMem.nextAddress = ref.nextAddress;
                        this.machineState.memory = newMem;
                        this.runInterpreter();
						break;
					}
                case 'run-interpreter-sbs':
                    {
                        this.machineState = data.machineState;
                        let newMem = new Memory();
                        let ref = data.machineState.memory;
                        newMem.memory = ref.memory;
                        newMem.nextAddress = ref.nextAddress;
                        this.machineState.memory = newMem;
                        this.runInterpreterSBS();
                        break;
                    }
                case 'reset-machine-state':
                    {
                        //Initilize registers to zero
                        this.machineState.registers.R0 = 0;
                        this.machineState.registers.R1 = 0;
                        this.machineState.registers.R2 = 0;
                        this.machineState.registers.R3 = 0;
                        this.machineState.registers.R4 = 0;
                        this.machineState.registers.R5 = 0;
                        this.machineState.registers.R6 = 0;
                        this.machineState.registers.R7 = 0;
                        this.machineState.registers.R8 = 0;
                        this.machineState.registers.R9 = 0;
                        this.machineState.registers.R10 = 0;
                        this.machineState.registers.R11 = 0;
                        this.machineState.registers.R12 = 0;
                        this.machineState.registers.R13 = 0;
                        this.machineState.registers.R14 = 0;
                        this.machineState.registers.R15 = 0;


                        this.machineState.psw = 0;  //Reset the psw.

                        this.machineState.pswStored = 0;    //Clear the data out of the psw.

                        this.machineState.wto = '';    //Initlize wto with empty string to reset.

                        this.machineState.rawCode = '';    //Initlaize rawCode with empty string to reset.

                        this.machineState.statusBits = 0;   //Reset the condition code.

                        let newMem = new Memory();  //Object acting as new memory allocation.

                        this.machineState.memory = newMem; //Reset the memory by initilizing
                                                           //current memory state with object
                                                           //containing new memory allocation.

                        this.machineState.parsedCode.splice(0, this.machineState.parsedCode.length); //Clear the allocated instructions within the CSECT.

                        this.machineState.dsectParsed.splice(0, this.machineState.dsectParsed.length); //Clear the allocated labeles within the DSECT.

                        this.clearFunc(); //Call the function clearFunc to update the UI.
                        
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
        let codePlaintext = highlighted_section();
        let preCodePlaintext = get_up_to_highlighted_code();
        this.machineState.rawCode = codePlaintext;
        try{
            csectParser(preCodePlaintext.split("\n"), codePlaintext.split("\n"), this.machineState);
        } catch (e) {
            this.displayError(e as Error);
        }
        console.log(this.machineState);
        this._view?.webview.postMessage({ type: 'vm-run-update', machineState: this.machineState});
        console.log(codePlaintext);

        if (this._view) {
            this._view.show?.(true); // `show` is not implemented in 1.49 but is for 1.50 insiders
            this._view.webview.postMessage({ type: 'vm-run-update', machineState: this.machineState});
        }
    }
    
    //runner for when run button pressed
    public async runInterpreter() {
        let ranInstruction = true;
        this.running = true;

        while (this.running && ranInstruction) {
            let wtoLen = this.machineState.wto.length;

            try {
                ranInstruction = execute(this.machineState);
                this._view?.webview.postMessage({ type: 'vm-run-update', machineState: this.machineState});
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
        }
        this.running = false;
        this.machineState.psw = 0;
        // Once done, this updates the UI
        this._view?.show?.(true);
        this._view?.webview.postMessage({ type: 'vm-termination', machineState: this.machineState});
    }


    //runner for when step button pressed
    public runInterpreterSBS() {
        //The two code lines below execute instructions
        try {
            let ranInstruction = execute(this.machineState);
            if(!ranInstruction) this.machineState.psw = 0;
        } catch (e) {
            this.displayError(e as Error);
        }
        
        

        // Once done, this updates the UI
        this._view?.show?.(true);
        this._view?.webview.postMessage({ type: 'vm-run-update', machineState: this.machineState});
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
        this._view?.webview.postMessage({ type: 'vm-run-update', machineState: this.machineState});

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
            this._view.webview.postMessage({ type: 'vm-run-update', machineState: this.machineState});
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
    if (!editor) return '';
    
    const selection = editor.selection;
    if (selection && !selection.isEmpty) {
        const selectionRange = new vscode.Range(selection.start.line, 0, selection.end.line, 72);
        const highlighted = editor.document.getText(selectionRange);
        return highlighted;
    }
    return '';
}
