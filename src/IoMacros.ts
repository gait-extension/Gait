import { DcbSpec, OpenMode, DispMode } from './Datasets';

// Source-level parsing for the sequential I/O macros: DCB, OPEN, CLOSE, GET and PUT. These don't
// fit the tokenizer the machine instructions use (keyword operands, nested parenthesized lists),
// so they're read from the raw statement here.

export const IO_MACROS = new Set(['OPEN', 'CLOSE', 'GET', 'PUT']);

// How a macro statement sits in a CSECT. Real expansions vary with their operands, but only the
// address each statement lands at matters here, so every one is a fixed 8 bytes.
export const IO_MACRO_LENGTH = 8;

// What a parsed OPEN/CLOSE/GET/PUT carries beyond its operands. Plain data, since instructions
// are serialized to the webview.
export interface MacroInfo {
    kind: 'OPEN' | 'CLOSE' | 'GET' | 'PUT';
    // OPEN only: the mode for each DCB operand, in order.
    modes?: OpenMode[];
}

// The two bytes of a statement's text after the label and mnemonic.
export function statementParts(line: string): { label: string, instr: string, rest: string } | null {
    const match = line.match(/^(\S+)?\s+(\S+)(?:\s+(.*))?$/);
    if (!match) return null;
    return { label: match[1] ?? '', instr: match[2], rest: match[3] ?? '' };
}

// The operand field of a statement: everything up to the first blank that isn't inside quotes or
// parentheses. What follows is a remark.
export function operandField(rest: string): string {
    let depth = 0;
    let inQuote = false;
    for (let i = 0; i < rest.length; i++) {
        const ch = rest[i];
        if (ch === "'") inQuote = !inQuote;
        else if (!inQuote) {
            if (ch === '(') depth++;
            else if (ch === ')') depth--;
            else if (ch === ' ' && depth <= 0) return rest.slice(0, i);
        }
    }
    return rest;
}

// Splits on commas that sit outside quotes and parentheses.
export function splitTopLevel(text: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let inQuote = false;
    let current = '';
    for (const ch of text) {
        if (ch === "'") inQuote = !inQuote;
        if (!inQuote) {
            if (ch === '(') depth++;
            else if (ch === ')') depth--;
            else if (ch === ',' && depth === 0) {
                parts.push(current);
                current = '';
                continue;
            }
        }
        current += ch;
    }
    parts.push(current);
    return parts;
}

function stripParens(text: string): string {
    const t = text.trim();
    return t.startsWith('(') && t.endsWith(')') ? t.slice(1, -1) : t;
}

// Joins continued statements onto their first line. A statement continues when column 72 holds a
// non-blank character; the next line then carries on from column 16. The result keeps the same
// number of lines, with the joined text on the statement's first line and the continuation
// lines blanked, so every line number elsewhere (breakpoints, highlighting) still matches the
// editor.
export function joinContinuations(lines: string[]): string[] {
    const result = lines.slice();
    for (let i = 0; i < result.length; i++) {
        if (lines[i][0] === '*') continue;
        let text = '';
        let physical = lines[i];
        let first = true;
        let next = i + 1;
        while (true) {
            // Each physical line is judged on its OWN column 72, not the text joined so far.
            // A real continuation line is blank through column 15, which a normal statement
            // never is - so a long comment ending in column 72 doesn't swallow the next statement.
            const continued = physical.length > 71 && physical[71] !== ' ' && next < lines.length
                && lines[next].slice(0, 15).trim() === '';
            // The first line contributes columns 1-71; continuation lines start at column 16.
            const from = first ? 0 : 15;
            const segment = continued ? physical.slice(from, 71) : physical.slice(from);
            // Blanks before a continuation after a comma are padding, not part of the statement.
            text += continued && segment.trimEnd().endsWith(',') ? segment.trimEnd() : segment;
            if (!continued) break;
            result[next] = '';
            physical = lines[next];
            next++;
            first = false;
        }
        result[i] = text;
        // Resume after the lines just consumed.
        i = next - 1;
    }
    return result;
}

const MODE_WORDS = new Set(['INPUT', 'OUTPUT', 'EXTEND', 'UPDAT', 'INOUT', 'OUTIN', 'RDBACK']);

