import * as fs from 'fs';
import * as path from 'path';
import { asciiToEbcdic, ebcdicToAscii } from './Ebcdic';
import Memory from './Memory';

// Sequential (QSAM) dataset support. A DD name is mapped to a local text file; OPEN reads or
// creates it, GET/PUT move one record at a time between that file and virtual memory, and CLOSE
// writes any output back to disk.
//
// Each line of the local file is one record. Memory holds records as EBCDIC, like all character
// data here, so lines are converted ASCII <-> EBCDIC on the way in and out.
//
// This module deliberately doesn't import `vscode`, so it can be unit-tested on its own. The
// pieces that need it (the DD screen's file dialogs, the workspace folder) live in
// AsmViewProvider and hand plain values in.

// Layout of the DCB in memory. Offsets are those of the QSAM/BSAM DCB (see the IHADCB mapping).
export const DCB_LENGTH = 96;
export const DCB_DSORG = 26;     // 2 bytes, X'4000' = PS
export const DCB_BUFNO = 20;     // 1 byte
export const DCB_EODAD = 33;     // 3 bytes, the end-of-data routine's address
export const DCB_RECFM = 36;     // 1 byte
export const DCB_DDNAME = 40;    // 8 bytes, EBCDIC, blank padded
export const DCB_OFLGS = 48;     // 1 byte, X'10' once opened
export const DCB_SYNAD = 56;     // 4 bytes, flags byte then a 3 byte address
export const DCB_BLKSI = 62;     // 2 bytes
export const DCB_LRECL = 82;     // 2 bytes
export const DCB_OFLGS_OPEN = 0x10;

export const RECFM_F = 0x80;
export const RECFM_V = 0x40;
export const RECFM_U = 0xC0;
export const RECFM_B = 0x10;

export type OpenMode = 'INPUT' | 'OUTPUT' | 'EXTEND';

// DISP disposition: whether to create a new file or require it to exist.
export type DispMode = 'NEW' | 'OLD' | 'MOD' | 'NONE';

// What the DD screen stores per DD name. recfm/lrecl only fill in what the program's DCB left
// blank, the way DD-statement DCB parameters merge into a DCB at OPEN time.
export interface DdMapping {
    ddname: string;
    path: string;
    recfm?: string;
    lrecl?: number;
    disp?: DispMode;      // DISP=NEW/MOD/OLD/NONE - defaults to NONE
    createMode?: 'WORKING_DS' | 'SAME_DIR'; // Where to create files if DISP=NEW
}

// Default values when DCB doesn't specify them
export const DEFAULT_RECFM = 'FB';
export const DEFAULT_LRECL = 80;
export const DEFAULT_DISP: DispMode = 'NONE';
export const DEFAULT_CREATE_MODE: 'WORKING_DS' | 'SAME_DIR' = 'WORKING_DS';

// Working datasets subdirectory for output files
export const WORKING_DS_DIR = 'WORKING_DS';

// The DCB macro's keywords, as parsed from source. Written into the DCB bytes at load time.
export interface DcbSpec {
    label: string;
    ddname: string;
    dsorg: string;
    macrf: string[];
    recfm: string;
    lrecl: number;
    blksize: number;
    eodad: string;
    synad: string;
    disp?: DispMode;     // DISP disposition from DCB statement
}

// An ABEND-style failure, matching how the rest of the interpreter reports them.
function abend(code: string, message: string, cause?: string): Error {
    return cause === undefined ? new Error(`ABEND ${code}. ${message}`) : new Error(`ABEND ${code}. ${message}`, { cause });
}

export function recfmByte(recfm: string): number {
    const text = recfm.toUpperCase();
    let byte = 0;
    if (text.startsWith('F')) byte = RECFM_F;
    else if (text.startsWith('V')) byte = RECFM_V;
    else if (text.startsWith('U')) byte = RECFM_U;
    if (text.includes('B')) byte |= RECFM_B;
    return byte;
}

type RecordKind = 'F' | 'V' | 'U';
function recordKind(recfmByteValue: number): RecordKind {
    if ((recfmByteValue & 0xC0) === RECFM_U) return 'U';
    if (recfmByteValue & RECFM_V) return 'V';
    return 'F';
}

