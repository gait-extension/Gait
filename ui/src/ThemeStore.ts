import { create } from "zustand";

// Derives the lighter "accent text" shade from a chosen accent color, matching the relationship
// between the original defaults (#A074C4 accent / #B180D7 accent text - each channel of the
// text color is the accent's channel nudged toward white).
function lightenHex(hex: string, amount: number): string {
    const num = parseInt(hex.replace('#', ''), 16);
    const channel = (shift: number) => {
        const c = (num >> shift) & 0xFF;
        return Math.min(255, Math.round(c + (255 - c) * amount));
    };
    const r = channel(16), g = channel(8), b = channel(0);
    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1).toUpperCase()}`;
}

// Darker sibling of lightenHex - blends each channel toward black instead of white. Used where
// something needs to read as "the accent color, but dimmed" against a background that might
// itself already be the full-strength accent color (e.g. a breakpoint dot sitting on the
// highlighted current line) - at full strength the two would be indistinguishable.
export function darkenHex(hex: string, amount: number): string {
    const num = parseInt(hex.replace('#', ''), 16);
    const channel = (shift: number) => {
        const c = (num >> shift) & 0xFF;
        return Math.max(0, Math.round(c * (1 - amount)));
    };
    const r = channel(16), g = channel(8), b = channel(0);
    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1).toUpperCase()}`;
}

// Picks readable text color (near-black or white) for content sitting on top of a given
// background color, via the standard perceived-brightness (YIQ) formula - used wherever the
// accent itself is the background (e.g. the highlighted code line), so bright presets like
// yellow or white still get legible text instead of assuming white always works.
export function getContrastColor(hex: string): string {
    const num = parseInt(hex.replace('#', ''), 16);
    const r = (num >> 16) & 0xFF;
    const g = (num >> 8) & 0xFF;
    const b = num & 0xFF;
    const brightness = (r * 299 + g * 587 + b * 114) / 1000;
    return brightness > 150 ? '#1A1A1A' : '#FFFFFF';
}

const DEFAULT_ACCENT = '#A074C4';

export interface ThemeStore {
    accentColor: string;
    accentTextColor: string;
    setAccentColor: (color: string) => void;
}

const useThemeStore = create<ThemeStore>((set) => ({
    accentColor: DEFAULT_ACCENT,
    accentTextColor: lightenHex(DEFAULT_ACCENT, 0.18),
    setAccentColor: (color: string) => set({ accentColor: color, accentTextColor: lightenHex(color, 0.18) }),
}));

export default useThemeStore;
