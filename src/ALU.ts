import IMachineState from "./IMachineState";

export enum ALUOp {
    ADD, SUB, CMP, MUL,
    XOR, AND, OR,
};

export interface ALUOptions {
    bits: number,
    setCC: boolean,
    signed: boolean,
}

/**
 * Main function is doOperation()
 * 
 * All numbers should come in as unsigned bigints, and will leave as unsigned bigints
 */
export default class ALU {
    machine: IMachineState;

    constructor(machine: IMachineState) {
        this.machine = machine;
    }

    public doOperation(operation: ALUOp, a: bigint, b: bigint, options?: Partial<ALUOptions>) {
        let opts = this.getOptions(operation, options);
        a = this.preprocess(a, opts);
        b = this.preprocess(b, opts);
        let result;

        switch (operation) {
            case ALUOp.ADD:
                result = a + b;
                break;

            case ALUOp.CMP:
                this.setConditionCompare(a, b);
                result = a - b;
                break;

            case ALUOp.SUB:
                result = a - b;
                break; 

            case ALUOp.MUL:
                opts.bits *= 2;
                result = a * b;
                break;

            case ALUOp.XOR:
                result = a ^ b;
                break;

            case ALUOp.AND:
                result = a & b;
                break;

            case ALUOp.OR:
                result = a | b;
                break;
        }

        return this.postprocess(result, operation, opts);
    }

    /* div is special returning 2 values, and I don't feel like cramming it in with the other operations */
    public div(a: bigint, b: bigint, options?: Partial<ALUOptions>) {
        let opts = this.getOptions(ALUOp.MUL, options);     // same config as MUL
        a = this.preprocess(a, opts);
        b = this.preprocess(b, opts);
        let result = this.postprocess(a / b, ALUOp.MUL, opts);
        let remainder = this.postprocess(a % b, ALUOp.MUL, opts);

        return [result, remainder];
    }

    private preprocess(val: bigint, opts: ALUOptions) {
        if (opts.signed) {
            return this.toSigned(val, opts.bits);
        } else {
            return val;
        }
    }

    private postprocess(result: bigint, operation: ALUOp, options: ALUOptions) {
        if (!options.setCC) return this.toUnsigned(result, options.bits);
        let isSub = true;
        
        switch (operation) {
            case ALUOp.MUL:
            case ALUOp.ADD:
                isSub = false;
            
            case ALUOp.SUB:
                if (options.signed) {
                    this.setConditionArithmetic(result, options.bits);
                } else {
                    this.setConditionLogical(result, options.bits, isSub);
                }
                break;

            case ALUOp.XOR:
            case ALUOp.AND:
            case ALUOp.OR:
                this.setConditionBitwise(result);
        }

        return this.toUnsigned(result, options.bits);
    }

    private getOptions(operation: ALUOp, optionsIn: Partial<ALUOptions> | undefined): ALUOptions {
        if (!optionsIn) optionsIn = {};

        let defaults: ALUOptions = {
            bits: 32,
            setCC: false,
            signed: true,
        };

        // operation specific overrides
        switch (operation) {
            case ALUOp.ADD:
            case ALUOp.SUB:
            case ALUOp.CMP:
                defaults.setCC = true;
                break;

            case ALUOp.XOR:
            case ALUOp.AND:
            case ALUOp.OR:
                defaults.setCC = true;
                defaults.signed = false;
                break;
        }

        return {
            bits: optionsIn.bits || defaults.bits,
            setCC: optionsIn.setCC || defaults.setCC,
            signed: optionsIn.signed || defaults.signed,
        };
    }

    // Public so SLA/SRA in execute.ts can reuse this for their own overflow/sign detection.
    public setConditionArithmetic(res: bigint, bits: number) {
        if (res !== BigInt.asIntN(bits, res)) {
            // overflow occurred
            this.machine.conditionCode = 3;
        } else if (res === 0n) {
            this.machine.conditionCode = 0;
        } else if (res < 0n) {
            this.machine.conditionCode = 1;
        } else if (res > 0n) {
            this.machine.conditionCode = 2;
        }
    }

    private setConditionLogical(res: bigint, bits: number, isSub?: boolean) {
        let trunc = BigInt.asUintN(bits, res);
        let isZero = trunc === 0n;
        let hasBorrow = res < 0n;
        let hasCarry = (isSub) ? !hasBorrow : (res !== trunc);
        if (hasCarry) {
            if (isZero) {
                this.machine.conditionCode = 2;
            } else {
                this.machine.conditionCode = 3;
            }
        } else {
            if (isZero) {
                this.machine.conditionCode = 0;
            } else {
                this.machine.conditionCode = 1;
            }
        }
    }

    private setConditionBitwise(res: bigint) {
        this.machine.conditionCode = (res === 0n) ? 0 : 1;
    }

    private setConditionCompare(a: bigint, b: bigint) {
        if (a === b) {
            this.machine.conditionCode = 0;
        } else if (a < b) {
            this.machine.conditionCode = 1;
        } else if (a > b) {
            this.machine.conditionCode = 2;
        }
    }

    toUnsigned(realValue: bigint, bits: number) {
        return BigInt.asUintN(bits, realValue);
    }

    toSigned(value: bigint, bits: number) {
        return BigInt.asIntN(bits, value);
    }
}