// One dataset between OPEN and CLOSE.
interface OpenDataset {
    dcbAddress: number;
    ddname: string;
    filePath: string;
    mode: OpenMode;
    kind: RecordKind;
    lrecl: number;
    // Input: every record already as EBCDIC bytes. Output: records PUT so far, as ASCII lines.
    records: number[][];
    lines: string[];
    cursor: number;
    bufferAddress: number;
    // PUT in locate mode hands out the buffer and only commits what the program put in it when
    // the next PUT or the CLOSE comes along.
    pendingLocate: boolean;
    isOpen: boolean;
}

interface DatasetSnapshot {
    dcbAddress: number;
    isOpen: boolean;
    cursor: number;
    lineCount: number;
    pendingLocate: boolean;
}

function toEbcdicBytes(text: string): number[] {
    const bytes: number[] = [];
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        // Anything past Latin-1 can't be in the EBCDIC table, so show it as a question mark.
        bytes.push(asciiToEbcdic(code > 0xFF ? 0x3F : code));
    }
    return bytes;
}

function toAsciiText(bytes: number[]): string {
    return String.fromCharCode(...bytes.map(b => ebcdicToAscii(b)));
}

export class DatasetManager {
    private mappings = new Map<string, DdMapping>();
    private datasets = new Map<number, OpenDataset>();
    // Resolves a relative path, normally against the workspace folder. Set by the provider.
    private baseDir: string | undefined;

    setBaseDir(dir: string | undefined) {
        this.baseDir = dir;
    }

    setMappings(list: DdMapping[]) {
        this.mappings = new Map(list.filter(m => m.ddname).map(m => [m.ddname.toUpperCase(), m]));
    }

    getMappings(): Map<string, DdMapping> {
        return this.mappings;
    }

    resolvePath(filePath: string): string {
        if (path.isAbsolute(filePath) || !this.baseDir) return filePath;
        return path.join(this.baseDir, filePath);
    }

    // Forgets every dataset without writing anything - for a fresh Load or Reset, where the old
    // run is being thrown away.
    reset() {
        this.datasets.clear();
    }

    // CLOSE equivalent for everything still open: the program ended (or abended) without closing
    // its files, and the operating system does that for it.
    closeAll(memory: Memory): string[] {
        const problems: string[] = [];
        for (const dataset of this.datasets.values()) {
            if (!dataset.isOpen) continue;
            try {
                this.closeDataset(dataset, memory);
            } catch (e) {
                problems.push((e as Error).message);
            }
        }
        return problems;
    }

    // --- Step Back support -------------------------------------------------------------------
    // Only cursor positions and output lengths are saved, since output is append-only. Restoring
    // truncates it back. A CLOSE that Step Back undoes can't un-write the file, but re-closing
    // rewrites the whole file from the lines kept here, so the result is the same.
    snapshot(): DatasetSnapshot[] {
        return [...this.datasets.values()].map(d => ({
            dcbAddress: d.dcbAddress,
            isOpen: d.isOpen,
            cursor: d.cursor,
            lineCount: d.lines.length,
            pendingLocate: d.pendingLocate,
        }));
    }

    restore(snapshots: DatasetSnapshot[]) {
        const keep = new Set(snapshots.map(s => s.dcbAddress));
        // Opened after this point in history: it never happened yet.
        for (const address of [...this.datasets.keys()]) {
            if (!keep.has(address)) this.datasets.delete(address);
        }
        for (const snap of snapshots) {
            const dataset = this.datasets.get(snap.dcbAddress);
            if (!dataset) continue;
            dataset.isOpen = snap.isOpen;
            dataset.cursor = snap.cursor;
            dataset.pendingLocate = snap.pendingLocate;
            dataset.lines.length = Math.min(dataset.lines.length, snap.lineCount);
        }
    }

