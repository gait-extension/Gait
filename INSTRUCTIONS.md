# Supported Instructions

Reference for every mnemonic registered in `src/suppportedInstructions.ts`. Each entry uses the same layout: full name, format, operands, what it does, and how the TypeScript interpreter's behavior differs from real z/Architecture hardware.

## How to read this

- **Format** names starting with a real IBM designation (RX-a, RR, RRE, SS-a, SS-b, RI-a, RIL-a, RXY-a, RS-a) match the real instruction format of that name. `SS-a` is the real "SS-1" shape (one shared length, e.g. MVC/XC/CLC); `SS-b` is the real "SS-2" shape (two independent lengths, the packed-decimal/PACK/UNPK instructions). Formats named **My-Branch**, **My-Jump**, **WTO**, and **Dummy** are not real IBM formats — they're custom shapes invented for this interpreter's label-based control flow and I/O.
- **Operands** are always required in this interpreter — there's no support for omitting an operand a real instruction might make optional.
- The interpreter has no interrupts, storage protection, access registers, or a real byte-addressed instruction stream — the PSW is a plain index into an array of already-parsed instructions, and branch targets are resolved either through a register holding that index (BR, BASR, BCR, BCTR) or through a label name (J/JZ/JNZ, BAS) rather than a true effective address.
- Condition code meanings throughout: 0 = zero/equal, 1 = negative/low, 2 = positive/high, 3 = overflow.
- A few registered mnemonics below have **no execution logic at all** — they parse successfully but do nothing when run. These are called out explicitly rather than glossed over.

---

## Fixed-Point Arithmetic

