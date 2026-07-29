# Forge

This is the README for Forge, or the High Level Assembler Interpreter for VScode. 
Please read the Docs if more detailed info is needed.

## Features

FORGEⁿ features that are currently available:

• Most components of virtual machine:
• Memory array
• 15 general purpose registers
• PSW
• Array for parsed DSECT
• Array for parsed CSECT
• List of defined constants, variables and their offsets into virtual memory
• Ability to print output to virtual SYSOUT
• Various machine states to handle functions of the interpreter:
• Running
• Stopped
• Serialize Message (for errors)
• Reset
• UI front-end with interactive registers, memory, and buttons to control machine state. All components
of virtual machine are visible in the front-end for easier debugging and understanding of how your
assembly affects the registers and memory.
• DSECT and CSECT parser, and a pre-processor before execute step
• Structure for breaking down each instruction, DC, and DS into component parts (operand, base reg,
name, type, etc.)
• 40 working instructions (31-bit)
• Basic error messaging for common condition codes before and during execution
• Simple .vsix install process (on Visual Studio Marketplace when generally available)

## Requirements

    "regex": "^6.0.1"

## Extension Usage

1. With an assembly file open, highlight an area, then right-click and select Load Assembly Code.

The CSECT and DSECT prior to the highlighted code is processed, adding defined constants and
storage to memory, and processing any adds or drops that may happen before the starting PSW in
execution logic.

The front-end is opened by the extension, allowing you to see your selected code with an arrow
indicating current working instruction.

You are also able to see working memory (in JSON, Field, and Memory formats), registers, and Run,
Step, Clear, and Switch to WTO buttons.


2. If you want to change any register values before the program runs, set them in this front-end view.


3. To begin executing your code, click either Run or Step:

Run
Runs the entire highlighted section of code

Step
Executes one step

Registers, PSW, current/next instruction pointer, and memory update live as either option executes.

Note If a WTO is issued in the assembly code that is running, it appears in the WTO output tab.
To view this tab, click Switch to WTO

## Running in dev environment

Run:
    npm install

This will install dependencies for the extension and the ui/ sub-project. You can run ```npm run build``` to build both the UI and extension. In order to run the extension, press F5 to 
open up the VS Code development host. 

In order to automatically update UI changes, run ```npm run watch-ui``` in a command line from the root project directory. Then press F5 to run the extension. UI changes will 
automatically recompile, and should update in the development host automatically. 

## Known Issues

Register display breaks on very thin windows, a fix for this is being worked on.

## Release Notes


### 0.1.1

Initial Hackathon Release

### 0.1.2

Second Hackathon Release

### 1.1.0

4/16 Initial Test Pre-Release Build!

### 1.1.1

7/14 Pre-Release Build 2! With a lot of small bug fixes and smaller file size.
New Features: 
- UI Overhaul
- Resizing of each of the panel elements using a draggable divider
- Proper scaling at all sizes, as well as a lot of size handling functions
- Dynamic resizing of memory and register views, which both allow more horizontal elements at wider screen sizes
- WTO notification dot
- Memory, registers, and field values now all accept inputs and update immediately in memory
- Toggle buttons and functionality for char, decimal, and binary views for memory, registers and field views
- Code view now scrolls to PSW location on jump or instruction execution
- Added accent color switching button with default colors that match the ISPF colors
- Added tutorial button, which gives an explanation of each function in the UI
- Added breakpoints
- Memory change highlighting


### 1.1.2

7/14 Pre-Release Build 3! Many new features
New Features: 
- EBCDIC Translation: Machine now internally uses EBCDIC instead of ASCII, translating it before prints to handle X86 text
- Added new instructions, CLC, CLR, BASR, BAL, BC, BCR, BCTR
- Added Shift instructions SLL, SRL, SLA, and SRA
- Added Packed Decimal instructions ZAP, AP, SP, CP, MP, DP, PACK, UNPK
- Registers are now basic integers and can be defined by equates
- Equates now has its own tab to see equated fields
- Memory view now has spaces between Fullwords
- DSECTS now work in any location, not just the bottom of the file
- Changing values in memory now accurately reflects field highlighting and vice-versa
- Condition Code register is now visible in the UI
- Step backward button now implemented using a snapshot of the machine for each instruction executed
- Syntax highlighting of assembly in code view
- Many small bugfixes

---
