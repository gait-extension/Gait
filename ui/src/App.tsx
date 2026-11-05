import './App.css';
import { once } from './utils';
import useMachineStore from './MachineStore';
import { deserializeMachine } from '../../src/IMachineState';
import VsCodeApi from './VsCodeApi';
import RunScreen from './RunScreen';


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
                        setLogoUri(message.logoUri);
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

    return (
        <div
            style={{
                width: '100%',
                height: '100%',
                background: 'black',
                boxSizing: 'border-box',
                position: 'relative',
                overflow: 'hidden',
                padding: fluid(20, 96)
            }}>
            <div
                style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: fluid(8, 32)
                }}>

                <img src={LogoURI} alt="Gait Logo" style={{ width: fluid(40, 480), maxWidth: '100%', height: 'auto' }} />

                <div style={{ color: 'white', fontSize: fluid(16, 34), fontFamily: 'Inter, sans-serif', fontWeight: '400', lineHeight: '1.4' }}>
                    Welcome to Gait, the High-level Assembler Interpreter for VScode!
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: fluid(6, 12) }}>
                    <div style={{ color: 'white', fontSize: fluid(13, 20), fontFamily: 'Inter, sans-serif', fontWeight: '800', letterSpacing: '0.05em' }}>
                        Start
                    </div>
                    <div style={{ color: '#CCCCCC', fontSize: fluid(13, 20), fontFamily: 'Inter, sans-serif', fontWeight: '500', lineHeight: '1.5' }}>
                        Highlight a section of code, right-click the selection, and choose “<span style={{ color: 'white', fontWeight: '700' }}>Load Assembly Code</span>” from the context menu.
                    </div>
                </div>
            </div>

            <div
                style={{
                    position: 'absolute',
                    right: fluid(20, 96),
                    bottom: fluid(12, 64),
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-end',
                    gap: fluid(6, 14)
                }}>
                <img
                    style={{ width: fluid(64, 130), height: 'auto', opacity: 0.7 }}
                    src="https://cdn.nwe.io/files/x/9a/36/18c0753905389955eeef81d868eb.png"
                    alt="21CS Logo"
                />
                <div style={{ color: '#666666', fontSize: fluid(11, 16), fontFamily: 'Inter, sans-serif', fontWeight: '400', lineHeight: '1.4', textAlign: 'right' }}>
                    Pre-Release Version: 1.1.4<br/>
                    21CS Proprietary Software
                </div>
            </div>
        </div>
    );
}

