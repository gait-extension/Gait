import { create } from "zustand";
import VsCodeApi from "./VsCodeApi";

// Breakpoints are keyed by the same relative `codeLine.lineNum` used to match a parsed
// instruction back to its source line (see getCurrentLineIdx in src/IMachineState.ts) - not the
// absolute displayed line number, since that shifts with `hiStart` depending on where in the
// file the loaded selection started.
export interface BreakpointStore {
    breakpoints: Set<number>;
    toggleBreakpoint: (line: number) => void;
    clearBreakpoints: () => void;
}

// The extension host's own run loop is what actually needs to know where the breakpoints are -
// it executes instructions far faster than a webview round-trip per instruction could keep up
// with, so it has to check breakpoints itself rather than being told to stop after the fact.
// Every change here is pushed over so the extension's copy never goes stale.
function syncToExtension(breakpoints: Set<number>) {
    VsCodeApi.postMessage({ type: 'set-breakpoints', lines: Array.from(breakpoints) });
}

const useBreakpointStore = create<BreakpointStore>((set) => ({
    breakpoints: new Set(),
    toggleBreakpoint: (line) => set((state) => {
        const next = new Set(state.breakpoints);
        if (next.has(line)) next.delete(line); else next.add(line);
        syncToExtension(next);
        return { breakpoints: next };
    }),
    clearBreakpoints: () => set(() => {
        const next = new Set<number>();
        syncToExtension(next);
        return { breakpoints: next };
    }),
}));

export default useBreakpointStore;
