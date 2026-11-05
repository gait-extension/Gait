import IMachineState, { RegisterName } from "./IMachineState";

/**
 * machine.parsedCode[machine.psw].codeLine.operationLine is output by the very first parsing step -- Just split by label / operation / operands
 * 
 * Including lineNum might be nice as well
 */
export interface CodeLine {
    lineNum: number;
    label: string;
    operation: string;
    operands: string;
    rawCode: string;
}

/**
 * Instruction represents an actual executable machine code instruction -- final output of parsing should be an array of instructions
 */
export interface Instruction {
    codeLine: CodeLine;
    spec: InstructionSpec;
    operands: Operand[];
    offset: number;
    bytelength: number; // necessary? Can be found in instruction.spec.format.length
    // Set for the I/O macros (OPEN, CLOSE, GET, PUT), whose operands don't fit the normal operand
    // types. See IoMacros.ts.
    macro?: { kind: 'OPEN' | 'CLOSE' | 'GET' | 'PUT', modes?: ('INPUT' | 'OUTPUT' | 'EXTEND')[] };
}

/**
 * OperandType for any machine instruction operand - this is determined by the instruction format (usually)
 */
export type OperandType = "register" | "base-displacement" | "base-displacement-length" | "immediate" | "inline-const-str" |
                          "inline-const-num" | "inline-const-packed";  //Operand type

/**
 * Real instruction operand -- All operands ultimately resolve to:
 * 
 *      - baseReg - A general register used at execution time to form an Effective Address.
 * 
 *      - indexReg - One of the general purpose registers 1 through 15 specified by the index register specification digit in an RX-Type Instruction.
 * 
 *      - displacement - An unsigend 12-bit integer field in an addressing halfword used in generating Effective Addresses.
 * 
 *      - immediate value (Immediate Operand) - An instruction's operand contained in a field of the instruction itself.
 * 
 *      - mask - (conditional branches, ICM, etc)
 *               (1) A bit in an instruction controlling its behavior.
 *               (2) A bit in the FPCR controlling the actions to be
 *                   taken when an exception condition occurs. 
 *               (3) The program mask in the PSW.  
 * 
 *              (conditional branches, ICM, etc)
 *              
 * 
 * I figure we always fill out all fields and initialize them to zero. This way the execution side doesn't have to do stupid
 * TS type checking. The execution will only be using fields that the parser has already validated are present.
 */
export interface Operand {
    operandStr: string;                             //Operand text
    operandType: OperandType;
    baseReg: RegisterName;
    indexReg: RegisterName;
    displacement: number;
    length: number;
    immediate: number;
    mask: number;
    constStr?: string;       //Field used for text inline consts and Jumps
}

/**
 * Info on defining an instruction.
 * 
 * Thoughts on putting the code to execute directly in the function definition?
 * 
 * See the 'execution' definition below. Take machine and operands as parameter, don't return anything, just modify machine state. 
 * 
 * Could also return a number: 0 for success, xxx for ABEND like 0x0C1, 0x0C4, etc.
 */
export interface InstructionSpec {
    mnemonic: string;
    name?: string;               // not necessary
    format: InstructionFormat;
    /**
     * The machine opcode this mnemonic assembles to (see Encode.encodeInstruction). Its width
     * depends on the format, as in the real architecture - S/360 opcodes are one byte, later
     * formats split or extend them:
     *
     *  - RR / RX / RS / SS   one byte                                    (`LR` -> 0x18)
     *  - RRE                 two leading bytes                           (`AGR` -> 0xB908)
     *  - RI-a / RIL-a        12 bits: byte + nibble sharing byte 2 with R1 (`AHI` -> 0xA7A)
     *  - RXY-a               16 bits split: high byte leads, low trails   (`LLC` -> 0xE394)
     *  - My-Jump             whole first halfword, fixed mask baked in    (`JZ` -> 0xA784)
     *  - My-Branch           BCR's byte; unconditional mask implied
     *  - WTO / Macro-Obtain  the SVC the macro reduces to                 (`WTO` -> 0x0A23)
     *
     * Absent for DS/DC, which generate data rather than code.
     */
    opcode?: number;
    /**
     * For a branch whose 4-bit condition mask is fixed by the MNEMONIC rather than written as an
     * operand - every extended mnemonic (`BE` -> 8, `BNE` -> 7, `BH` -> 2, ...) plus the
     * unconditional forms (`B`/`BR`/`J` -> 15). The encoder places it in the instruction's mask
     * field and execute.ts tests it against the condition code, so the two can't disagree.
     * Absent for BC/BCR, which take the mask as a real operand.
     */
    conditionMask?: number;
    opCode?: OperandType[];            //Put in for future use
    execution?: (machine: IMachineState, operands: Operand[]) => void;
}

