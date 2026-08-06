// Function for parsing the dsect input and creating the json file associated with it.
// Comments will be ignored before this function is called\

import { DSinterface } from "./ParserInterfaces";

export function dsect_parser(dsectLine: string, offsetCounter: number): DSinterface {

    //Split up dsectline into tokens (based on spaces)
    // Third token is optional - a directive with no operand at all (e.g. a bare `CSECT`) would
    // otherwise fail to match this regex entirely, same issue fixed in AsmViewProvider's copy of
    // this same tokenizing pattern. The third token captures the REST of the line (not just the
    // next whitespace-delimited word) so a quoted literal containing embedded spaces (e.g.
    // `CL8'        '` or `CL32' '`, both common DC filler values) doesn't get truncated at its
    // first internal space - every type-detection regex below only looks for a leading substring
    // anyway, so the extra trailing text (quoted value, or even a trailing comment) is harmless.
    let temptokens = dsectLine.match(/^(\S+)?\s+(\S+)(?:\s+(.+))?/) || [];
    let tokens = temptokens.splice(1);

    //case for DSECT label
    if(tokens[1] === "DSECT"){
        let DSECTNAME: DSinterface = {
            Name: tokens[0] || '',
            DStype: 'name field',
            bytelength: 0,
            multiplier: 0,
            offset: 0,
            isDC: false,    //If a defined constant, set to true
            
            
        };
        return DSECTNAME;
    }

    //case for DS:
    else if(tokens[1] === "DS"){
        //list of datatypes to support for demo:

        // Anchored at the start, with a boundary (quote, whitespace, or end-of-string) required
        // right after the type letter - a plain `.includes(...)` search over the whole operand
        // would also match that same letter buried in a trailing comment (e.g. `DS 0C EXIT DATA`
        // has no real D-type spec, but its own comment's "DATA" contains a "D") or, for a type
        // with no digit suffix (H/F/D), in unrelated later text generally. The quote alternative
        // covers this project's own non-standard `DS F'0'`-style usage (real DS never specifies
        // a value - only DC does - but this codebase's demo files do it anyway).
        //case for CharacterLength:
        if(/^\d*CL\d+/.test(tokens[2] ?? '')){
            let CLtokens = tokens[2].match(/(\d+)?CL(\d+)/) || [];

            //case where there is no multiplier
            if (Number.isNaN(Number(CLtokens[1]))){
                CLtokens[1] = String(1);
            }

            let DSobj: DSinterface = {
                Name: tokens[0] || '',
                DStype: 'Character Length',
                length: Number(CLtokens[2]),
                multiplier: Number(CLtokens[1]),
                bytelength: (Number(CLtokens[1]) * Number(CLtokens[2])),
                offset: offsetCounter,
                isDC: false
            };

            return DSobj;

        }
        //case for halfword:
        else if(/^\d*H(['"]|\s|$)/.test(tokens[2] ?? '')){
            //halfword (only has multiplier, length of 2 bytes)
            let Htokens = tokens[2].match(/(\d+)?H/) || [];

            //case where there is no multiplier
            if (Number.isNaN(Number(Htokens[1]))){
                Htokens[1] = String(1);
            }

            let DSobj: DSinterface = {
                Name: tokens[0] || '',
                DStype: 'Halfword',
                multiplier: Number(Htokens[1]),
                offset: offsetCounter,
                bytelength: (2 * Number(Htokens[1])),
                isDC: false
            };

            return DSobj;
            
        }
        //case for fullword:
        else if(/^\d*F(['"]|\s|$)/.test(tokens[2] ?? '')){
            //fullword (only has multiplier, length of 4 bytes)
            let Ftokens = tokens[2].match(/(\d+)?F/) || [];

            //case where there is no multiplier
            if (Number.isNaN(Number(Ftokens[1]))){
                Ftokens[1] = String(1);
            }

            let DSobj: DSinterface = {
                Name: tokens[0] || '',
                DStype: 'Fullword',
                multiplier: Number(Ftokens[1]),
                offset: offsetCounter,
                bytelength: (4 * Number(Ftokens[1])),
                isDC: false
            };

            return DSobj;

        }
        //case for packed decimal:
        else if(/^\d*PL\d+/.test(tokens[2] ?? '')){
            //packed decimal (has a length, no default - PL always requires an explicit length)
            let PLtokens = tokens[2].match(/(\d+)?PL(\d+)/) || [];

            //case where there is no multiplier
            if (Number.isNaN(Number(PLtokens[1]))){
                PLtokens[1] = String(1);
            }

            let DSobj: DSinterface = {
                Name: tokens[0] || '',
                DStype: 'Packed',
                length: Number(PLtokens[2]),
                multiplier: Number(PLtokens[1]),
                bytelength: (Number(PLtokens[1]) * Number(PLtokens[2])),
                offset: offsetCounter,
                isDC: false
            };

            return DSobj;

        }
        //case for double:
        else if(/^\d*D(['"]|\s|$)/.test(tokens[2] ?? '')){
            //double (only has multiplier, length of 8 bytes)
            let Dtokens = tokens[2].match(/(\d+)?D/) || [];

            //case where there is no multiplier
            if (Number.isNaN(Number(Dtokens[1]))){
                Dtokens[1] = String(1);
            }

            let DSobj: DSinterface = {
                Name: tokens[0] || '',
                DStype: 'Double',
                multiplier: Number(Dtokens[1]),
                offset: offsetCounter,
                // A doubleword is 8 bytes, not 4 - a mismatched multiplier here previously threw
                // off the offset of every field declared after a `DS D`.
                bytelength: (8 * Number(Dtokens[1])),
                isDC: false
            };

            return DSobj;

        }
        else{

            //case for DStypes that are not yet supported
            let DSobj: DSinterface = {
                Name: tokens[0] || '',
                DStype: 'Unsupported',
                multiplier: 0,
                // Still occupies its own position in the layout (e.g. `EXDATA DS 0C` is a
                // real HLASM idiom marking "the current location" with a zero-length field) -
                // offset needs to be the running counter, not a hardcoded 0, or the label
                // resolves to the wrong address once something actually reads/writes through it.
                offset: offsetCounter,
                bytelength: 0,
                isDC: false
            };

            return DSobj;
        }
    }

    //case for DC (defined constant) - same length/type rules as DS above, plus the two forms
    //only DC actually uses: a bare `C'...'`/`X'...'` literal with no explicit length, where the
    //field's length comes from how much is inside the quotes rather than a declared L-spec.
    else if(tokens[1] === "DC"){
        // Anchored at the start (unlike DS's own checks above) - a DC's quoted literal content
        // can be arbitrary text (e.g. `C'ABCDEFGH...'` legitimately contains an "H"), so a plain
        // `.includes(...)` search over the whole operand would false-match the type letter
        // buried inside someone's actual string value instead of the length spec in front of it.
        //explicit character length, e.g. `CL8'OP      '`
        if(/^\d*CL\d+/.test(tokens[2] ?? '')){
            let CLtokens = tokens[2].match(/(\d+)?CL(\d+)/) || [];
            if (Number.isNaN(Number(CLtokens[1]))){
                CLtokens[1] = String(1);
            }
            let DSobj: DSinterface = {
                Name: tokens[0] || '',
                DStype: 'Character Length',
                length: Number(CLtokens[2]),
                multiplier: Number(CLtokens[1]),
                bytelength: (Number(CLtokens[1]) * Number(CLtokens[2])),
                offset: offsetCounter,
                isDC: true
            };
            return DSobj;
        }
        //explicit hex length, e.g. `XL64'00'` - the quoted digits don't need to fill the whole
        //declared length (real HLASM pads/truncates); only the length spec matters for layout.
        else if(/^\d*XL\d+/.test(tokens[2] ?? '')){
            let XLtokens = tokens[2].match(/(\d+)?XL(\d+)/) || [];
            if (Number.isNaN(Number(XLtokens[1]))){
                XLtokens[1] = String(1);
            }
            let DSobj: DSinterface = {
                Name: tokens[0] || '',
                DStype: 'Hex',
                length: Number(XLtokens[2]),
                multiplier: Number(XLtokens[1]),
                bytelength: (Number(XLtokens[1]) * Number(XLtokens[2])),
                offset: offsetCounter,
                isDC: true
            };
            return DSobj;
        }
        //halfword, e.g. `H'5'`
        else if(/^\d*H'/.test(tokens[2] ?? '')){
            let Htokens = tokens[2].match(/(\d+)?H/) || [];
            if (Number.isNaN(Number(Htokens[1]))){
                Htokens[1] = String(1);
            }
            let DSobj: DSinterface = {
                Name: tokens[0] || '',
                DStype: 'Halfword',
                multiplier: Number(Htokens[1]),
                offset: offsetCounter,
                bytelength: (2 * Number(Htokens[1])),
                isDC: true
            };
            return DSobj;
        }
        //fullword, e.g. `F'32'`
        else if(/^\d*F'/.test(tokens[2] ?? '')){
            let Ftokens = tokens[2].match(/(\d+)?F/) || [];
            if (Number.isNaN(Number(Ftokens[1]))){
                Ftokens[1] = String(1);
            }
            let DSobj: DSinterface = {
                Name: tokens[0] || '',
                DStype: 'Fullword',
                multiplier: Number(Ftokens[1]),
                offset: offsetCounter,
                bytelength: (4 * Number(Ftokens[1])),
                isDC: true
            };
            return DSobj;
        }
        //packed decimal, e.g. `PL3'0'`
        else if(/^\d*PL\d+/.test(tokens[2] ?? '')){
            let PLtokens = tokens[2].match(/(\d+)?PL(\d+)/) || [];
            if (Number.isNaN(Number(PLtokens[1]))){
                PLtokens[1] = String(1);
            }
            let DSobj: DSinterface = {
                Name: tokens[0] || '',
                DStype: 'Packed',
                length: Number(PLtokens[2]),
                multiplier: Number(PLtokens[1]),
                bytelength: (Number(PLtokens[1]) * Number(PLtokens[2])),
                offset: offsetCounter,
                isDC: true
            };
            return DSobj;
        }
        //double, e.g. `D'0'`
        else if(/^\d*D'/.test(tokens[2] ?? '')){
            let Dtokens = tokens[2].match(/(\d+)?D/) || [];
            if (Number.isNaN(Number(Dtokens[1]))){
                Dtokens[1] = String(1);
            }
            let DSobj: DSinterface = {
                Name: tokens[0] || '',
                DStype: 'Double',
                multiplier: Number(Dtokens[1]),
                offset: offsetCounter,
                bytelength: (8 * Number(Dtokens[1])),
                isDC: true
            };
            return DSobj;
        }
        //bare character constant with no explicit length, e.g. `C'ABCDEF...'` - the field's
        //length is however many characters are between the quotes.
        else if(/^\d*C['"]/.test(tokens[2] ?? '')){
            let content = tokens[2].match(/^\d*C['"]([^'"]*)['"]/) || [];
            let strLen = (content[1] ?? '').length;
            let DSobj: DSinterface = {
                Name: tokens[0] || '',
                DStype: 'Character Length',
                length: strLen,
                multiplier: 1,
                bytelength: strLen,
                offset: offsetCounter,
                isDC: true
            };
            return DSobj;
        }
        //bare hex constant with no explicit length, e.g. `X'00FF'` - two hex digits per byte.
        else if(/^\d*X'/.test(tokens[2] ?? '')){
            let content = tokens[2].match(/^\d*X'([0-9A-Fa-f]*)'/) || [];
            let hexDigits = (content[1] ?? '').length;
            let byteLen = Math.ceil(hexDigits / 2);
            let DSobj: DSinterface = {
                Name: tokens[0] || '',
                DStype: 'Hex',
                length: byteLen,
                multiplier: 1,
                bytelength: byteLen,
                offset: offsetCounter,
                isDC: true
            };
            return DSobj;
        }
        else{
            //case for DC types that are not yet supported - still occupies its own position
            //(offset), even though its layout/value isn't modeled yet.
            let DSobj: DSinterface = {
                Name: tokens[0] || '',
                DStype: 'Unsupported',
                multiplier: 0,
                offset: offsetCounter,
                bytelength: 0,
                isDC: true
            };
            return DSobj;
        }
    }

    //case for EQU
    else if(tokens[1] === "EQU"){

        //case for DStypes that are not yet supported
        let DSobj: DSinterface = {
            Name: tokens[0] || '',
            DStype: 'EQUATES',
            multiplier: 0,
            offset: offsetCounter,
            bytelength: 0,
            isDC: false
        };

        return DSobj;
    }
    //case for END
    else if(tokens[1] === "END"){
        
        //case for DStypes that are not yet supported
        let DSobj: DSinterface = {
            Name: tokens[0] || '',
            DStype: 'END',
            multiplier: 0,
            offset: 0,
            bytelength: 0,
            isDC: false
        };

        return DSobj;
    }
    else{

            //case for DStypes that are not yet supported
            let DSobj: DSinterface = {
                Name: tokens[0] || '',
                DStype: 'Unsupported',
                multiplier: 0,
                offset: 0,
                bytelength: 0,
                isDC: false
            };

            return DSobj;
    }

    //18EXXXX addresssing idea
    //(just prefix offsets with 0x18E to make it look like a real address)
}

//Add to the constructor of 