// IBM packed decimal (BCD) codec: two digits per byte, except the last byte, which holds one
// digit plus a 4-bit sign nibble. Used by ZAP/AP/SP/CP/MP/DP.
//
// Sign nibbles: C/A/E/F read as positive, B/D read as negative; only C/D are ever written.
const POSITIVE_SIGN_NIBBLE = 0xC;
const NEGATIVE_SIGN_NIBBLE = 0xD;
const POSITIVE_SIGN_NIBBLES = [0xA, 0xC, 0xE, 0xF];
const NEGATIVE_SIGN_NIBBLES = [0xB, 0xD];

// Converts a signed decimal value into `byteLength` packed bytes. Digits beyond the field's
// capacity ((byteLength * 2) - 1, since the last nibble is the sign) are dropped from the
// high-order end; `overflow` reports whether that happened, so callers can set condition code 3.
export function packDecimal(value: bigint, byteLength: number): { bytes: number[], overflow: boolean } {
    const negative = value < 0n;
    let digits = (negative ? -value : value).toString(10);
    const maxDigits = byteLength * 2 - 1;

    const overflow = digits.length > maxDigits;
    if (overflow) {
        digits = digits.slice(digits.length - maxDigits);
    }
    digits = digits.padStart(maxDigits, '0');

    const nibbles: number[] = [];
    for (const ch of digits) {
        nibbles.push(ch.charCodeAt(0) - 48);
    }
    nibbles.push(negative ? NEGATIVE_SIGN_NIBBLE : POSITIVE_SIGN_NIBBLE);

    const bytes: number[] = [];
    for (let i = 0; i < nibbles.length; i += 2) {
        bytes.push((nibbles[i] << 4) | nibbles[i + 1]);
    }
    return { bytes, overflow };
}

// Converts packed bytes back into a signed decimal value. Throws if a digit nibble isn't 0-9 or
// the sign nibble isn't recognized (real hardware raises a data exception, ABEND S0C7, here).
export function unpackDecimal(bytes: number[]): bigint {
    if (bytes.length === 0) return 0n;

    let digits = '';
    for (let i = 0; i < bytes.length - 1; i++) {
        const hi = (bytes[i] >> 4) & 0xF;
        const lo = bytes[i] & 0xF;
        if (hi > 9 || lo > 9) {
            throw new Error("ABEND S0C7. Invalid packed decimal data.", { cause: `Byte ${i} (0x${bytes[i].toString(16).toUpperCase()}) isn't a valid packed digit pair.` });
        }
        digits += String(hi) + String(lo);
    }

    const lastByte = bytes[bytes.length - 1];
    const lastDigit = (lastByte >> 4) & 0xF;
    const signNibble = lastByte & 0xF;
    if (lastDigit > 9) {
        throw new Error("ABEND S0C7. Invalid packed decimal data.", { cause: `Last byte's digit nibble (0x${lastDigit.toString(16).toUpperCase()}) isn't 0-9.` });
    }
    if (!POSITIVE_SIGN_NIBBLES.includes(signNibble) && !NEGATIVE_SIGN_NIBBLES.includes(signNibble)) {
        throw new Error("ABEND S0C7. Invalid packed decimal data.", { cause: `Sign nibble 0x${signNibble.toString(16).toUpperCase()} isn't a recognized sign.` });
    }
    digits += String(lastDigit);

    const magnitude = BigInt(digits);
    return NEGATIVE_SIGN_NIBBLES.includes(signNibble) ? -magnitude : magnitude;
}

// PACK: zoned decimal to packed decimal. Zoned decimal stores one digit per byte (low nibble =
// digit, high nibble = zone, normally 0xF - what asciiToEbcdic gives a digit char, e.g. '5' ->
// 0xF5), except the last byte, whose high nibble is the sign. Unlike unpackDecimal, this doesn't
// validate digits - real PACK just moves nibbles around. Excess high-order digits are dropped or
// zero-padded to fit `packedLength`, same as packDecimal.
export function zonedToPacked(zonedBytes: number[], packedLength: number): number[] {
    if (zonedBytes.length === 0) zonedBytes = [0xF0];

    const digits = zonedBytes.map(b => b & 0xF);
    const sign = (zonedBytes[zonedBytes.length - 1] >> 4) & 0xF;
    const digitsNeeded = packedLength * 2 - 1;

    let finalDigits: number[];
    if (digits.length > digitsNeeded) {
        finalDigits = digits.slice(digits.length - digitsNeeded);
    } else if (digits.length < digitsNeeded) {
        finalDigits = [...Array(digitsNeeded - digits.length).fill(0), ...digits];
    } else {
        finalDigits = digits;
    }

    const nibbles = [...finalDigits, sign];
    const bytes: number[] = [];
    for (let i = 0; i < nibbles.length; i += 2) {
        bytes.push((nibbles[i] << 4) | nibbles[i + 1]);
    }
    return bytes;
}

// UNPK: packed decimal back to zoned decimal - the reverse of zonedToPacked. Every digit gets
// zone 0xF except the last byte, whose zone is the source's sign nibble instead - the classic
// zoned decimal "overpunch" (e.g. positive 5 becomes 0xC5, which reads as EBCDIC letter 'E', not
// digit '5'). Same truncate/pad rule as zonedToPacked.
export function packedToZoned(packedBytes: number[], zonedLength: number): number[] {
    const nibbles: number[] = [];
    for (const b of packedBytes) {
        nibbles.push((b >> 4) & 0xF);
        nibbles.push(b & 0xF);
    }
    const sign = nibbles[nibbles.length - 1];
    let digits = nibbles.slice(0, nibbles.length - 1);

    if (digits.length > zonedLength) {
        digits = digits.slice(digits.length - zonedLength);
    } else if (digits.length < zonedLength) {
        digits = [...Array(zonedLength - digits.length).fill(0), ...digits];
    }

    const bytes = digits.map(d => 0xF0 | d);
    if (bytes.length > 0) {
        bytes[bytes.length - 1] = (sign << 4) | digits[digits.length - 1];
    }
    return bytes;
}
