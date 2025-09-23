import useMachineStore from "./MachineStore";

export default function ExecuteControls() {
    let {running, runInterpreter, stopInterpreter, runInterpreterSBS, clearFunc} = useMachineStore();

    const toggle = () => {
        if (running) {
            stopInterpreter();
        } else {
            runInterpreter();
        }
    }


    return <div className="controls">
    <button style={{marginRight: 10}} onClick={toggle}>{running ? 'Stop' : 'Run'}</button>
    <button disabled={running} onClick={runInterpreterSBS}>Step</button>

    <button style={{marginLeft: 10}} onClick={clearFunc}>Clear</button>

    </div>

}