    // --- OPEN / CLOSE ------------------------------------------------------------------------
    open(memory: Memory, dcbAddress: number, mode: OpenMode, mapping?: DdMapping): void {
        const existing = this.datasets.get(dcbAddress);
        if (existing?.isOpen) {
            // Real OPEN on an open DCB is ignored.
            return;
        }

        const ddname = toAsciiText(readBytes(memory, dcbAddress + DCB_DDNAME, 8)).trim().toUpperCase();
        if (!ddname) {
            throw abend('S013', 'OPEN found no DDNAME in the DCB.');
        }
        
        // Get mapping from DD tab, or create a default one if not set
        let mappingToUse = mapping || this.mappings.get(ddname);
        if (!mappingToUse) {
            // No mapping in DD tab, create a default one with empty path
            mappingToUse = { ddname, path: '' };
            this.mappings.set(ddname, mappingToUse);
        }
        
        // If no path is specified, use the WORKING_DS subdirectory based on DISP and CREATE_MODE
        if (!mappingToUse.path.trim()) {
            const workingDir = path.join(this.baseDir || '', WORKING_DS_DIR, ddname);
            fs.mkdirSync(workingDir, { recursive: true });
            mappingToUse.path = path.join(workingDir, ddname + '.dat');
        }
        
        if (!mappingToUse.path.trim()) {
            throw abend('S013', `No file is mapped to DD name ${ddname}.`, `Open the DD tab and assign ${ddname} a file.`);
        }
        const filePath = this.resolvePath(mappingToUse.path.trim());
        
        // DISP precedence: DCB statement > DD tab setting > default
        // The DCB's disp field (from DCB macro) takes precedence over DD tab setting
        let disp: DispMode;
        if (mappingToUse.disp) {
            disp = mappingToUse.disp;
        } else {
            disp = DEFAULT_DISP;
        }
        const createMode = mappingToUse?.createMode || DEFAULT_CREATE_MODE;

        // Merge: whatever the DCB left blank is filled from the DD screen, then from defaults.
        let recfm = Number(memory.readByte(dcbAddress + DCB_RECFM));
        if (recfm === 0) recfm = recfmByte(mappingToUse?.recfm || DEFAULT_RECFM);
        let lrecl = Number(memory.readHalfword(dcbAddress + DCB_LRECL));
        if (lrecl === 0) lrecl = mappingToUse?.lrecl && mappingToUse.lrecl > 0 ? mappingToUse.lrecl : DEFAULT_LRECL;
        const kind = recordKind(recfm);
        if (kind === 'V' && lrecl < 5) lrecl = 5;

        // If DISP=NEW and file doesn't exist, create it based on createMode
        const fileExists = fs.existsSync(filePath);
        if (disp === 'NEW' && !fileExists) {
            // Create empty file
            try {
                fs.mkdirSync(path.dirname(filePath), { recursive: true });
                fs.writeFileSync(filePath, '', 'latin1');
            } catch (e) {
                throw abend('S213', `Cannot create ${filePath} for DD name ${ddname}.`, (e as Error).message);
            }
        } else if (disp === 'OLD' || disp === 'MOD') {
            // DISP=OLD/MOD requires the file to exist
            if (!fileExists) {
                throw abend('S099', `DD name ${ddname} does not exist for DISP=${disp}. Create the file first or use DISP=NEW.`);
            }
        }

        const dataset: OpenDataset = {
            dcbAddress, ddname, filePath, mode, kind, lrecl,
            records: [], lines: [], cursor: 0, bufferAddress: 0, pendingLocate: false, isOpen: true,
        };

        if (mode === 'INPUT') {
            let text: string;
            try {
                text = fs.readFileSync(filePath, 'latin1');
            } catch (e) {
                throw abend('S213', `Cannot open ${filePath} for input for DD name ${ddname}.`, (e as Error).message);
            }
            for (const line of splitLines(text)) {
                dataset.records.push(this.lineToRecord(line, kind, lrecl));
            }
        } else if (mode === 'EXTEND') {
            // Existing lines stay, new ones are added after them. A file that doesn't exist yet
            // simply starts empty.
            try {
                dataset.lines = splitLines(fs.readFileSync(filePath, 'latin1'));
            } catch {
                dataset.lines = [];
            }
        } else {
            // OUTPUT replaces whatever was there. Checked now rather than at CLOSE so a bad path
            // fails where the program can be seen opening it.
            try {
                fs.mkdirSync(path.dirname(filePath), { recursive: true });
            } catch (e) {
                throw abend('S213', `Cannot create ${filePath} for output for DD name ${ddname}.`, (e as Error).message);
            }
        }

        dataset.bufferAddress = memory.allocateMemory(Math.max(lrecl, 1));
        this.datasets.set(dcbAddress, dataset);

        // OPEN's visible effects on the DCB: the open flag, plus any fields it filled in.
        memory.writeByte(dcbAddress + DCB_OFLGS, Number(memory.readByte(dcbAddress + DCB_OFLGS)) | DCB_OFLGS_OPEN);
        memory.writeByte(dcbAddress + DCB_RECFM, recfm);
        memory.writeHalfword(dcbAddress + DCB_LRECL, lrecl);
    }