// OPEN's operand list: `(DCB1,(INPUT),DCB2,(OUTPUT))`. Each DCB is followed by an optional mode,
// in or out of parentheses, and defaults to INPUT. A DCB can also be `(reg)`, a register holding
// its address. Returns each DCB operand text, ready for the operand parser, with its mode.
export function parseOpenOperands(operands: string): { dcbs: string[], modes: OpenMode[] } | string {
    const body = operands.trim().startsWith('(') ? stripParens(operands) : operands;
    const dcbs: string[] = [];
    const modes: OpenMode[] = [];
    for (const item of splitTopLevel(body)) {
        const text = item.trim();
        if (text === '') continue;
        const inner = stripParens(text).split(',')[0].trim().toUpperCase();
        if (MODE_WORDS.has(inner)) {
            if (dcbs.length === 0) return `OPEN option '${inner}' has no DCB before it.`;
            if (inner !== 'INPUT' && inner !== 'OUTPUT' && inner !== 'EXTEND') {
                return `OPEN option '${inner}' is not supported (only INPUT, OUTPUT and EXTEND).`;
            }
            modes[dcbs.length - 1] = inner;
            continue;
        }
        dcbs.push(registerFormOrName(text));
        modes[dcbs.length - 1] = 'INPUT';
    }
    if (dcbs.length === 0) return 'OPEN needs at least one DCB.';
    return { dcbs, modes };
}

// CLOSE's operand list: `(DCB1,,DCB2)`. Empty slots and option words (LEAVE, REREAD, ...) are
// skipped.
export function parseCloseOperands(operands: string): string[] | string {
    const body = operands.trim().startsWith('(') ? stripParens(operands) : operands;
    const dcbs: string[] = [];
    for (const item of splitTopLevel(body)) {
        const text = item.trim();
        if (text === '') continue;
        if (/^(LEAVE|REREAD|REWIND|DISP|FREE|TYPE=T|FREE=CLOSE)$/i.test(text)) continue;
        dcbs.push(registerFormOrName(text));
    }
    return dcbs.length ? dcbs : 'CLOSE needs at least one DCB.';
}

// GET/PUT: `dcb` or `dcb,area`, either of which can be `(reg)`.
export function parseGetPutOperands(operands: string): { dcb: string, area?: string } | string {
    const parts = splitTopLevel(operands).map(p => p.trim()).filter(p => p !== '');
    if (parts.length === 0) return 'Missing DCB operand.';
    if (parts.length > 2) return 'Too many operands.';
    return { dcb: registerFormOrName(parts[0]), area: parts[1] === undefined ? undefined : registerFormOrName(parts[1]) };
}

// `(R5)` / `(5)` means "the register holds the address", which is the operand `0(R5)`. A name
// is left as it is.
function registerFormOrName(text: string): string {
    const match = text.match(/^\((\w+)\)$/);
    return match ? `0(${match[1]})` : text;
}

// The DCB macro: `LABEL DCB DDNAME=IN,DSORG=PS,MACRF=GM,RECFM=FB,LRECL=80,EODAD=EOF`. Returns the
// parsed keywords, or a message describing what's wrong with the statement.
export function parseDcb(label: string, operands: string): DcbSpec | string {
    if (!label) return 'A DCB needs a label.';
    const spec: DcbSpec = { label, ddname: '', dsorg: 'PS', macrf: [], recfm: '', lrecl: 0, blksize: 0, eodad: '', synad: '' };
    for (const item of splitTopLevel(operandField(operands))) {
        const text = item.trim();
        if (text === '') continue;
        const eq = text.indexOf('=');
        if (eq < 0) continue;
        const key = text.slice(0, eq).trim().toUpperCase();
        const value = text.slice(eq + 1).trim();
        switch (key) {
            case 'DDNAME': spec.ddname = value.toUpperCase(); break;
            case 'DSORG': spec.dsorg = stripParens(value).toUpperCase(); break;
            case 'MACRF': spec.macrf = splitTopLevel(stripParens(value)).map(v => v.trim().toUpperCase()).filter(v => v); break;
            case 'RECFM': spec.recfm = stripParens(value).replace(/,/g, '').toUpperCase(); break;
            case 'LRECL': spec.lrecl = parseInt(value, 10) || 0; break;
            case 'BLKSIZE': spec.blksize = parseInt(value, 10) || 0; break;
            case 'EODAD': spec.eodad = value; break;
            case 'SYNAD': spec.synad = value; break;
            case 'DISP': spec.disp = value.toUpperCase() as DispMode; break;
            default: break;
        }
    }
    if (!spec.ddname) return 'DCB needs DDNAME=.';
    if (spec.dsorg !== 'PS') return `DSORG=${spec.dsorg} is not supported yet. Only sequential (PS) datasets are.`;
    if (spec.ddname.length > 8) return `DDNAME ${spec.ddname} is longer than 8 characters.`;
    return spec;
}

// Parse DISP disposition from DCB statement: `DDNAME=IN,DISP=NEW`
export function parseDisp(operands: string): DispMode | undefined {
    for (const item of splitTopLevel(operandField(operands))) {
        const text = item.trim();
        if (text === '') continue;
        const eq = text.indexOf('=');
        if (eq < 0) continue;
        const key = text.slice(0, eq).trim().toUpperCase();
        if (key === 'DISP') {
            const value = text.slice(eq + 1).trim().toUpperCase();
            if (['NEW', 'OLD', 'MOD', 'NONE'].includes(value)) {
                return value as DispMode;
            }
        }
    }
    return undefined;
}
