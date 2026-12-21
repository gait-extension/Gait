import './App.css';
import { once } from './utils';
import useMachineStore from './MachineStore';
import { deserializeMachine } from '../../src/IMachineState';
import VsCodeApi from './VsCodeApi';
import RunScreen from './RunScreen';
import { useLayoutEffect, useRef, useState } from 'react';


const FLUID_UNIT = 'min(1vw, 2.2vh)';
const FLUID_UNIT_MIN = 1.8;
const FLUID_UNIT_MAX = 22;
function fluid(minPx: number, maxPx: number) {
    const a = (maxPx - minPx) / (FLUID_UNIT_MAX - FLUID_UNIT_MIN);
    const b = minPx - a * FLUID_UNIT_MIN;
    return `clamp(${minPx}px, calc(${a.toFixed(4)} * ${FLUID_UNIT} + ${b.toFixed(4)}px), ${maxPx}px)`;
}

export function App() {
    const { loaded, updateFromExtension, stopFromExtension, setLogoUri, setDdState } = useMachineStore();

    once(() => {
        window.addEventListener('message', event => {
            const message = event.data; // The json data that the extension sent

            switch (message.type) {
                case 'vm-run-update':
                    {
                        updateFromExtension(deserializeMachine(message.machineState), message.touchedRegisters ?? [], message.touchedAddresses ?? [], message.canStepBack ?? false, message.wtoDelta);
                        break;
                    }
                case 'vm-termination':
                    {
                        stopFromExtension(deserializeMachine(message.machineState));
                        break;
                    }
                case 'vm-init-logo':
                    {
                        setLogoUri(message.logoUri, message.companyLogoUri);
                        break;
                    }
                case 'dd-state':
                    {
                        setDdState({ baseDir: message.baseDir ?? '', mappings: message.mappings ?? [] });
                        break;
                    }
            }
        });

        VsCodeApi.postMessage({ type: 'webview-ready' });
    });

    if (!loaded) {
        return <WelcomeScreen/>
    } else {
        return <RunScreen/>
    }
}

function WelcomeScreen() {
    let {machine} = useMachineStore();
    let LogoURI = machine?.LogoUri;
    let CompanyLogoURI = machine?.CompanyLogoUri;

    // The footer (21CS logo, version, license) stays pinned to the bottom-right corner, and the
    // text above wraps around it. CSS can't float something to the BOTTOM of a box directly, so
    // two right floats do it: an invisible zero-width one as tall as everything above the footer,
    // then the footer itself, which can only sit below it. Text lines beside the footer get
    // shorter automatically, and lines elsewhere keep their full width.
    // The spacer's height needs the footer's height, which depends on the window size, so it is
    // measured (and re-measured whenever it changes, such as when its logo finishes loading).
    const footerRef = useRef<HTMLDivElement>(null);
    const [footerHeight, setFooterHeight] = useState<number | null>(null);
    useLayoutEffect(() => {
        const footer = footerRef.current;
        if (!footer) return;
        const measure = () => setFooterHeight(Math.ceil(footer.getBoundingClientRect().height));
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(footer);
        return () => observer.disconnect();
    }, []);

    return (
        <div
            style={{
                width: '100%',
                height: '100%',
                background: 'black',
                boxSizing: 'border-box',
                overflow: 'hidden',
                padding: fluid(20, 96),
                // How far the footer has always sat from the bottom edge.
                paddingBottom: fluid(12, 64)
            }}>
            <div style={{ position: 'relative', height: '100%' }}>
                <div style={{ float: 'right', width: 0, height: footerHeight === null ? '100%' : `calc(100% - ${footerHeight}px)` }}/>
                <div
                    ref={footerRef}
                    style={{
                        float: 'right',
                        clear: 'right',
                        // Keeps wrapped text from touching the footer.
                        marginLeft: fluid(12, 32),
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'flex-end',
                        gap: fluid(6, 14)
                    }}>
                    {CompanyLogoURI && (
                        <img
                            style={{ width: fluid(64, 130), height: 'auto', opacity: 0.7 }}
                            src={CompanyLogoURI}
                            alt="21CS Logo"
                        />
                    )}
                    <div style={{ color: '#666666', fontSize: fluid(11, 16), fontFamily: 'Inter, sans-serif', fontWeight: '400', lineHeight: '1.4', textAlign: 'right' }}>
                        Version 1.2.0<br/>
                        Licensed under the Apache License 2.0
                    </div>
                </div>

                {/* Plain blocks, not a flex column: lines of text only wrap around a float when
                    their box isn't its own flex/block-formatting container. */}
                <img src={LogoURI} alt="Gait Logo" style={{ display: 'block', width: fluid(40, 480), maxWidth: '100%', height: 'auto' }} />

                <div style={{ marginTop: fluid(8, 32), color: 'white', fontSize: fluid(16, 34), fontFamily: 'Inter, sans-serif', fontWeight: '400', lineHeight: '1.4' }}>
                    Welcome to Gait, the High-level Assembler Interpreter for VScode!
                </div>

                <div style={{ marginTop: fluid(8, 32) }}>
                    <div style={{ color: 'white', fontSize: fluid(13, 20), fontFamily: 'Inter, sans-serif', fontWeight: '800', letterSpacing: '0.05em' }}>
                        Start
                    </div>
                    <div style={{ marginTop: fluid(6, 12), color: '#CCCCCC', fontSize: fluid(13, 20), fontFamily: 'Inter, sans-serif', fontWeight: '500', lineHeight: '1.5' }}>
                        Highlight a section of code, right-click the selection, and choose “<span style={{ color: 'white', fontWeight: '700' }}>Load Assembly Code</span>” from the context menu.
                    </div>
                </div>
            </div>
        </div>
    );
}
