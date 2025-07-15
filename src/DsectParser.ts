// Function for parsing the dsect input and creating the json file associated with it.
// Comments will be ignored before this function is called\

import { DSinterface } from "./ParserInterfaces";

export function dsect_parser(dsectLine: string, offsetCounter: number): DSinterface {

    //Split up dsectline into tokens (based on spaces)
    let temptokens = dsectLine.match(/^(\S+)?\s+(\S+)\s+(\S+)/) || [];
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

        //case for CharacterLength:
        if(tokens[2]?.includes("CL")){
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
        else if(tokens[2]?.includes("H")){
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
        else if(tokens[2]?.includes("F")){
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
        //case for double:
        else if(tokens[2]?.includes("D")){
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
                bytelength: (4 * Number(Dtokens[1])),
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
    }
    //case for DC:
    else if(tokens[1] === "DC"){

        /*
            Format: label DC rSLn'value'

            r = Repitition Factor

            S = Storage Class
            
            Ln = Length

            Value = Constant value that is enclosed in single quotes.
        */

        //List of data types supported
        if(tokens[2]?.includes("F")){
            //If a numerical value exist
            //within the single quotes.

            let valStr = tokens[2];     //obtain the string
            let firstTicNum = valStr.indexOf("'"); //obtain the index of the first tick
            let lastTicNum = valStr.indexOf("'", firstTicNum+1); //obtain the index of the second tick
            let sliceFinal = valStr.substring(firstTicNum+1, lastTicNum); //obtain the numeric value
            let literal = parseInt(sliceFinal); //convert to integer

            let DSobj: DSinterface = {
                Name: tokens[0] || '',
                DStype: 'DCFullword',
                multiplier: 0,
                offset: offsetCounter,
                bytelength: 4,
                value: literal,
                isDC: true
            };

            return DSobj;
        }else{ //Don't forget an else statement otherwise DSinterface will throw an error.

            //case for DCtypes that are not yet supported
            let DSobj: DSinterface = {
                Name: tokens[0] || '',
                DStype: 'Unsupported',
                multiplier: 0,
                offset: 0,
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