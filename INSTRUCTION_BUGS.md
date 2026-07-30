# Instruction Implementation Bugs

Known defects and gaps found while auditing every mnemonic in `src/suppportedInstructions.ts` against its `src/execute.ts` implementation (see `INSTRUCTIONS.md` for the full instruction reference). Ordered by severity.

## Not implemented (silent no-ops)

These mnemonics are registered in `suppportedInstructions.ts` and parse without error, but have no matching case in `execute.ts`. At runtime they fall through every `else if` and just advance the PSW by one — no register, memory, or condition-code effect at all.

| Mnemonic | Intended function |
|---|---|
| `B` | Unconditional branch |
| `AGR` | Add (64-bit register) |
| `SGR` | Subtract (64-bit register) |
| `CGR` | Compare (64-bit register) |
| `NGR` | And (64-bit register) |
| `OGR` | Or (64-bit register) |
| `XGR` | Exclusive Or (64-bit register) |
| `LGR` | Load Register (64-bit) |

**Fix shape:** each of the `*GR` instructions needs its own `execute.ts` branch mirroring its 32-bit RR counterpart (`AR`/`SR`/`CR`/`NR`/`OR`/`XR`/`LR`) but operating on the full 64-bit register value (`{ bits: 64 }` where arithmetic, no truncation for `LGR`). `B` needs an unconditional-jump branch using the same label-lookup `jump()` helper that `J` already uses.

## Operand-parsing bugs (mask always reads as 0)

`BC` and `BCR`'s condition-mask operand is declared as a `"register"`-type operand in their format (`RX-b` / `RR`). `parseOperand`'s register-resolution path always sets `immediate: 0` and puts the resolved value in `baseReg` instead — but both instructions' `execute.ts` code reads the mask from `op1.immediate`, which is therefore always 0.

| Mnemonic | Symptom | Location |
|---|---|---|
| `BC` | `conditionMask = op1.immediate \|\| 0` is always 0 → `shouldBranch` is always false → BC never branches | `execute.ts`, `instr === "BC"` |
| `BCR` | `mask = op1.immediate & 0xF` is always 0 → same effect, BCR never branches | `execute.ts`, `instr === "BCR"` |

**Fix shape:** read the mask from `op1.baseReg` (it's parsed as a plain 0-15 number the same way a register would be) instead of `op1.immediate`, or give `op1` an operand type that actually populates `immediate`.

## Behavioral deviations from real hardware

#### `LTR` — wrong condition codes
Real `LTR` sets CC 0 (zero) / 1 (negative) / 2 (positive). This implementation derives its CC via `alu.doOperation(ALUOp.AND, val, val)`, which uses `setConditionBitwise` — that only ever produces CC 0 or CC 1. A positive nonzero register value incorrectly reports CC 1 instead of CC 2.

**Fix shape:** set the condition code directly from `val`'s sign/zero, the same three-way check `setConditionArithmetic` already does elsewhere, rather than routing through a bitwise AND.

#### `LLC` — doesn't zero-extend the register
Real `LLC` zero-extends the loaded byte across the *entire* destination register, discarding whatever was there before. This implementation instead preserves the register's existing upper 24 bits and only replaces the low byte (`(regval & 0xFFFFFF00n) | byte`) — behavior closer to inserting a character than a zero-extending load.

**Fix shape:** replace the whole register with just the loaded byte's value (no mask/OR against the old contents).

#### `BAL` — ignores op2's base/index register
Every other branch instruction here (`BC`, `BASR`, `BCTR`, `BR`) resolves its target through `baseDisplacement()` (base + index + displacement). `BAL` instead does `machine.psw + (op2.displacement || 0)` directly, silently ignoring any base or index register coded in op2 — inconsistent with the rest of the branch family, and not how real BAL computes its effective address.

**Fix shape:** use `baseDisplacement(machine, op2)` for the target instead of adding raw displacement to the current PSW, matching how `BC`/`BASR` do it.

## Missing exception handling

`D` and `DR` (32-bit and register-form divide) don't raise a divide exception for a zero divisor or a quotient that overflows 32 bits — BigInt division just proceeds and produces whatever quotient/remainder result. By contrast, `DP` (Divide Packed) does throw for a zero divisor (ABEND S0C9). Real hardware raises a divide exception (interrupt) for both `D`/`DR` cases; this interpreter has no equivalent for the binary divides.

## Cosmetic only (no behavioral impact)

`STC`'s `name` field in `suppportedInstructions.ts` reads `"Store Halfword"`, but its `execute.ts` implementation correctly writes a single byte (matching real STC, "Store Character"). Only the descriptive string is wrong — nothing to fix functionally, just worth renaming for clarity.
