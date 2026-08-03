// Shared visual language for the whole webview UI - pulled out into its own module (rather than
// living in RunScreen.tsx, which every other component would then have to import) specifically so
// sibling files like FeedbackForm.tsx can reuse it without creating a circular import back to
// RunScreen.tsx (which itself renders FeedbackForm's button).
export const PANEL_BG = '#1E1E1E';
export const BORDER = '1px solid #333333';
export const DIM = '#606060';
export const TEXT = '#CCCCCC';
export const MONO = "'Roboto Mono', Consolas, monospace";
export const UI_FONT = "'Inter', sans-serif";
