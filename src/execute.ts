import IMachineState, { RegisterName } from "./IMachineState";
import * as vscode from 'vscode';

export function execute(machine:IMachineState): boolean {


  let op = machine.parsedCode[machine.psw].operands;
  
  if (machine.psw === machine.parsedCode.length) {
    return false;
  }
  
 
  if(machine.parsedCode[machine.psw].codeLine.operation === "MVC"){
  
    let length = op[0].length ?? 1;

    for (let i=0; i<length; i++) {
        let char;
        
        if (op[1].operandType === 'special') {

            char = (op[1].specialStr || '                                                         ').codePointAt(i);
        } else {
          let addr = machine.registers[op[1].baseReg] + (op[1].displacement || 0) + i;
          char = machine.memory.readByte(addr);
        }
        // console.log
        let addr = machine.registers[op[0].baseReg] + (op[0].displacement || 0) + i;
        machine.memory.writeByte(addr, char || 0);
    }

      machine.psw++;
  }else if(machine.parsedCode[machine.psw].codeLine.operation === "XC"){
    
    let length = op[0].length ?? 1;

    for (let i=0; i<length; i++) {
        let char;
        if (op[1].operandType === 'special') {
            char = (op[1].specialStr || '                                                         ').codePointAt(i);
        } else {
            let addr = machine.registers[op[1].baseReg] + (op[1].displacement || 0) + i;
            char = machine.memory.readByte(addr);
        }

        let addr = machine.registers[op[0].baseReg] + (op[0].displacement || 0) + i;
        let cur = machine.memory.readByte(addr);
        cur = cur ^ (char || 0);
        machine.memory.writeByte(addr, cur);
    }

      machine.psw++;
  }

  else if(machine.parsedCode[machine.psw].codeLine.operation === "ST"){
    
    //get register
    let fromregister = machine.registers[op[0].baseReg];

    //load fullword register into address in operand 1
    let toregister = machine.registers[op[1].baseReg];
    let tempdisplace = op[1].displacement || 0;
    let offsetvalue = toregister + tempdisplace;

    

    //write the fullword
    machine.memory.writeFullword(offsetvalue, fromregister);

    

    machine.psw++;
  }

  //Load Register
  else if(machine.parsedCode[machine.psw].codeLine.operation === "LR"){
    
    //set register in operand 0 to register in operand 1
    machine.registers[op[0].baseReg] = machine.registers[op[1].baseReg];
  
    machine.psw++;
  }

  else if(machine.parsedCode[machine.psw].codeLine.operation === "STH"){
    
    
    //get register
    let fromregister = machine.registers[op[0].baseReg];

    //load fullword register into address in operand 1
    let toregister = machine.registers[op[1].baseReg];
    let tempdisplace = op[1].displacement || 0;
    let offsetvalue = toregister + tempdisplace;

    //write the fullword
    machine.memory.writeHalfword(offsetvalue, fromregister);

    machine.psw++;
  }

  else if(machine.parsedCode[machine.psw].codeLine.operation === "STC"){
    
    
    //get register
    let fromregister = machine.registers[op[0].baseReg];

    //load fullword register into address in operand 1
    let toregister = machine.registers[op[1].baseReg];
    let tempdisplace = op[1].displacement || 0;
    let offsetvalue = toregister + tempdisplace;


    //write the fullword
    machine.memory.writeByte(offsetvalue, fromregister);
    
    machine.psw++;
  }

  else if(machine.parsedCode[machine.psw].codeLine.operation === "C"){      
    
    //get register
    let registerval = machine.registers[op[0].baseReg];

    //load fullword register into address in operand 1
    let toregister = machine.registers[op[1].baseReg];
    let tempdisplace = op[1].displacement || 0;
    let offsetvalue = toregister + tempdisplace;

    let tempcompval = machine.memory.readFullword(offsetvalue);
    machine.statusBits = registerval - tempcompval;

    machine.psw++;
  }

  else if(machine.parsedCode[machine.psw].codeLine.operation === "CR"){  
    //get register
    let registerval1 = machine.registers[op[0].baseReg];
    let registerval2 = machine.registers[op[1].baseReg];
    

    machine.statusBits = registerval1 - registerval2;
    machine.psw++;
  }

  else if(machine.parsedCode[machine.psw].codeLine.operation === "JZ"){
    if(machine.statusBits === 0)
      jump(machine);
    else
        machine.psw++;
  }

  else if(machine.parsedCode[machine.psw].codeLine.operation === "JNZ"){
    if(machine.statusBits !== 0)
      jump(machine);
    else
        machine.psw++;
  }
  
  else if(machine.parsedCode[machine.psw].codeLine.operation === "J"){
    jump(machine);
  }
  
  else if(machine.parsedCode[machine.psw].codeLine.operation === "BR"){
    machine.psw = machine.registers[op[0].baseReg]; 
  }


  else if(machine.parsedCode[machine.psw].codeLine.operation === "BAS"){
    machine.registers[op[0].baseReg] = machine.psw + 1;
    op[0].specialStr = op[1].specialStr;

    jump(machine);
  }
    
  else if(machine.parsedCode[machine.psw].codeLine.operation === "XR"){
    let temp = machine.registers[op[1].baseReg] ^ machine.registers[op[0].baseReg];

    machine.registers[op[0].baseReg] = temp;
    
    machine.psw++;
  }
  
  else if(machine.parsedCode[machine.psw].codeLine.operation === "A"){
   
    let stringVal;

      console.log(op[1].operandType, "here");

        if(op[1].operandType === "special"){
            //Operand type is type special.
            //This contains a numeric value parsed
            //from fullword literal string ()
            stringVal  = (
                    op[1].specialStr ||
                    "                                                         "
                );


        }else{
            
            //If its a label within the dsect, you must get the dxbaddress.
            //load fullword register into address in operand 1

            //load fullword register into address in operand 1
            let toregister = machine.registers[op[1].baseReg];
            let tempdisplace = op[1].displacement || 0;
            let offsetvalue = toregister + tempdisplace;

            stringVal = machine.memory.readFullword(offsetvalue);



        }

        let literalVal = Number(stringVal);

        machine.registers[op[0].baseReg] = machine.registers[op[0].baseReg] + literalVal;

         let testval = machine.registers[op[0].baseReg];

        //Sets the condition code.
        if(testval === 0){
            machine.statusBits = 0;
        }else if(testval < 0){
            machine.statusBits = 1;
        }else if(testval > 0){
            machine.statusBits = 2;
        }
        else{
            //Instruction overloaded, other cases
            //not met.
            machine.statusBits = 3;
        }

    machine.psw++;
  }else if(machine.parsedCode[machine.psw].codeLine.operation === "S"){

    let stringVal;

        if(op[1].operandType === "special"){
            //Operand type is type special.
            //This contains a numeric value parsed
            //from fullword literal string ()
            stringVal  = (
                    op[1].specialStr ||
                    "                                                         "
                );


        }else{
            
            //If its a label within the dsect, you must get the dxbaddress.
            //load fullword register into address in operand 1

            //load fullword register into address in operand 1
            let toregister = machine.registers[op[1].baseReg];
            let tempdisplace = op[1].displacement || 0;
            let offsetvalue = toregister + tempdisplace;

            stringVal = machine.memory.readFullword(offsetvalue);


        }

        let literalVal = Number(stringVal);

        machine.registers[op[0].baseReg] = machine.registers[op[0].baseReg] - literalVal;

        let testval = machine.registers[op[0].baseReg];

        //Sets the condition code.
        if(testval === 0){
            machine.statusBits = 0;
        }else if(testval < 0){
            machine.statusBits = 1;
        }else if(testval > 0){
            machine.statusBits = 2;
        }
        else{
            //Instruction overloaded, other cases
            //not met.
            machine.statusBits = 3;
        }

    machine.psw++;

  } else if(machine.parsedCode[machine.psw].codeLine.operation === "M"){

    let stringVal;

        if(op[1].operandType === "special"){
            //Operand type is type special.
            //This contains a numeric value parsed
            //from fullword literal string ()
            stringVal  = (
                    op[1].specialStr ||
                    "                                                         "
                );


        }else{
            
            //If its a label within the dsect, you must get the dxbaddress.
            //load fullword register into address in operand 1

           //If its a label within the dsect, you must get the dxbaddress.
            //load fullword register into address in operand 1

            //load fullword register into address in operand 1
            let toregister = machine.registers[op[1].baseReg];
            let tempdisplace = op[1].displacement || 0;
            let offsetvalue = toregister + tempdisplace;

            stringVal = machine.memory.readFullword(offsetvalue);

        }

        let literalVal = Number(stringVal);

        machine.registers[op[0].baseReg] = machine.registers[op[0].baseReg] * literalVal;


        let testval = machine.registers[op[0].baseReg];

        //Sets the condition code.
        if(testval === 0){
            machine.statusBits = 0;
        }else if(testval < 0){
            machine.statusBits = 1;
        }else if(testval > 0){
            machine.statusBits = 2;
        }
        else{
            //Instruction overloaded, other cases
            //not met.
            machine.statusBits = 3;
        }

    machine.psw++;

  }  else if(machine.parsedCode[machine.psw].codeLine.operation === "D"){


    let obtainLitVal, literalVal;

    let dividend, divisor, quotient, remainder;

    let evenReg = op[0].baseReg;
    let oddReg: RegisterName = `R${Number(op[0].baseReg.substring(1))+1}` as RegisterName;

        if(op[1].operandType === "special"){
            //Operand type is type special.
            //This contains a numeric value parsed
            //from fullword literal string ()
            obtainLitVal  = (
                    op[1].specialStr ||
                    "                                                         "
                );
            
            literalVal = Number(obtainLitVal);

            dividend = (machine.registers[evenReg] << 32) + machine.registers[oddReg];
            divisor = literalVal;
            quotient = Math.floor(dividend / divisor);
            remainder = dividend % divisor;

        }else{
            
            //If its a label within the dsect, you must get the dxbaddress.
            //load fullword register into address in operand 1

            //If its a label within the dsect, you must get the dxbaddress.
            //load fullword register into address in operand 1

            //load fullword register into address in operand 1
            let toregister = machine.registers[op[1].baseReg];
            let tempdisplace = op[1].displacement || 0;
            let offsetvalue = toregister + tempdisplace;

            obtainLitVal = machine.memory.readFullword(offsetvalue);

            dividend = (machine.registers[evenReg] << 32) + machine.registers[oddReg];
            divisor = obtainLitVal;
            quotient = Math.floor(dividend / divisor);
            remainder = dividend % divisor - 1;

           
        }
    
        machine.registers[evenReg] = remainder;
        machine.registers[oddReg] = quotient;

        //Does not set the condition code.

    machine.psw++;

  } 
  
  else if(machine.parsedCode[machine.psw].codeLine.operation === "AHI"){
    let temp = 0;

    temp = machine.registers[op[0].baseReg];

    let temp2 = op[1].immediate || 0;

    machine.registers[op[0].baseReg] = temp + temp2;
    
    machine.psw++;
  }

  else if(machine.parsedCode[machine.psw].codeLine.operation === "DR"){
    let evenReg = op[0].baseReg;
    let oddReg: RegisterName = `R${Number(op[0].baseReg.substring(1))+1}` as RegisterName;

    let dividend = (machine.registers[evenReg] << 32) + machine.registers[oddReg];
    let divisor = machine.registers[op[1].baseReg];
    let quotient = Math.floor(dividend / divisor);
    let remainder = dividend % divisor;
    
    machine.registers[evenReg] = remainder;
    machine.registers[oddReg] = quotient;
    machine.psw++;
  }
  
  else if(machine.parsedCode[machine.psw].codeLine.operation === "LLC"){
  
    //get register
    

    //load fullword register into address in operand 1
    let toregister = machine.registers[op[1].baseReg];
    let tempdisplace = op[1].displacement || 0;
    let offsetvalue = toregister + tempdisplace;


    //write the fullword
    machine.registers[op[0].baseReg] = machine.memory.readByte(offsetvalue);

    machine.psw++;
  }

  else if(machine.parsedCode[machine.psw].codeLine.operation === "SLFI"){

    //get value from register
    let tempreg = machine.registers[op[0].baseReg];

    //subtract immediate value and save into temp var
    tempreg = tempreg - (op[1].immediate || 1);

    //set register to new value
    machine.registers[op[0].baseReg] = tempreg;
    machine.psw++;
  }

  else if(machine.parsedCode[machine.psw].codeLine.operation === "LTR"){

    //load register from op 1 into register from op 2
    machine.registers[op[0].baseReg] = machine.registers[op[1].baseReg];
    //get value to test
    let testval = machine.registers[op[0].baseReg];
    
    //set status bit depending on testval
    if (testval > 0){
      machine.statusBits = 2;
    }else if (testval === 0) {
      machine.statusBits = 0;
    }else{
      machine.statusBits = 1;
    }
    machine.psw++;
  }

  else if(machine.parsedCode[machine.psw].codeLine.operation === "WTO"){

    //load fullword register into address in operand 1
    let toregister = machine.registers[op[0].baseReg];
    let tempdisplace = op[0].displacement || 0;
    let offsetvalue = toregister + tempdisplace;

    //read length from first 2 bytes of displacemet
    let length = machine.memory.readHalfword(offsetvalue);
    let textoffset = offsetvalue + 2;
    let i = 0;
    let savestring = "";

    while (i < length) {
      let readbyte = machine.memory.readByte(textoffset + i);

      
      if (readbyte === 0){
        break;
      }
      
      savestring = savestring.concat(String.fromCharCode(readbyte));
      
      i++;
    }
    
   
    machine.wto += savestring + '\n';
    machine.psw++;
  }

  else if(machine.parsedCode[machine.psw].codeLine.operation === "LHI"){
    
    //get register
    let tempregister = op[0].baseReg;

    //get immediate val
    let tempimmediate = op[1].immediate || 0;

    //write the halfword
    machine.registers[tempregister] = tempimmediate;

    machine.psw++;
  }

  else if(machine.parsedCode[machine.psw].codeLine.operation === "LA"){
    
    //get register
    let dest = op[0].baseReg;
    let src = machine.registers[op[1].baseReg];
    src += op[1].immediate || 0;
    src += op[1].displacement || 0;

    machine.registers[dest] = src;

    //is the second field of LA supposed to be parsed as an immediate?

    machine.psw++;
  }

  else if(machine.parsedCode[machine.psw].codeLine.operation === "L"){
    
    //L   R8,TEST_DC1

    let regval = op[0].baseReg;

    //load fullword register into address in operand 1
    let srcAddr = machine.registers[op[1].baseReg];
    let srcDisp = op[1].displacement || 0;
    let offsetvalue = srcAddr + srcDisp;

    let numtoload = machine.memory.readFullword(offsetvalue);

    //console.log(numtoload, "here");
    
    machine.registers[regval] = numtoload;



    machine.psw++;
  } else if (machine.parsedCode[machine.psw].codeLine.operation === "DS") {
    machine.psw++;
    return execute(machine);
  } else if(machine.parsedCode[machine.psw].codeLine.operation === "AGR"){

      machine.registers[op[0].baseReg] = machine.registers[op[0].baseReg] + machine.registers[op[1].baseReg];

      let testval = machine.registers[op[0].baseReg];

      if(testval === 0){
        machine.statusBits = 0;
      }else if(testval < 0){
        machine.statusBits = 1;
      }else if(testval > 0){
        machine.statusBits = 2;
      }else{
        machine.statusBits = 3;
      }

      machine.psw++;

  } else if(machine.parsedCode[machine.psw].codeLine.operation === "SGR"){
    
     machine.registers[op[0].baseReg] = machine.registers[op[0].baseReg] - machine.registers[op[1].baseReg];

     let testval = machine.registers[op[0].baseReg];

      if(testval === 0){
        machine.statusBits = 0;
      }else if(testval < 0){
        machine.statusBits = 1;
      }else if(testval > 0){
        machine.statusBits = 2;
      }else{
        machine.statusBits = 3;
      }

     machine.psw++;

  } else if(machine.parsedCode[machine.psw].codeLine.operation === "CGR"){

            //get register
    let registerval1 = machine.registers[op[0].baseReg];
    let registerval2 = machine.registers[op[1].baseReg];
    

    if(registerval1 === registerval2){
      machine.statusBits = 0;
    }else if(registerval1 < registerval2){
      machine.statusBits = 1;
    }else if(registerval1 > registerval2){
      machine.statusBits = 2;
    }else{//The condition code cannot be set to 3

      //No change to condition code
      //need to maintain current state of
      //condition code for next instruction
      machine.statusBits = machine.statusBits; 
    }

    console.log(machine.statusBits, "CGR");

    machine.psw++;
  } else if(machine.parsedCode[machine.psw].codeLine.operation === "NGR"){

    /* 
      This performs the logical operation AND. The operations between pairs
      of bits produce a result depending only on the values of the two
      bits participating in the operation. Within the logic of this instruction
      specifically, if both registers contain a value that is not null,
      then the condition code is 1, if either one is null, then the 
      condition code is 0.

      AND 0 1
        0 0 0
        1 0 1
    
    */
      let registerval1 = machine.registers[op[0].baseReg];
      let registerval2 = machine.registers[op[1].baseReg];
      

      //If values exists between both registers
      if(registerval1 !== null && registerval2 !== null){      
        machine.statusBits = 1;
       }else{
        machine.statusBits = 0;
       }

       console.log(machine.statusBits, "NGR");

    machine.psw++;
  } else if(machine.parsedCode[machine.psw].codeLine.operation === "OGR"){

    /*
      This performs the logical operation OR. The operations between pairs
      of bits produce a result depending only on the values of the two
      bits participating in the operation.

      OR 0 1
       0 0 1
       1 1 1

    */

    let registerval1 = machine.registers[op[0].baseReg];
    let registerval2 = machine.registers[op[1].baseReg];

    //If a value in registerval1 exists, then condition code
    //equals one.
    if(registerval1 !== null && registerval2 === null){
      machine.statusBits = 1;

     //If a value in registerval2 exists, then condition code
     //equals one.
    }else if(registerval1 === null && registerval2 !== null){
      machine.statusBits = 1;

      //If both values in registerval1 and registerval2 exists,
      //then the condition code equals one.
    }else if(registerval1 !== null && registerval2 !== null){ 
      machine.statusBits = 1;

      //If values exist in neither registerval1 and registerval2,
      //then the condition code equals zero.
    }else{
      machine.statusBits = 0;
    }

    console.log(machine.statusBits, "OGR");

    machine.psw++;

  } else if(machine.parsedCode[machine.psw].codeLine.operation === "XGR"){

    /*
    This performs the logical operation OR. The operations between pairs
    of bits produce a result depending only on the values of the two
    bits participating in the operation.

    XOR 0 1
      0 0 1
      1 1 0

    */

    let registerval1 = machine.registers[op[0].baseReg];
    let registerval2 = machine.registers[op[1].baseReg];

    if(registerval1 !== null && registerval2 === null){
      machine.statusBits = 1;
    }else if(registerval1 === null && registerval2 !== null){
      machine.statusBits = 1;
    }else{ //If both registers are null or both register values exist
           //then machine status bits equals zero.
      machine.statusBits = 0;
    }

    console.log(machine.statusBits, "XGR");

    machine.psw++;

  }else if(machine.parsedCode[machine.psw].codeLine.operation === "LGR"){
    //set register in operand 0 to register in operand 1

    machine.registers[op[0].baseReg] = machine.registers[op[1].baseReg];
  
    machine.psw++;

  }


  /* 
  else if(machine.parsedCode[machine.psw].codeLine.operation === "SLGR"){

    machine.registers[op[0].baseReg] = machine.registers[op[0].baseReg] - machine.registers[op[1].baseReg];

    let testval = machine.registers[op[0].baseReg];

    if(testval > )
    
  }
 */
  //Desired Instruction psudocode below********
  
  /* else if (machine.parsedCode[machine.psw].codeLine.operation === "BRC"){

      



  }
  
*/

  return true;
}


function jump(machine:IMachineState): void{
  let i = 0;
  console.log("Code Label looking for0: ", machine.parsedCode[machine.psw].operands[0].specialStr);
  while(i < machine.parsedCode.length){
    // if(machine.parsedCode[i].label === machine.parsedCode[machine.psw].label){
    console.log("Code Label tested: ", machine.parsedCode[i].codeLine.label);
    if(machine.parsedCode[i].codeLine.label === machine.parsedCode[machine.psw].operands[0].specialStr){
      machine.psw = i;
      break;
    }else
      i++;
  }

  machine.psw++;

}