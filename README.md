# Gait

This is the README for Gait, or the High Level Assembler Interpreter for VScode. 
Please read the Docs if more detailed info is needed.

## Features

Gait features that are currently available:

• Most components of virtual machine:
• Memory array
• 15 general purpose registers
• PSW
• Array for parsed DSECT
• Array for parsed CSECT
• List of defined constants, variables and their offsets into virtual memory
• Ability to print output to virtual SYSOUT
• Sequential file I/O with DCB, OPEN, GET, PUT and CLOSE. The DD tab assigns each DD name to a file on your computer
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

## License

Copyright 2025 21CS

Licensed under the [Apache License, Version 2.0](https://www.apache.org/licenses/LICENSE-2.0). The full text is also included in the `LICENSE` file.

## Release Notes


### 0.1.1

>Initial Hackathon Release

### 0.1.2

>Second Hackathon Release

### 1.1.0

>4/16 Initial Test Pre-Release Build!

### 1.1.1 - 7/14/26 -Pre-Release Build 2! With a lot of small bug fixes and smaller file size.


>#### New Features: 
>- UI Overhaul
>- Resizing of each of the panel elements using a draggable divider
>- Proper scaling at all sizes, as well as a lot of size handling functions
>- Dynamic resizing of memory and register views, which both allow more horizontal elements at wider screen sizes
>- WTO notification dot
>- Memory, registers, and field values now all accept inputs and update immediately in memory
>- Toggle buttons and functionality for char, decimal, and binary views for memory, registers and field views
>- Code view now scrolls to PSW location on jump or instruction execution
>- Added accent color switching button with default colors that match the ISPF colors
>- Added tutorial button, which gives an explanation of each function in the UI
>- Added breakpoints
>- Memory change highlighting


### 1.1.2 - 7/29/26 - Pre-Release Build 3! Many new features

>#### New Features: 
>- EBCDIC Translation: Machine now internally uses EBCDIC instead of ASCII, translating it before prints to handle X86 text
>- Added new instructions, CLC, CLR, BASR, BAL, BC, BCR, BCTR
>- Added Shift instructions SLL, SRL, SLA, and SRA
>- Added Packed Decimal instructions ZAP, AP, SP, CP, MP, DP, PACK, UNPK
>- Registers are now basic integers and can be defined by equates
>- Equates now has its own tab to see equated fields
>- Memory view now has spaces between Fullwords
>- DSECTS now work in any location, not just the bottom of the file
>- Changing values in memory now accurately reflects field highlighting and vice-versa
>- Condition Code register is now visible in the UI
>- Step backward button now implemented using a snapshot of the machine for each instruction executed
>- Syntax highlighting of assembly in code view
>- Many small bugfixes


### 1.1.3 - 8/12/26 - Pre-Release Build 4: Memory Build out, Machine Code, and More!

>#### General: 
>- Improved error messaging
>- Entire module loading now accounted for. Ctrl + a (to highlight all) and loading code now works properly
>- Added screen to submit bug reports and feature requests, updated tutorial to show recent changes
>- DSECT names now persist at top of field panel to show which DSECT fields user is looking at
>- Modules without an explicitely defined CSECT or DSECT now work
>- All demos now run completely
>- New demos
>- Stop Button is now red
>
>#### Saving/Restoring Registers:
>- Default savearea now provided in R13 on program load
>- Save/restore caller registers routine now supported
>- Linkage stack added as an alternative to savearea
>- BAKR and PR instructions added and work with linkage stack
>
>#### Memory Changes:
>- Storage macro now returns address of storage area in R1
>- Save area for saving caller register is visible in the memory view as \*SAVE AREA\*
>- Memory panel now scrolls to changed locations, and will switch to the DSECT being updated
>
>#### CSECT / Code View Changes: 
>- Code view now shows entire module, graying out areas not highlighted by user or part of a CSECT
>- Multiple CSECT support, and dropdown selector for CSECTS
>- Branching between CSECTS for subroutines using BASR now supported
>- Branch/jump instructions can now leave the boundary of the highlighted area. Only leaving the area without a branch or exiting to entry address will cause program end now.
>- Implemented fuzzy search for code panel
>
>#### Machine / Object Code Changes:
>- Machine code is now generated using mnemonics from each instructions object, and the provided operands
>- Machine code exists in a real place in memory, visible in 'object' tab in the code panel
>- View for object code shows address, machine code in hex, and associated assembly code
>- Queued instruction is also highlighted in object view
>
>#### Instruction Changes:
>- Added all extended branching instructions: BM, BNM, BO, BNO, BNP, BNZ, BE, BNE, BH, BL, BNH, BNL, BZ, BP, and BM
>- Added STM and LM for caller registers routine
>- XC, ST, and BR now use register offsets and work properly
>- YREGS macro support added
>- WTO now supports character literals
>
>#### Bug fixes: 
>- Bug causing code to load incorrectly on first launch fixed
>- Fix for frontend delay - UI updates now have a buffer, and will skip updates if necessary during run to keep up with backend execution
>- Register displacement and displacement multiples now supported for all instructions with D(B) in their format
>- If code contains records over 72 or 80 characters, a divider line will show up at those columns for the whole module
>- Fixes for header instructions (title ,equ, and DCBD directives) causing parsing error
>- Queued instruction no longer shows inline comments
>- DSECTS with no fields (such as the save area) no longer show as an empty section in the Fields view
>- Equates view now shows all equates, not just register EQUs

---


### 1.1.4 - 9/21/26 - Renamed to Gait

>#### General:
>- Forge is now **Gait**. The extension ID is now `21CS.gait`, so uninstall the old Forge extension before installing this one
>- New Gait logo and icon
>- Released under the Apache License 2.0
>- The description box on the bug report screen now starts at 4 lines tall instead of filling the panel
>- Supported instructions reference trimmed and checked against the current instruction set