    close(memory: Memory, dcbAddress: number): void {
        const dataset = this.datasets.get(dcbAddress);
        // Real CLOSE on a DCB that isn't open does nothing.
        if (!dataset || !dataset.isOpen) return;
        this.closeDataset(dataset, memory);
    }

    private closeDataset(dataset: OpenDataset, memory: Memory) {
        if (dataset.pendingLocate) this.commitLocate(dataset, memory);
        if (dataset.mode !== 'INPUT') {
            const body = dataset.lines.join('\n') + (dataset.lines.length ? '\n' : '');
            try {
                fs.mkdirSync(path.dirname(dataset.filePath), { recursive: true });
                fs.writeFileSync(dataset.filePath, body, 'latin1');
            } catch (e) {
                dataset.isOpen = false;
                throw abend('S213', `Cannot write ${dataset.filePath} for DD name ${dataset.ddname}.`, (e as Error).message);
            }
        }
        dataset.isOpen = false;
        try {
            memory.writeByte(dataset.dcbAddress + DCB_OFLGS, Number(memory.readByte(dataset.dcbAddress + DCB_OFLGS)) & ~DCB_OFLGS_OPEN);
        } catch {
            // The DCB's memory is gone (a reload); nothing to clear.
        }
    }

    // --- GET / PUT ---------------------------------------------------------------------------
    // Returns the address of the record in the dataset's buffer, or null at end of data. For
    // RECFM=U the record's length is returned too, since the program has no other way to know it.
    get(memory: Memory, dcbAddress: number, areaAddress?: number): { address: number, length: number } | null {
        const dataset = this.requireOpen(dcbAddress, 'GET');
        if (dataset.mode !== 'INPUT') {
            throw abend('S002', `GET issued against DD name ${dataset.ddname}, which is open for output.`);
        }
        if (dataset.cursor >= dataset.records.length) return null;
        const record = dataset.records[dataset.cursor++];
        record.forEach((byte, i) => memory.writeByte(dataset.bufferAddress + i, byte));
        if (areaAddress !== undefined) {
            record.forEach((byte, i) => memory.writeByte(areaAddress + i, byte));
        }
        return { address: dataset.bufferAddress, length: record.length };
    }

    // `areaAddress` set: move mode, the record is taken from there. Unset: locate mode, the
    // program fills the dataset's buffer itself, and the record is taken from it later.
    // Returns the buffer address in locate mode.
    put(memory: Memory, dcbAddress: number, areaAddress?: number): number {
        const dataset = this.requireOpen(dcbAddress, 'PUT');
        if (dataset.mode === 'INPUT') {
            throw abend('S002', `PUT issued against DD name ${dataset.ddname}, which is open for input.`);
        }
        // The previous locate-mode record is complete now that another PUT has come.
        if (dataset.pendingLocate) this.commitLocate(dataset, memory);

        if (areaAddress !== undefined) {
            this.commitRecordFrom(dataset, memory, areaAddress);
            return dataset.bufferAddress;
        }
        // Locate mode starts from a blank buffer, so a short record isn't padded with the last one.
        const blank = dataset.kind === 'F' ? 0x40 : 0x00;
        for (let i = 0; i < dataset.lrecl; i++) memory.writeByte(dataset.bufferAddress + i, blank);
        dataset.pendingLocate = true;
        return dataset.bufferAddress;
    }