#### `A` — Add (32)
| | |
|---|---|
| **Format** | RX-a |
| **Operands** | op1: register (accumulator); op2: storage operand or `=F'...'` literal |
| **Function** | op1 = op1 + op2 (32-bit signed), sets CC 0-3 |
| **Implementation notes** | Matches real hardware; no distinction between fixed-point overflow interrupt and CC=3 (interrupts aren't modeled) |

#### `AR` — Add Register
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1, op2: registers |
| **Function** | op1 = op1 + op2 (32-bit signed), sets CC 0-3 |
| **Implementation notes** | Matches real hardware |

#### `AHI` — Add Halfword Immediate
| | |
|---|---|
| **Format** | RI-a |
| **Operands** | op1: register; op2: 16-bit signed immediate |
| **Function** | op1 = op1 + sign-extended op2, sets CC 0-3 |
| **Implementation notes** | Matches real hardware; the immediate's width isn't validated at parse time (a value outside 16-bit signed range is accepted and just sign-extended from whatever was typed) |

#### `AGR` — Add (64-bit register)
| | |
|---|---|
| **Format** | RRE |
| **Operands** | op1, op2: registers |
| **Function** | Real hardware: op1 = op1 + op2 as full 64-bit values |
| **Implementation notes** | **Not implemented** — registered but has no case in `execute.ts`; running it silently does nothing except advance the PSW |

#### `S` — Subtract (32)
| | |
|---|---|
| **Format** | RX-a |
| **Operands** | op1: register; op2: storage operand or `=F'...'` literal |
| **Function** | op1 = op1 - op2 (32-bit signed), sets CC 0-3 |
| **Implementation notes** | Matches real hardware |

#### `SR` — Subtract Register
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1, op2: registers |
| **Function** | op1 = op1 - op2 (32-bit signed), sets CC 0-3 |
| **Implementation notes** | Matches real hardware |

#### `SGR` — Subtract (64-bit register)
| | |
|---|---|
| **Format** | RRE |
| **Operands** | op1, op2: registers |
| **Function** | Real hardware: op1 = op1 - op2 as full 64-bit values |
| **Implementation notes** | **Not implemented** — registered but has no case in `execute.ts`; a no-op at runtime |

#### `SLFI` — Subtract Logical Immediate (fullword)
| | |
|---|---|
| **Format** | RIL-a |
| **Operands** | op1: register; op2: 32-bit immediate |
| **Function** | op1 = op1 - op2 unsigned (logical), sets CC 0-3 per logical-subtract rules |
| **Implementation notes** | Matches real hardware's logical CC rules (borrow/zero based, not sign based) |

#### `SLR` — Subtract Logical Register
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1, op2: registers |
| **Function** | op1 = op1 - op2 unsigned (logical), sets CC 0-3 |
| **Implementation notes** | Matches real hardware |

#### `M` — Multiply (32)
| | |
|---|---|
| **Format** | RX-a |
| **Operands** | op1: even register of a register pair; op2: storage operand or `=F'...'` literal |
| **Function** | (op1, op1+1) = op1+1 × op2, a 64-bit signed product split across the register pair |
| **Implementation notes** | Matches real hardware, including the even-register-pair requirement (checked, throws ABEND S0C1 if violated) |

#### `MR` — Multiply Register
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1: even register of a register pair; op2: register (multiplier) |
| **Function** | (op1, op1+1) = op1+1 × op2, a 64-bit signed product |
| **Implementation notes** | Matches real hardware |

#### `D` — Divide (32<-64)
| | |
|---|---|
| **Format** | RX-a |
| **Operands** | op1: even register of a register pair (dividend); op2: storage operand or `=F'...'` literal (divisor) |
| **Function** | Divides the 64-bit (op1, op1+1) pair by op2; op1 = remainder, op1+1 = quotient |
| **Implementation notes** | Matches real hardware's register placement; doesn't raise a divide-exception ABEND for divisor=0 or a quotient too large for 32 bits — BigInt division just proceeds |

#### `DR` — Divide Register
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1: even register of a register pair (dividend); op2: register (divisor) |
| **Function** | Divides the 64-bit (op1, op1+1) pair by op2; op1 = remainder, op1+1 = quotient |
| **Implementation notes** | Same divide-by-zero/overflow gap as `D` |

---

## Compare

#### `C` — Compare (32)
| | |
|---|---|
| **Format** | RX-a |
| **Operands** | op1: register; op2: storage operand or `=F'...'` literal |
| **Function** | Compares op1 to op2 as signed 32-bit values, sets CC 0/1/2 |
| **Implementation notes** | Matches real hardware |

#### `CR` — Compare Register
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1, op2: registers |
| **Function** | Compares op1 to op2 as signed 32-bit values, sets CC 0/1/2 |
| **Implementation notes** | Matches real hardware |

#### `CGR` — Compare (64-bit register)
| | |
|---|---|
| **Format** | RRE |
| **Operands** | op1, op2: registers |
| **Function** | Real hardware: compares op1 to op2 as signed 64-bit values |
| **Implementation notes** | **Not implemented** — registered but has no case in `execute.ts`; a no-op at runtime |

#### `CLC` — Compare Logical (Character)
| | |
|---|---|
| **Format** | SS-a |
| **Operands** | op1: storage operand with length; op2: storage operand (shares op1's length) |
| **Function** | Byte-by-byte unsigned comparison of the two fields, sets CC 0/1/2 on the first differing byte |
| **Implementation notes** | Matches real hardware |

#### `CLR` — Compare Logical Register
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1, op2: registers |
| **Function** | Compares op1 to op2 as unsigned 32-bit values, sets CC 0/1/2 |
| **Implementation notes** | Matches real hardware |

#### `CLGR` — Compare Logical (64-bit register)
| | |
|---|---|
| **Format** | RRE |
| **Operands** | op1, op2: registers |
| **Function** | Compares op1 to op2 as unsigned 64-bit values, sets CC 0/1/2 |
| **Implementation notes** | The only 64-bit RRE instruction that's actually implemented — reuses the 32-bit compare logic with `bits: 64`, otherwise matches real hardware |

---

## Logical / Bitwise

#### `XR` — Exclusive Or Register
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1, op2: registers |
| **Function** | op1 = op1 XOR op2, sets CC 0/1 (zero or not) |
| **Implementation notes** | Matches real hardware |

#### `XGR` — Exclusive Or (64-bit register)
| | |
|---|---|
| **Format** | RRE |
| **Operands** | op1, op2: registers |
| **Function** | Real hardware: op1 = op1 XOR op2 as full 64-bit values |
| **Implementation notes** | **Not implemented** — registered but has no case in `execute.ts`; a no-op at runtime |

#### `XC` — Exclusive Or (Character)
| | |
|---|---|
| **Format** | SS-a |
| **Operands** | op1: storage operand with length; op2: storage operand (shares op1's length) |
| **Function** | Byte-by-byte XOR of op2 into op1, sets CC 0/1 (result all-zero or not) |
| **Implementation notes** | Matches real hardware, including the classic `XC FIELD,FIELD` self-clear idiom |

#### `OR` — Or Register
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1, op2: registers |
| **Function** | op1 = op1 OR op2, sets CC 0/1 |
| **Implementation notes** | Matches real hardware |

#### `OGR` — Or (64-bit register)
| | |
|---|---|
| **Format** | RRE |
| **Operands** | op1, op2: registers |
| **Function** | Real hardware: op1 = op1 OR op2 as full 64-bit values |
| **Implementation notes** | **Not implemented** — registered but has no case in `execute.ts`; a no-op at runtime |

#### `NGR` — And (64-bit register)
| | |
|---|---|
| **Format** | RRE |
| **Operands** | op1, op2: registers |
| **Function** | Real hardware: op1 = op1 AND op2 as full 64-bit values |
| **Implementation notes** | **Not implemented** — registered but has no case in `execute.ts`; a no-op at runtime |

---

## Data Movement

#### `L` — Load (32)
| | |
|---|---|
| **Format** | RX-a |
| **Operands** | op1: register; op2: storage operand |
| **Function** | Loads a fullword from memory into op1 |
| **Implementation notes** | Matches real hardware |

#### `LR` — Load Register
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1, op2: registers |
| **Function** | op1 = op2 |
| **Implementation notes** | Matches real hardware |

#### `LA` — Load Address
| | |
|---|---|
| **Format** | RX-a |
| **Operands** | op1: register; op2: storage operand (address form, not dereferenced) |
| **Function** | Loads the computed base+index+displacement value itself into op1, rather than the memory contents at that address |
| **Implementation notes** | Matches real hardware's "load the address, don't dereference it" behavior |

#### `LHI` — Load Halfword Immediate
| | |
|---|---|
| **Format** | RI-a |
| **Operands** | op1: register; op2: 16-bit signed immediate |
| **Function** | Sign-extends op2 to 32 bits and replaces the entirety of op1 with it |
| **Implementation notes** | Matches real hardware; sets no condition code either way |

#### `LGR` — Load Register (64-bit)
| | |
|---|---|
| **Format** | RRE |
| **Operands** | op1, op2: registers |
| **Function** | Real hardware: op1 = op2 as a full 64-bit copy |
| **Implementation notes** | **Not implemented** — registered but has no case in `execute.ts`; a no-op at runtime |

#### `LTR` — Load and Test Register
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1, op2: registers |
| **Function** | op1 = op2, and sets a condition code reflecting op2's value |
| **Implementation notes** | Real hardware sets CC 0/1/2 (zero/negative/positive). This implementation derives CC via a bitwise AND-with-itself trick, which only ever yields CC 0 (zero) or CC 1 (nonzero) — a positive nonzero value incorrectly reports CC 1 instead of CC 2 |

#### `LLC` — Load Logical Character
| | |
|---|---|
| **Format** | RXY-a |
| **Operands** | op1: register; op2: storage operand (1 byte) |
| **Function** | Loads a single byte from memory into op1 |
| **Implementation notes** | Real hardware zero-extends the byte across the *entire* register, discarding whatever was there before. This implementation instead preserves op1's existing upper 24 bits and only replaces the low byte — closer to a byte-insert than a true zero-extending load |

#### `ST` — Store (32)
| | |
|---|---|
| **Format** | RX-a |
| **Operands** | op1: register; op2: storage operand |
| **Function** | Stores op1's fullword value to memory |
| **Implementation notes** | Matches real hardware |

#### `STH` — Store Halfword
| | |
|---|---|
| **Format** | RX-a |
| **Operands** | op1: register; op2: storage operand |
| **Function** | Stores op1's low-order halfword to memory |
| **Implementation notes** | Matches real hardware |

#### `STC` — Store Character
| | |
|---|---|
| **Format** | RX-a |
| **Operands** | op1: register; op2: storage operand |
| **Function** | Stores op1's low-order byte to memory |
| **Implementation notes** | Behavior matches real STC (Store Character); the `name` field in `suppportedInstructions.ts` mislabels it "Store Halfword" — cosmetic only, the actual write is one byte |

#### `MVC` — Move (Character)
| | |
|---|---|
| **Format** | SS-a |
| **Operands** | op1: storage operand with length (destination); op2: storage operand or `=C'...'` literal (source) |
| **Function** | Copies op1's length worth of bytes from op2 to op1 |
| **Implementation notes** | Matches real hardware; a `=C'...'` literal source is converted from ASCII to EBCDIC as it's written, same as real assembled character literals |

---

## Shift

#### `SLL` — Shift Left Logical (32)
| | |
|---|---|
| **Format** | RS-a |
| **Operands** | op1: register; op2: shift count (base-displacement arithmetic, not a memory read) |
| **Function** | Shifts op1 left by the low 6 bits of the computed count; zeros shift in, bits shifted out are lost |
| **Implementation notes** | Matches real hardware; sets no condition code |

#### `SRL` — Shift Right Logical (32)
| | |
|---|---|
| **Format** | RS-a |
| **Operands** | op1: register; op2: shift count (base-displacement arithmetic) |
| **Function** | Shifts op1 right logically; zeros shift in, no sign extension |
| **Implementation notes** | Matches real hardware; sets no condition code |

#### `SLA` — Shift Left Algebraic (32)
| | |
|---|---|
| **Format** | RS-a |
| **Operands** | op1: register; op2: shift count (base-displacement arithmetic) |
| **Function** | Shifts op1 left, preserving the sign bit; sets CC 3 if a significant bit disagrees with the sign as it's shifted out (fixed-point overflow), otherwise CC 0/1/2 |
| **Implementation notes** | Matches real hardware |

#### `SRA` — Shift Right Algebraic (32)
| | |
|---|---|
| **Format** | RS-a |
| **Operands** | op1: register; op2: shift count (base-displacement arithmetic) |
| **Function** | Shifts op1 right, sign-extending; sets CC 0/1/2 (can never overflow) |
| **Implementation notes** | Matches real hardware |

---

## Packed Decimal

#### `ZAP` — Zero and Add Packed
| | |
|---|---|
| **Format** | SS-b |
| **Operands** | op1: packed storage operand (destination, own length); op2: packed storage operand or `=P'...'` literal (source) |
| **Function** | Replaces op1 entirely with op2's value, re-packed to op1's own length; sets CC 0/1/2/3 (3 = overflow, takes priority over sign) |
| **Implementation notes** | Matches real hardware, including high-order-digit truncation on overflow |

#### `AP` — Add Packed
| | |
|---|---|
| **Format** | SS-b |
| **Operands** | op1: packed storage operand (accumulator); op2: packed storage operand or `=P'...'` literal |
| **Function** | op1 = op1 + op2 as packed decimal, sets CC 0/1/2/3 |
| **Implementation notes** | Matches real hardware |

#### `SP` — Subtract Packed
| | |
|---|---|
| **Format** | SS-b |
| **Operands** | op1: packed storage operand; op2: packed storage operand or `=P'...'` literal |
| **Function** | op1 = op1 - op2 as packed decimal, sets CC 0/1/2/3 |
| **Implementation notes** | Matches real hardware |

#### `CP` — Compare Packed
| | |
|---|---|
| **Format** | SS-b |
| **Operands** | op1, op2: packed storage operands or `=P'...'` literals |
| **Function** | Compares the two decimal values, sets CC 0/1/2 (read-only, no write) |
| **Implementation notes** | Matches real hardware |

#### `MP` — Multiply Packed
| | |
|---|---|
| **Format** | SS-b |
| **Operands** | op1: packed storage operand (multiplicand/product); op2: packed storage operand or `=P'...'` literal (multiplier, must be ≤8 bytes and shorter than op1) |
| **Function** | op1 = op1 × op2 as packed decimal; sets no condition code |
| **Implementation notes** | Enforces the multiplier length/width rule (throws ABEND S0C6 otherwise), matching real hardware's specification-exception check; doesn't separately enforce that op1 has enough leading zero digits to hold the product, unlike real hardware |

#### `DP` — Divide Packed
| | |
|---|---|
| **Format** | SS-b |
| **Operands** | op1: packed storage operand (dividend, split in place into quotient+remainder); op2: packed storage operand or `=P'...'` literal (divisor, must be ≤8 bytes and shorter than op1) |
| **Function** | Divides op1 by op2; the quotient overwrites op1's high-order bytes and the remainder its low-order bytes. Sets no condition code |
| **Implementation notes** | Matches real hardware's field-splitting layout and specification-exception checks; also throws for a zero divisor (ABEND S0C9) |

#### `PACK` — Pack
| | |
|---|---|
| **Format** | SS-b |
| **Operands** | op1: packed storage operand (destination); op2: zoned storage operand (source, one digit per byte) |
| **Function** | Converts a zoned decimal field to packed decimal; sets no condition code |
| **Implementation notes** | Matches real hardware, including truncating/zero-padding when op1 and op2's digit counts differ; doesn't validate that op2's digit nibbles are actually 0-9, same as real PACK |

#### `UNPK` — Unpack
| | |
|---|---|
| **Format** | SS-b |
| **Operands** | op1: zoned storage operand (destination); op2: packed storage operand (source) |
| **Function** | Converts a packed decimal field back to zoned decimal; sets no condition code |
| **Implementation notes** | Matches real hardware, including the "overpunch" quirk — the destination's last byte gets the source's sign nibble as its zone, so it reads as a letter rather than a digit when displayed as EBCDIC text |

---

## Branching

#### `BR` — Branch (Register)
| | |
|---|---|
| **Format** | My-Branch (custom) |
| **Operands** | op1: register (holds the target as a parsed-code index) |
| **Function** | Sets the PSW to the value held in op1 |
| **Implementation notes** | Real BR is an assembler extended mnemonic for `BCR 15,Rn` (unconditional). Here it's its own pseudo-instruction, and the register's value is a direct index into the parsed instruction array, not a real memory address |

#### `B` — Branch (unconditional)
| | |
|---|---|
| **Format** | My-Branch (custom) |
| **Operands** | op1: register (per its registered format) |
| **Function** | Real/intended behavior: unconditional branch |
| **Implementation notes** | **Not implemented** — registered but has no case in `execute.ts`; running it does nothing except advance the PSW. Real HLASM's `B` is an extended mnemonic for `BC 15,addr`, not a distinct opcode |

#### `BAS` — Branch and Save
| | |
|---|---|
| **Format** | RX-a |
| **Operands** | op1: register (return address); op2: label (via `constStr`, not a true storage operand) |
| **Function** | Saves the next PSW in op1, then jumps to the label named by op2 |
| **Implementation notes** | Real BAS computes a storage address via base+index+displacement; this implementation instead resolves op2 as a code label name and searches `parsedCode` for a matching label |

#### `BASR` — Branch and Save Register
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1: register (return address); op2: register (branch target, as a parsed-code index) |
| **Function** | Saves the next PSW in op1, then sets the PSW to op2's value |
| **Implementation notes** | Matches real hardware's register-to-register semantics, modulo the PSW-as-array-index simplification |

#### `BAL` — Branch and Link
| | |
|---|---|
| **Format** | RX-a |
| **Operands** | op1: register (return address); op2: storage operand |
| **Function** | Saves the next PSW in op1, then jumps to `current PSW + op2's displacement` |
| **Implementation notes** | Real BAL computes a full base+index+displacement effective address. This implementation only adds op2's raw displacement to the *current* PSW directly — it ignores any base/index register op2 might specify, unlike every other branch instruction here |

#### `BC` — Branch on Condition
| | |
|---|---|
| **Format** | RX-b |
| **Operands** | op1: condition mask; op2: storage operand (branch target) |
| **Function** | Intended: branches to op2 if the current condition code is set in op1's 4-bit mask |
| **Implementation notes** | **Effectively broken** — op1 is parsed as a `register` operand type, which resolves the mask value into `baseReg` rather than `immediate`. The code reads `op1.immediate`, which is always 0, so the branch condition never matches and BC never branches |

#### `BCR` — Branch on Condition Register
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1: condition mask; op2: register (branch target) |
| **Function** | Intended: branches to op2's value if the current condition code is set in op1's 4-bit mask |
| **Implementation notes** | **Effectively broken**, same root cause as `BC` — op1 is a `register`-type operand, so its mask value lands in `baseReg` instead of `immediate`, and the mask read as `op1.immediate & 0xF` is always 0 |

#### `BCTR` — Branch on Count Register
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1: register (loop counter); op2: register (branch target) |
| **Function** | Decrements op1; if still nonzero, branches to op2's value |
| **Implementation notes** | Matches real hardware |

#### `J` — Jump (unconditional)
| | |
|---|---|
| **Format** | My-Jump (custom) |
| **Operands** | op1: label name |
| **Function** | Jumps to the instruction with a matching label |
| **Implementation notes** | Not a real z/Architecture mnemonic — a custom pseudo-instruction built around this interpreter's label-lookup, standing in for a relative-addressed real branch |

#### `JZ` — Jump if Zero
| | |
|---|---|
| **Format** | My-Jump (custom) |
| **Operands** | op1: label name |
| **Function** | Jumps to the labeled instruction if condition code is 0 |
| **Implementation notes** | Not a real mnemonic — custom, standing in for `BC 8,addr` |

#### `JNZ` — Jump if Not Zero
| | |
|---|---|
| **Format** | My-Jump (custom) |
| **Operands** | op1: label name |
| **Function** | Jumps to the labeled instruction if condition code is not 0 |
| **Implementation notes** | Not a real mnemonic — custom, standing in for `BC 7,addr` |

---

## I/O and Directives

#### `WTO` — Write to Operator
| | |
|---|---|
| **Format** | WTO (custom) |
| **Operands** | op1: storage operand pointing at a 2-byte length prefix followed by text |
| **Function** | Reads the length-prefixed text buffer, converts it from EBCDIC, and appends it (plus a newline) to the machine's WTO output log |
| **Implementation notes** | Real WTO is a z/OS supervisor macro that expands into an SVC to the operating system, not a hardware instruction at all. This is a simplified stand-in that only handles a fixed length/text layout, with no message routing, descriptor codes, or reply support |

#### `DS` — Define Storage
| | |
|---|---|
| **Format** | Dummy (custom) |
| **Operands** | none meaningfully used |
| **Function** | In the DSECT preamble, declares a storage field (see `DsectParser.ts`). Encountered mid-code (e.g. `MAIN DS 0H`), it's treated purely as a label anchor: the interpreter advances the PSW and immediately executes the next real instruction, without counting the `DS` itself as a step |
| **Implementation notes** | Real HLASM's `DS 0H` (multiplier 0) is genuinely zero bytes and only establishes a symbol, matching this behavior. But this implementation treats *any* `DS` encountered in the code segment identically (skip and recurse), even one with a nonzero multiplier that would really reserve live storage there |
