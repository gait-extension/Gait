# Supported Instructions

Reference for every mnemonic registered in `src/suppportedInstructions.ts`. Each entry uses the same layout: full name, format, operands, what it does, and how the TypeScript interpreter's behavior differs from real z/Architecture hardware.

## How to read this

- **Format** names starting with a real IBM designation (RX-a, RX-b, RX-b-ext, RR, RRE, SS-a, SS-b, RI-a, RIL-a, RXY-a, RS-a, E) match the real instruction format of that name. `RX-b-ext` is RX-b's encoding with the condition mask supplied by the mnemonic instead of an operand (the extended branch mnemonics); `E` is opcode-only, with no operands at all. `SS-a` is the real "SS-1" shape (one shared length, e.g. MVC/XC/CLC); `SS-b` is the real "SS-2" shape (two independent lengths, the packed-decimal/PACK/UNPK instructions). Formats named **My-Branch**, **My-Jump**, **WTO**, and **Dummy** are not real IBM formats — they're custom shapes invented for this interpreter's label-based control flow and I/O.
- **Operands** are always required in this interpreter — there's no support for omitting an operand a real instruction might make optional.
- Each CSECT is loaded into one contiguous block of real memory holding its instructions followed by its own DS/DC storage and literal pool, so code and data share a single address space as on real hardware. Every register-visible address is a genuine byte address: a return address saved by BAL/BALR/BAS/BASR, a `LA reg,LABEL`, or a bare CSECT name all resolve to real addresses, and register-based branches (BR, BASR, BCR, BCTR) resolve them back to an instruction. The PSW itself is still an index into the parsed-instruction array rather than a byte address, and a few branches (J/JZ/JNZ, BAS) still reach their target by label name rather than by address.
- The interpreter has no interrupts, storage protection, or access registers.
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

#### `STM` — Store Multiple
| | |
|---|---|
| **Format** | RS-a-range |
| **Operands** | op1, op2: first and last register of the range; op3: storage address |
| **Function** | Stores GR(op1) through GR(op2) as consecutive fullwords starting at op3, wrapping from R15 back to R0 if op2's number is lower. No CC |
| **Implementation notes** | Matches real hardware, including the register-range wrap. `STM 14,12,12(13)` is the standard entry prolog, saving the caller's registers into the save area R13 points at |

#### `LM` — Load Multiple
| | |
|---|---|
| **Format** | RS-a-range |
| **Operands** | op1, op2: first and last register of the range; op3: storage address |
| **Function** | Loads GR(op1) through GR(op2) from consecutive fullwords starting at op3, with the same wrap rule. No CC |
| **Implementation notes** | Matches real hardware. The `LM 14,12,12(13)` exit sequence restores the caller's registers from the save area |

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
| **Operands** | op1: register holding the target address |
| **Function** | Branches to the address held in op1 |
| **Implementation notes** | Real BR is an extended mnemonic for `BCR 15,Rn`, which is exactly how it encodes here (`07 Fn`). The register holds a real byte address, resolved back to an instruction. A program's entry linkage seeds R14 with a "return to caller" address, so a closing `BR 14` ends the run |

#### `BAS` — Branch and Save
| | |
|---|---|
| **Format** | RX-a |
| **Operands** | op1: register (return address); op2: label (via `constStr`, not a true storage operand) |
| **Function** | Saves the next instruction's address in op1, then jumps to the label named by op2 |
| **Implementation notes** | The saved return address is a real byte address, so a matching `BR` returns correctly. Real BAS computes its target via base+index+displacement; this implementation instead resolves op2 as a code label name and searches `parsedCode` for a matching label |

#### `BASR` / `BALR` — Branch and Save / Branch and Link Register
| | |
|---|---|
| **Format** | RR |
| **Operands** | op1: register (return address); op2: register (branch target) |
| **Function** | Saves the next instruction's address in op1, then branches to the address in op2 — except when op2 names register 0, which links without branching |
| **Implementation notes** | The R2-is-register-0 rule keys off the register NUMBER, not R0's contents, matching real hardware — that's what makes the `BALR 12,0` base-register idiom work. Both share one implementation: their only real difference (BASR sets the new instruction address's addressing-mode bit from AMODE, BALR doesn't) isn't modeled |

#### `BAKR` — Branch and Stack
| | |
|---|---|
| **Format** | RRE |
| **Operands** | op1: R1 (selects the stacked return address); op2: R2 (branch target) |
| **Function** | Pushes a linkage-stack state entry — the return address plus the caller's registers — then branches to op2, or falls through if op2 names register 0. Writes no register |
| **Implementation notes** | Follows the architecture's R1 rule: the stacked return address is R1's contents when R1 names a register other than 0, otherwise the next instruction's address. That makes the standard entry prolog `BAKR R14,0` stack the caller's return address and fall straight through. The real state entry also holds the PSW's other fields and the access registers, which aren't modeled |

#### `PR` — Program Return
| | |
|---|---|
| **Format** | E |
| **Operands** | none — written bare or as `PR ,`, where the lone comma is an empty-operand placeholder |
| **Function** | Pops the linkage-stack entry BAKR pushed, restores R2-R14 from it, and resumes at its return address |
| **Implementation notes** | R0, R1 and R15 are deliberately NOT restored, matching real hardware — that's how a return code in R15 (and parameters in R0/R1) survive the return. Raises `ABEND S0C1` if the linkage stack is empty. The linkage stack lives outside the addressable address space, as on real hardware, so no instruction can read or corrupt it |