    private commitLocate(dataset: OpenDataset, memory: Memory) {
        dataset.pendingLocate = false;
        this.commitRecordFrom(dataset, memory, dataset.bufferAddress);
    }

    private commitRecordFrom(dataset: OpenDataset, memory: Memory, address: number) {
        let length = dataset.lrecl;
        let start = address;
        if (dataset.kind === 'V') {
            // Variable records start with a 4 byte descriptor whose first halfword is the whole
            // record's length, itself included.
            const total = Number(memory.readHalfword(address));
            length = Math.max(0, Math.min(total, dataset.lrecl) - 4);
            start = address + 4;
        } else if (dataset.kind === 'U') {
            // Undefined records have no other source for their length than the DCB's LRECL field.
            length = Number(memory.readHalfword(dataset.dcbAddress + DCB_LRECL));
        }
        const bytes = readBytes(memory, start, length);
        // Trailing blanks are dropped so output files stay tidy; reading pads them back.
        dataset.lines.push(toAsciiText(bytes).replace(/ +$/, ''));
    }

    private requireOpen(dcbAddress: number, verb: string): OpenDataset {
        const dataset = this.datasets.get(dcbAddress);
        if (!dataset || !dataset.isOpen) {
            throw abend('S002', `${verb} issued against a DCB that is not open.`);
        }
        return dataset;
    }

    // A text line as the EBCDIC record the program will see.
    private lineToRecord(line: string, kind: RecordKind, lrecl: number): number[] {
        const data = toEbcdicBytes(line);
        if (kind === 'F') {
            const record = data.slice(0, lrecl);
            while (record.length < lrecl) record.push(0x40);
            return record;
        }
        if (kind === 'V') {
            const body = data.slice(0, Math.max(0, lrecl - 4));
            const total = body.length + 4;
            return [(total >> 8) & 0xFF, total & 0xFF, 0, 0, ...body];
        }
        return data.slice(0, lrecl);
    }
}

function readBytes(memory: Memory, address: number, length: number): number[] {
    const bytes: number[] = [];
    for (let i = 0; i < length; i++) bytes.push(Number(memory.readByte(address + i)));
    return bytes;
}

// Lines of a text file: either line ending works, and a trailing newline doesn't make an extra
// empty record at the end.
export function splitLines(text: string): string[] {
    if (text === '') return [];
    const lines = text.split(/\r?\n/);
    if (lines[lines.length - 1] === '') lines.pop();
    return lines;
}

// The one manager the interpreter uses. execute.ts is a plain function of the machine state, and
// the state is serialized to the webview and back, so none of this lives in it.
export const datasets = new DatasetManager();

// Builds the DCB the macro describes into memory, at load time, with the fields a program (or
// OPEN) reads: data set organization, record format, DD name, LRECL, BLKSIZE and the EODAD/SYNAD
// routine addresses. Access method flags (MACRF) aren't laid out; the interpreter decides GET and
// PUT behaviour from the statements themselves.
export function writeDcb(memory: Memory, address: number, spec: DcbSpec, eodadAddress: number, synadAddress: number): void {
    memory.writeHalfword(address + DCB_DSORG, 0x4000);
    memory.writeByte(address + DCB_RECFM, recfmByte(spec.recfm));
    const name = spec.ddname.padEnd(8, ' ');
    for (let i = 0; i < 8; i++) memory.writeByte(address + DCB_DDNAME + i, asciiToEbcdic(name.charCodeAt(i)));
    memory.writeHalfword(address + DCB_LRECL, spec.lrecl);
    memory.writeHalfword(address + DCB_BLKSI, spec.blksize);
    // Both routine fields are a word whose low three bytes hold the address on real hardware.
    // Addresses here are full 32-bit values (a CSECT loads at 0x18E00000, past what 24 bits
    // hold), so the whole word carries the address, as a 31-bit one would.
    memory.writeFullword(address + DCB_EODAD - 1, eodadAddress);
    memory.writeFullword(address + DCB_SYNAD, synadAddress);
    memory.writeByte(address + DCB_OFLGS, 0);
}
