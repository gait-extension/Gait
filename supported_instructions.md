# Supported Instructions

Every mnemonic registered in `src/suppportedInstructions.ts`. Each entry gives the full name, format, operands, what it does, and where this interpreter differs from real z/Architecture hardware.

## How to read this

- **Format** names that start with an IBM designation (RX-a, RX-b, RR, RRE, SS-a, SS-b, RI-a, RIL-a, RXY-a, RS-a, E) match the real format. `RX-b-ext` is RX-b with the condition mask supplied by the mnemonic instead of an operand (the extended branch mnemonics). `E` has no operands. `SS-a` is the real SS-1 shape (one shared length: MVC, XC, CLC) and `SS-b` is SS-2 (two lengths: the packed-decimal instructions). **My-Branch**, **My-Jump**, **WTO**, **Macro-Obtain**, **Macro-IO** and **Dummy** are not IBM formats. They are custom shapes for this interpreter's label-based control flow and I/O.
- **Operands** are always required. Optional operands aren't supported.
- Each CSECT is loaded into one contiguous block of memory: its instructions, then its DS/DC storage and literal pool. Register-visible addresses are real byte addresses (return addresses from BAL/BALR/BAS/BASR, `LA reg,LABEL`, a bare CSECT name), and register branches (BR, BASR, BCR, BCTR) resolve them back to an instruction. The PSW itself is an index into the parsed-instruction array, and J/JZ/JNZ and BAS still find their target by label name.
- The interpreter has no interrupts, storage protection, or access registers.
- Condition code meanings throughout: 0 = zero/equal, 1 = negative/low, 2 = positive/high, 3 = overflow.
- A few registered mnemonics parse but have no execution logic, so they do nothing when run. These are marked **Not implemented**.

---

## Fixed-Point Arithmetic

#### `A` — Add (32)
| | |
|---|---|
| **Format** | RX-a |
| **Operands** | op1: register (accumulator); op2: storage operand or `=F'...'` literal |
| **Function** | op1 = op1 + op2 (32-bit signed), sets CC 0-3 |
| **Implementation notes** | Matches real hardware, except overflow only sets CC 3 (no interrupt) |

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
| **Implementation notes** | Matches real hardware, but the immediate's range isn't checked. A value outside 16-bit signed is accepted and sign-extended |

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
| **Implementation notes** | Matches real hardware. Throws ABEND S0C1 if op1 isn't an even register |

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
| **Implementation notes** | Register placement matches real hardware. A zero divisor or a quotient too large for 32 bits does not raise a divide exception |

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
| **Implementation notes** | The only 64-bit RRE instruction that is implemented. Reuses the 32-bit compare with `bits: 64` |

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
| **Implementation notes** | Real hardware sets CC 0/1/2 (zero/negative/positive). Here the CC comes from an AND of the value with itself, so it is only ever 0 or 1. A positive value wrongly reports CC 1 instead of 2 |

#### `LPR` — Load Positive
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1, op2: registers |
| **Function** | Real hardware: op1 = absolute value of op2, sets CC 0/2/3 |
| **Implementation notes** | **Not implemented** — registered but has no case in `execute.ts`; running it silently does nothing except advance the PSW |

#### `LNR` — Load Negative
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1, op2: registers |
| **Function** | Real hardware: op1 = -(absolute value of op2), sets CC 0/1 |
| **Implementation notes** | **Not implemented** — registered but has no case in `execute.ts`; a no-op at runtime |

#### `LLC` — Load Logical Character
| | |
|---|---|
| **Format** | RXY-a |
| **Operands** | op1: register; op2: storage operand (1 byte) |
| **Function** | Loads a single byte from memory into op1 |
| **Implementation notes** | Real hardware zero-extends the byte across the whole register. Here the upper 24 bits of op1 are kept and only the low byte is replaced |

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
| **Implementation notes** | Behaves like real STC. The `name` field in `suppportedInstructions.ts` mislabels it "Store Halfword", but it writes one byte |