#### `BAL` — Branch and Link
| | |
|---|---|
| **Format** | RX-a |
| **Operands** | op1: register (return address); op2: storage operand |
| **Function** | Saves the next instruction's address in op1, then branches to op2's effective address |
| **Implementation notes** | Matches real hardware: op2's full base+index+displacement address is the branch target, and the saved return address is a real byte address |

#### `BC` — Branch on Condition
| | |
|---|---|
| **Format** | RX-b |
| **Operands** | op1: condition mask; op2: storage operand (branch target) |
| **Function** | Branches to op2 if the current condition code is selected by op1's 4-bit mask |
| **Implementation notes** | Matches real hardware. The mask reaches the interpreter as a `register`-type operand, so its value is read from the register NUMBER rather than from `immediate` |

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
| **Implementation notes** | Each is `BC` with the mask supplied by the mnemonic rather than written as an operand, and each encodes as exactly that (`47 m0 ...`). Matches real hardware |

Which condition code each mask selects. Pairs share a mask because they're the same test named for the context it reads best in — CC 0/1/2 mean equal/low/high after a compare, and zero/minus/plus after arithmetic:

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
| `BO` | 1 | CC 3 (arithmetic overflow, or TM's all-tested-bits-ones) |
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
| **Implementation notes** | `J` is a real extended mnemonic for `BRC 15,addr` and encodes as one (`A7 F4`), but the target is reached by label lookup here rather than by the relative offset the encoding carries |

#### `JZ` — Jump if Zero
| | |
|---|---|
| **Format** | My-Jump (custom) |
| **Operands** | op1: label name |
| **Function** | Jumps to the labeled instruction if condition code is 0 |
| **Implementation notes** | A real extended mnemonic for `BRC 8,addr`, encoded as one (`A7 84`); reached by label lookup, as with `J` |

#### `JNZ` — Jump if Not Zero
| | |
|---|---|
| **Format** | My-Jump (custom) |
| **Operands** | op1: label name |
| **Function** | Jumps to the labeled instruction if condition code is not 0 |
| **Implementation notes** | A real extended mnemonic for `BRC 7,addr`, encoded as one (`A7 74`); reached by label lookup, as with `J` |

---

## I/O and Directives

#### `WTO` — Write to Operator
| | |
|---|---|
| **Format** | WTO (custom) |
| **Operands** | op1: storage operand pointing at a 2-byte length prefix followed by text |
| **Function** | Reads the length-prefixed text buffer, converts it from EBCDIC, and appends it (plus a newline) to the machine's WTO output log |
| **Implementation notes** | Real WTO is a z/OS supervisor macro that expands into an SVC to the operating system, not a hardware instruction at all. This is a simplified stand-in that only handles a fixed length/text layout, with no message routing, descriptor codes, or reply support |

#### `STORAGE_OBTAIN` — Storage Obtain (GETMAIN)
| | |
|---|---|
| **Format** | Macro-Obtain (custom) |
| **Operands** | op1: register holding the byte count, taken from the macro's `LENGTH=(Rn)` keyword |
| **Function** | Allocates that many bytes and returns the address in R1, per the real STORAGE OBTAIN convention. If the length matches an already-allocated DSECT's total size, that DSECT's address is reused so a later USING and the Fields/Memory panels agree. No CC |
| **Implementation notes** | Real STORAGE is a z/OS macro expanding to a supervisor call, not a hardware instruction; its keyword operands are read straight from the source line rather than through the normal operand tokenizer. `STORAGE RELEASE` parses but is a no-op — memory is never deallocated. A `LENGTH=` given as a literal rather than a register isn't supported |

#### `DS` — Define Storage
| | |
|---|---|
| **Format** | Dummy (custom) |
| **Operands** | none meaningfully used |
| **Function** | Declares storage. In a DSECT it defines a field (see `DsectParser.ts`); inside a CSECT it reserves real bytes in that section's own block at the address its location counter assigns. At runtime it's a no-op — the PSW advances and the next real instruction runs, without counting the `DS` as a step |
| **Implementation notes** | A `DS` with a nonzero size genuinely reserves live, addressable storage, reachable through `USING *,reg`. A zero-length one (`MAIN DS 0H`) reserves nothing and only names the location, so it resolves as a code label — which is what lets it serve as a branch target |

#### `DC` — Define Constant
| | |
|---|---|
| **Format** | Dummy (custom) |
| **Operands** | none meaningfully used |
| **Function** | Declares storage with an initial value, laid out exactly like `DS` (same type and length rules — `CL8`, `XL64`, `F`, `H`, `D`, `PL`, and the bare `C'...'`/`X'...'` forms). A no-op at runtime, like `DS` |
| **Implementation notes** | The declared LENGTH is honored, so the field occupies its correct place in the section's layout, but a `DC`'s initial VALUE is not yet written into memory — the bytes read as zero until something stores to them. (Literals such as `=F'0'` and `=C'...'` are different: those are assembled into a real literal pool with their values in place.) |
