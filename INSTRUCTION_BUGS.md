# Instruction Implementation Bugs

Known defects and gaps found by checking each mnemonic in `src/suppportedInstructions.ts` against its implementation in `src/execute.ts`. See `supported_instructions.md` for the full instruction reference. Ordered by severity.

## Not implemented (silent no-ops)

These mnemonics are registered and parse without error, but have no matching case in `execute.ts`. At runtime they fall through every `else if` and only advance the PSW. There is no register, memory, or condition code effect.

| Mnemonic | Intended function |
|---|---|
| `AGR` | Add (64-bit register) |
| `SGR` | Subtract (64-bit register) |
| `CGR` | Compare (64-bit register) |
| `NGR` | And (64-bit register) |
| `OGR` | Or (64-bit register) |
| `XGR` | Exclusive Or (64-bit register) |
| `LGR` | Load Register (64-bit) |
| `LPR` | Load Positive |
| `LNR` | Load Negative |

**Fix shape:** each `*GR` instruction needs its own `execute.ts` branch mirroring its 32-bit RR counterpart (`AR`/`SR`/`CR`/`NR`/`OR`/`XR`/`LR`) but working on the full 64-bit register value (`{ bits: 64 }` for arithmetic, no truncation for `LGR`). `LPR` and `LNR` need branches that take the absolute value (or its negation) and set the condition code.

## Behavioral deviations from real hardware

#### `LTR` - wrong condition codes
Real `LTR` sets CC 0 (zero), 1 (negative) or 2 (positive). This implementation gets its CC from `alu.doOperation(ALUOp.AND, val, val)`, which goes through `setConditionBitwise` and only ever produces CC 0 or 1. A positive nonzero value reports CC 1 instead of 2.

**Fix shape:** set the condition code directly from the sign and zero state of `val`, as `setConditionArithmetic` does elsewhere.

#### `LLC` - doesn't zero-extend the register
Real `LLC` zero-extends the loaded byte across the whole destination register. This implementation keeps the register's upper 24 bits and replaces only the low byte (`(regval & 0xFFFFFF00n) | byte`), which is closer to an insert than a zero-extending load.

**Fix shape:** replace the whole register with the loaded byte's value, with no mask or OR against the old contents.

## Missing exception handling

`D` and `DR` don't raise a divide exception for a zero divisor or a quotient that overflows 32 bits. BigInt division just proceeds. `DP` (Divide Packed) does throw for a zero divisor (ABEND S0C9). Real hardware raises a divide exception for both binary cases, and this interpreter has no equivalent.

## Cosmetic only

`STC`'s `name` field in `suppportedInstructions.ts` reads `"Store Halfword"`, but the implementation correctly writes a single byte, like real STC (Store Character). Only the descriptive string is wrong.