#### `STM` — Store Multiple
| | |
|---|---|
| **Format** | RS-a-range |
| **Operands** | op1, op2: first and last register of the range; op3: storage address |
| **Function** | Stores GR(op1) through GR(op2) as consecutive fullwords starting at op3, wrapping from R15 to R0 if op2 is lower. No CC |
| **Implementation notes** | Matches real hardware. `STM 14,12,12(13)` is the standard entry prolog that saves the caller's registers in the save area R13 points to |

#### `LM` — Load Multiple
| | |
|---|---|
| **Format** | RS-a-range |
| **Operands** | op1, op2: first and last register of the range; op3: storage address |
| **Function** | Loads GR(op1) through GR(op2) from consecutive fullwords starting at op3, with the same wrap. No CC |
| **Implementation notes** | Matches real hardware. `LM 14,12,12(13)` is the standard exit that restores the caller's registers |

#### `MVC` — Move (Character)
| | |
|---|---|
| **Format** | SS-a |
| **Operands** | op1: storage operand with length (destination); op2: storage operand or `=C'...'` literal (source) |
| **Function** | Copies op1's length worth of bytes from op2 to op1 |
| **Implementation notes** | Matches real hardware. A `=C'...'` literal source is converted from ASCII to EBCDIC as it's written |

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
| **Implementation notes** | Matches real hardware, including truncation of high-order digits on overflow |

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
| **Implementation notes** | Enforces the multiplier length rule (ABEND S0C6 if violated). Unlike real hardware, doesn't check that op1 has enough leading zero digits to hold the product |

#### `DP` — Divide Packed
| | |
|---|---|
| **Format** | SS-b |
| **Operands** | op1: packed storage operand (dividend, split in place into quotient+remainder); op2: packed storage operand or `=P'...'` literal (divisor, must be ≤8 bytes and shorter than op1) |
| **Function** | Divides op1 by op2; the quotient overwrites op1's high-order bytes and the remainder its low-order bytes. Sets no condition code |
| **Implementation notes** | Matches real hardware's field layout and length checks. Also throws ABEND S0C9 for a zero divisor |

#### `PACK` — Pack
| | |
|---|---|
| **Format** | SS-b |
| **Operands** | op1: packed storage operand (destination); op2: zoned storage operand (source, one digit per byte) |
| **Function** | Converts a zoned decimal field to packed decimal; sets no condition code |
| **Implementation notes** | Matches real hardware, including truncation or zero-padding when the digit counts differ. Like real PACK, doesn't check that the digits are 0-9 |

#### `UNPK` — Unpack
| | |
|---|---|
| **Format** | SS-b |
| **Operands** | op1: zoned storage operand (destination); op2: packed storage operand (source) |
| **Function** | Converts a packed decimal field back to zoned decimal; sets no condition code |
| **Implementation notes** | Matches real hardware, including overpunch: the last byte's zone is the sign nibble, so it displays as a letter in EBCDIC text |

---

## Branching

#### `BR` — Branch (Register)
| | |
|---|---|
| **Format** | My-Branch (custom) |
| **Operands** | op1: register holding the target address |
| **Function** | Branches to the address held in op1 |
| **Implementation notes** | Real BR is an extended mnemonic for `BCR 15,Rn`, and it encodes that way (`07 Fn`). The register holds a real byte address. Entry linkage puts a "return to caller" address in R14, so a closing `BR 14` ends the run |

#### `BAS` — Branch and Save
| | |
|---|---|
| **Format** | RX-a |
| **Operands** | op1: register (return address); op2: label (via `constStr`, not a true storage operand) |
| **Function** | Saves the next instruction's address in op1, then jumps to the label named by op2 |
| **Implementation notes** | The saved return address is a real byte address, so a matching `BR` returns correctly. Real BAS computes its target from base+index+displacement. Here op2 is treated as a code label and looked up in `parsedCode` |