/**
 * Details on an instruction format. Basically what operands to expect for parsing, and instruction length for execution. 
 */
export interface InstructionFormat {
    formatName: string;           //String of the format
    operandTypes: OperandType[];  //List of operands for format
    length: number;      //Instruction length, in bytes
}


/**
 * Used internally by the parser to represent a Symbol.
 * 
 * The symbol.codeLine.label field is the symbol name.
 * I THINK symbol.codeLine.operation would determine what 'type' of symbol it is, thus determining
 * how to resolve the symbol. For instance, machine instructions are a type of symbol that have a length
 * immediately upon recognition, but their offset may not be known immediately:
 *      1) An ORG above it that depends on a lower symbol would shift it
 *      2) A DC statement above it can depend on lower symbols that would shift it
 *      3) A LTORG may have a literal using a length of a lower symbol as well
 * 
 * However, a DS also has an offset and length, but both may be dependent on later symbols.
 * EQU is the same story.
 * 
 * Based on this link:
 * https://www.ibm.com/docs/en/hla-and-tf/1.6.0?topic=statements-equ-instruction
 * 
 * It seems like EQU can also essentially define a new symbol like DS:
 * A   DS   CL40
 * B   EQU  A,20,C'X'
 * 
 * This defines B to be the same address (or offset) as A, but a length field of 20, and a type of X.
 * I think it's equivalent to this:
 * A   DS   CL40
 *     ORG  A
 * B   DS   XL20
 *     ORG  A+L'A
 * 
 * The MACRO directive is also different, because the operands of it become symbols themselves...
 * 
 * The 'parsed' field I think can be dependent on the type of symbol being parsed. It can be a data structure that makes it easy to
 * evaluate a particular kind of symbol is resolved or not or it could be unused. Up to the implementer.
 * 
 * You can cast it as needed like: `  let myFmtObject: MyFmtInterface = symbol.parsed as MyFmtInterface   `
 */
export interface SymbolEntry {
    // All these fields should be fillable when we create the symbol
    name: string;            // Label of symbol
    codeLine: CodeLine;      // Line of code the symbol came from
    nearestCSECT: string;    // or DSECT -- for certain uses of a symbol, a register may be necessary, in which case the USING of a CSECT or DSECT is how we get it
    resolved: boolean;
    parsed: any;       // allow for symbol-specific parsing -- this could be populated before it's resolved to make evaluation value easier
    datatype: string;        // 'character', 'fullword', 'hex', etc. - relevant to certain instructions

    // These fields may require iteration. When we know both of these values, the symbol is resolved.
    // Should we include a multiplier as well? DS and DC can have multipliers, but their 'length' used in something like
    // MVC/PACK/UNPK will still just be the length attribute, not length*multiplier. 
    offset: number;
    length: number;
}

/**
 * Object for DSECT table in parser/preprocessor 
 * 
 * Moved from DsectParser.ts
 *  
 */
export interface DSinterface {
    Name: string;       //Label name
    DStype: string;     
    bytelength: number;
    multiplier: number;
    length?: number;          //optional
    offset: number;
    value?: number;            //optional, only for defined constants
                               //containing values i.e F'125'
                               //would contain value 125.
    isDC: boolean;             //Validates if label associated is a declared constant
    
}

export interface DCinterface {
    Name: string;
    DCtype: string;
    //types include C, B, F,,  X, A, P(decimal)
    Value: string;
}

/**
 * USING array entry type for CSECT parsing 
 */
/**
 * One constant in a CSECT's literal pool - a `=F'0'` / `=C'Hello'` reference the assembler emitted
 * as real bytes in storage (see CsectParser's computeCsectLayout/encodeLiteral). Lives here rather
 * than in CsectParser so IMachineState can carry these to the webview without a circular import.
 */
export interface LiteralEntry {
    text: string;        // as written, e.g. "=F'0'" - also the pool's dedup key
    offset: number;      // byte offset within the CSECT
    bytelength: number;
    bytes: number[];     // assembled value, as placed into memory
}

export interface UsingEntry {
    dsectName: string;        //DSECT name to look at
    usingReg: RegisterName;   //Register DSECT is USING
    // `USING *,reg` only: the CSECT-relative offset the statement sat at - the address `reg` is
    // promised to hold at runtime (normally from a `BALR reg,0` above it). A symbol at offset F
    // then encodes as displacement F - baseOffset. Absent for a named DSECT, whose fields are
    // already offsets from its own start.
    baseOffset?: number;
}