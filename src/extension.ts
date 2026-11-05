// The module 'vscode' contains the VS Code extensibility API
// Import the module and reference it with the alias vscode in your code below
import * as vscode from 'vscode';
import AsmViewProvider from './AsmViewProvider';
import { execute } from './execute';

// This method is called when your extension is activated
// Your extension is activated the very first time the command is executed
export function activate(context: vscode.ExtensionContext) {

	
	// Set up initial webview for display, only says to highlight and pick an option
    const provider = new AsmViewProvider(context.extensionUri, context.workspaceState);
	
    context.subscriptions.push(
		vscode.window.registerWebviewViewProvider(AsmViewProvider.viewType, provider, {
			// Keep the webview alive while its panel is hidden. Otherwise VS Code destroys it after a
			// while and rebuilds it on the next show, which is when the panel could come back blank.
			webviewOptions: { retainContextWhenHidden: true }
		})
    );
	
	
    // The commands have been defined in the package.json file
    // This command parses the DSECT, creates memory and loads the jsonified output into the DSECT section
    var disposable = vscode.commands.registerCommand('hlasmtest.loaddsect', () => {
		
		// Display a message box to the user
        vscode.window.showInformationMessage('Processing DSECT and loading into interpreter...');
		
        //Open panel for registers/instructions
        vscode.commands.executeCommand("hlasmview.focus");
		
        provider.interpret_dsect();
		
		execute(provider.machineState);

    });

    
    // This command parses the DSECT, creates memory and loads the jsonified output into the DSECT section
    var disposable = vscode.commands.registerCommand('hlasmtest.loadcsect', () => {
		
		// Display a message box to the user
        vscode.window.showInformationMessage('Loading code into interpreter...');
		
        provider.interpret_code();

        //Open panel for registers/instructions
        vscode.commands.executeCommand("hlasmview.focus");
		
		//execute(provider);

    });


    context.subscriptions.push(disposable);
}


// This method is called when your extension is deactivated
export function deactivate() { }