#### `BASR` / `BALR` — Branch and Save / Branch and Link Register
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1: register (return address); op2: register (branch target) |
| **Function** | Saves the next instruction's address in op1, then branches to the address in op2 — except when op2 names register 0, which links without branching |
| **Implementation notes** | The register-0 rule goes by register number, not R0's contents, as on real hardware. That's what makes `BALR 12,0` work as a base-register setup. Both mnemonics share one implementation. The AMODE bit that BASR sets isn't modeled |

#### `BAKR` — Branch and Stack
| | |
|---|---|
| **Format** | RRE |
| **Operands** | op1: R1 (selects the stacked return address); op2: R2 (branch target) |
| **Function** | Pushes a linkage-stack entry (the return address plus the caller's registers), then branches to op2, or falls through if op2 is register 0. Writes no register |
| **Implementation notes** | The stacked return address is R1's contents when R1 isn't register 0, otherwise the next instruction's address. So the standard prolog `BAKR R14,0` stacks the caller's return address and falls through. The PSW's other fields and the access registers aren't stored |

#### `PR` — Program Return
| | |
|---|---|
| **Format** | E |
| **Operands** | none (written bare or as `PR ,`) |
| **Function** | Pops the entry BAKR pushed, restores R2-R14 from it, and resumes at its return address |
| **Implementation notes** | R0, R1 and R15 are not restored, as on real hardware, so a return code in R15 survives. Raises ABEND S0C1 if the linkage stack is empty. The stack is outside addressable memory, so no instruction can read or overwrite it |

#### `BAL` — Branch and Link
| | |
|---|---|
| **Format** | RX-a |
| **Operands** | op1: register (return address); op2: storage operand |
| **Function** | Saves the next instruction's address in op1, then branches to op2's effective address |
| **Implementation notes** | Matches real hardware. The branch target is op2's full base+index+displacement address, and the saved return address is a real byte address |

#### `BC` — Branch on Condition
| | |
|---|---|
| **Format** | RX-b |
| **Operands** | op1: condition mask; op2: storage operand (branch target) |
| **Function** | Branches to op2 if the current condition code is selected by op1's 4-bit mask |
| **Implementation notes** | Matches real hardware. The mask is parsed as a `register`-type operand, so its value comes from the register number instead of an immediate |

#### `BCR` — Branch on Condition Register
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1: condition mask; op2: register (branch target) |
| **Function** | Branches to the address in op2 if the current condition code is selected by op1's 4-bit mask, except when op2 names register 0, which never branches |
| **Implementation notes** | Matches real hardware, with the mask read the same way as `BC`'s |

#### `B`, `BE`, `BZ`, `BNE`, `BNZ`, `BL`, `BM`, `BH`, `BP`, `BNL`, `BNM`, `BNH`, `BNP`, `BO`, `BNO`, `NOP` — Extended branch mnemonics
| | |
|---|---|
| **Format** | RX-b-ext |
| **Operands** | op1: branch target (a label or storage operand) |
| **Function** | Branches to op1 when the current condition code is selected by the mnemonic's own fixed 4-bit mask |
| **Implementation notes** | Each is `BC` with a fixed mask, and encodes that way (`47 m0 ...`). Matches real hardware |

Each mask and the condition codes it selects. Paired mnemonics share a mask: CC 0/1/2 mean equal/low/high after a compare, and zero/minus/plus after arithmetic.

| Mnemonic | Mask | Branches on |
|---|---|---|
| `B` | 15 | always (unconditional) |
| `NOP` | 0 | never — a real 4-byte instruction that falls through, not a directive |
| `BE` / `BZ` | 8 | CC 0 |
| `BNE` / `BNZ` | 7 | CC 1, 2, 3 |
| `BL` / `BM` | 4 | CC 1 |
| `BH` / `BP` | 2 | CC 2 |
| `BNL` / `BNM` | 11 | CC 0, 2, 3 |
| `BNH` / `BNP` | 13 | CC 0, 1, 3 |
| `BO` | 1 | CC 3 (overflow) |
| `BNO` | 14 | CC 0, 1, 2 |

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
| **Implementation notes** | Real `J` is an extended mnemonic for `BRC 15,addr` and encodes as one (`A7 F4`), but here the target is found by label lookup instead of the encoded relative offset |

#### `JZ` — Jump if Zero
| | |
|---|---|
| **Format** | My-Jump (custom) |
| **Operands** | op1: label name |
| **Function** | Jumps to the labeled instruction if condition code is 0 |
| **Implementation notes** | Real extended mnemonic for `BRC 8,addr`, encoded as `A7 84`. Target found by label lookup, like `J` |

#### `JNZ` — Jump if Not Zero
| | |
|---|---|
| **Format** | My-Jump (custom) |
| **Operands** | op1: label name |
| **Function** | Jumps to the labeled instruction if condition code is not 0 |
| **Implementation notes** | Real extended mnemonic for `BRC 7,addr`, encoded as `A7 74`. Target found by label lookup, like `J` |

---

## Sequential Datasets (QSAM)

Programs can read and write local files with the usual QSAM macros. The **DD** tab (next to Code, Object and WTO) assigns each DD name a file. DD names used by the loaded code's DCBs are listed automatically, and others can be added by hand. Assignments are saved per workspace, and a relative path is taken from the workspace folder.

Each line of the file is one record. Records are converted between ASCII (in the file) and EBCDIC (in memory). For fixed formats a short line is padded with blanks to LRECL and a long one is truncated. Variable records carry the usual 4-byte RDW. When a program writes a record, trailing blanks are dropped so the file stays readable.

The macros are written in the normal form (`OPEN (INFILE,(INPUT),OUTFILE,(OUTPUT))`, `GET INFILE,AREA`, and so on). A DCB or area can be a label or `(reg)`, and a statement can continue onto the next line with a character in column 72. There is no `MF=` list form, no BSAM (`READ`/`WRITE`/`CHECK`), and only sequential (`DSORG=PS`) datasets. PDS and PDSE members are not supported yet.

#### `DCB` — Data Control Block
| | |
|---|---|
| **Format** | Macro-IO (custom, builds data) |
| **Operands** | `DDNAME=`, `DSORG=PS`, `MACRF=`, `RECFM=`, `LRECL=`, `BLKSIZE=`, `EODAD=`, `SYNAD=`. Other keywords (`BUFNO=`, `EXLST=`, ...) are accepted and ignored. The label and `DDNAME=` are required |
| **Function** | Builds a 96-byte control block in the CSECT's storage, on a fullword boundary. Fills in DSORG (+26), RECFM (+36), DDNAME (+40), BLKSIZE (+62), LRECL (+82) and the EODAD (+32) and SYNAD (+56) routine addresses, using the real QSAM offsets |
| **Implementation notes** | MACRF is read but not laid out in the block, since GET and PUT behavior comes from the statements themselves. EODAD and SYNAD hold a full 32-bit address in their word, because a CSECT loads above what 24 bits can address. A DCBD mapping is not generated, so fields can only be read by offset |

#### `OPEN` — Open Data Set
| | |
|---|---|
| **Format** | Macro-IO (custom) |
| **Operands** | A list of DCBs, each optionally followed by a mode: `(INPUT)`, `(OUTPUT)` or `(EXTEND)`. INPUT is the default |
| **Function** | Opens the file assigned to each DCB's DD name. INPUT reads the file. OUTPUT replaces its contents. EXTEND adds to the end. Sets R15 to 0 and the open flag in the DCB. RECFM and LRECL that the DCB left blank are filled from the DD tab, or default to FB and 80, and are written back into the DCB |
| **Implementation notes** | A DD name with no file assigned abends S013, and an input file that can't be read abends S213. Opening a DCB that is already open does nothing. UPDAT, INOUT and RDBACK are not supported. The file isn't written until CLOSE, or until the program ends |

#### `CLOSE` — Close Data Set
| | |
|---|---|
| **Format** | Macro-IO (custom) |
| **Operands** | A list of DCBs. Empty slots and options such as `LEAVE` are skipped |
| **Function** | Closes each DCB and writes any output to its file. Clears the open flag and sets R15 to 0 |
| **Implementation notes** | Closing a DCB that isn't open does nothing. Datasets still open when the program ends, or abends, are closed automatically. Stepping back over a CLOSE reopens the dataset in memory, and closing again rewrites the whole file, so the result is the same |

#### `GET` — Get Record
| | |
|---|---|
| **Format** | Macro-IO (custom) |
| **Operands** | op1: DCB; op2 (optional): area |
| **Function** | Reads the next record. With an area (move mode) the record is copied there. Without one (locate mode) it stays in the DCB's buffer. In both cases R1 comes back holding the buffer's address. For RECFM=U the record length is returned in R0 |
| **Implementation notes** | At end of data, control goes to the DCB's EODAD routine. With no EODAD it abends S001. A DCB that isn't open, or is open for output, abends S002. Move or locate mode is decided by whether an area is given, not by the DCB's MACRF |

#### `PUT` — Put Record
| | |
|---|---|
| **Format** | Macro-IO (custom) |
| **Operands** | op1: DCB; op2 (optional): area |
| **Function** | Writes a record. With an area (move mode) the record is taken from there. Without one (locate mode) R1 is set to the DCB's buffer, which starts out blank, and the program fills it. That record is written by the next PUT or the CLOSE |
| **Implementation notes** | Fixed records use LRECL bytes from the area. Variable records use the length in the RDW. Undefined records use the DCB's LRECL field. Putting to a DCB that isn't open, or is open for input, abends S002 |

## I/O and Directives

#### `WTO` — Write to Operator
| | |
|---|---|
| **Format** | WTO (custom) |
| **Operands** | op1: storage operand pointing at a 2-byte length prefix followed by text |
| **Function** | Reads the length-prefixed text, converts it from EBCDIC, and appends it plus a newline to the WTO output log |
| **Implementation notes** | Real WTO is a z/OS macro that issues an SVC, not a hardware instruction. This is a simplified stand-in for the fixed length/text layout only. No message routing, descriptor codes, or replies |

#### `STORAGE_OBTAIN` — Storage Obtain (GETMAIN)
| | |
|---|---|
| **Format** | Macro-Obtain (custom) |
| **Operands** | op1: register holding the byte count, taken from the macro's `LENGTH=(Rn)` keyword |
| **Function** | Allocates that many bytes and returns the address in R1. If the length matches an allocated DSECT's total size, that DSECT's address is reused, so a later USING and the Fields/Memory panels agree. No CC |
| **Implementation notes** | Real STORAGE is a z/OS macro that issues an SVC, not a hardware instruction. Its keywords are read straight from the source line. `STORAGE RELEASE` parses but does nothing, so memory is never freed. A literal `LENGTH=` (not a register) isn't supported |

#### `DS` — Define Storage
| | |
|---|---|
| **Format** | Dummy (custom) |
| **Operands** | none meaningfully used |
| **Function** | Declares storage. In a DSECT it defines a field (see `DsectParser.ts`). In a CSECT it reserves bytes in that section's block at the location counter. At runtime it's a no-op and doesn't count as a step |
| **Implementation notes** | A nonzero `DS` reserves live storage reachable through `USING *,reg`. A zero-length one (`MAIN DS 0H`) reserves nothing, just names the location, and works as a branch target |

#### `DC` — Define Constant
| | |
|---|---|
| **Format** | Dummy (custom) |
| **Operands** | none meaningfully used |
| **Function** | Declares storage with an initial value, laid out like `DS` (same type and length rules: `CL8`, `XL64`, `F`, `H`, `D`, `PL`, bare `C'...'`/`X'...'`). A no-op at runtime |
| **Implementation notes** | The declared length is honored, but the initial value is not yet written to memory, so the bytes read as zero until stored to. Literals such as `=F'0'` and `=C'...'` are different: they go into a literal pool with their values |
