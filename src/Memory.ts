export interface IMemoryBank {
    [base: number]: number[];
}

export default class Memory {
    memory: IMemoryBank;
    nextAddress: number = 0x18E00000;
    increment: number   = 0x00100000;

    constructor() {
        this.memory = {};
    }

    allocateMemory(size: number) {
        let address = this.getNextAddress();
        this.memory[address] = [...Array(size).fill(0)];
        return address;
    }

    readFullword(address: number) {
        return this.readSize(address, 4);
    }

    readHalfword(address: number) {
        return this.readSize(address, 2);
    }

    readByte(address: number) {
        return this.readSize(address, 1);
    }

    writeFullword(address: number, value: number) {
        this.writeSize(address, 4, value);
    }

    writeHalfword(address: number, value: number) {
        this.writeSize(address, 2, value);
    }

    writeByte(address: number, value: number) {
        this.writeSize(address, 1, value);
    }

    private getNextAddress() {
        let next = this.nextAddress;
        this.nextAddress += this.increment;
        return next;
    }

    private decompose(address: number): [number, number] {
        let block = address & 0xFFF00000;
        return [block, address - block];
    }

    private readSize(address: number, size: number): number {
        let result = 0;

        for (let i=0; i<size; i++) {
            result = result << 8;
            let [block, offset] = this.decompose(address + i);

            if (!(block in this.memory) || !(offset in this.memory[block])) {
                throw new Error("ABEND S0C4. Attempted to read invalid memory address", {cause: `0x'${address.toString(16).toUpperCase()}' is not allocated memory.`});
            }

            let nextByte = this.memory[block][offset];
            result = result | nextByte;
        }

        return result;
    }

    private writeSize(address: number, size: number, value: number) {
        for (let i=size-1; i>=0; i--) {
            let byte = value & 0xFF;
            let [block, offset] = this.decompose(address + i);

            if (!(block in this.memory) || !(offset in this.memory[block])) {
                throw new Error("ABEND S0C4. Attempted to write to invalid memory address", {cause: `0x'${address.toString(16).toUpperCase()}' is not allocated memory.`});
            }

            this.memory[block][offset] = byte;
            value = value >> 8;
        }
    }
}