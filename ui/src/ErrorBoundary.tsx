import { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
    children: ReactNode;
}

interface State {
    error: Error | null;
}

// Without this, an uncaught render error unmounts the entire tree - the webview just goes blank
// (reading as a solid black screen, since nothing sets a background at the root level once React
// has nothing left to render), with the actual error only visible in the WEBVIEW's own DevTools
// (Command Palette > "Developer: Open Webview Developer Tools") - a separate console from the
// main window's, easy to miss. Catching it here surfaces the real error directly in the page.
export default class ErrorBoundary extends Component<Props, State> {
    state: State = { error: null };

    static getDerivedStateFromError(error: Error): State {
        return { error };
    }

    componentDidCatch(error: Error, info: ErrorInfo) {
        console.error('Forge UI crashed:', error, info.componentStack);
    }

    render() {
        if (this.state.error) {
            return (
                <div style={{
                    width: '100%',
                    height: '100%',
                    boxSizing: 'border-box',
                    padding: 20,
                    background: '#1E1E1E',
                    color: '#CCCCCC',
                    fontFamily: "'Roboto Mono', Consolas, monospace",
                    fontSize: 12,
                    whiteSpace: 'pre-wrap',
                    overflow: 'auto',
                }}>
                    <div style={{ color: '#E5484D', fontWeight: 700, fontSize: 13, marginBottom: 10 }}>
                        Forge hit an unexpected error while rendering:
                    </div>
                    <div>{this.state.error.message}</div>
                    <div style={{ color: '#606060', marginTop: 10 }}>{this.state.error.stack}</div>
                </div>
            );
        }
        return this.props.children;
    }
}
