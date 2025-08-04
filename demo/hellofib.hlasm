         TITLE 'HELLO WORLD IN ASSEMBLER'                               
         DCBD  DEVD=DA                                                  
R0       EQU   0                                                        
R1       EQU   1                                                        
R2       EQU   2                                                        
R3       EQU   3                                                        
R4       EQU   4                                                        
R5       EQU   5                                                        
R6       EQU   6                                                        
R7       EQU   7                                                        
R8       EQU   8                                                        
R9       EQU   9                                                        
R10      EQU   10                                                       
R11      EQU   11                                                       
R12      EQU   12                                                       
R13      EQU   13                                                       
R14      EQU   14                                                       
R15      EQU   15                                                       
*********************************************************************** 
*                                                                     * 
*        HELODEMO                                                     * 
*                                                                     * 
*          PROGRAM ENTRY                                              * 
*                                                                     * 
*********************************************************************** 
HELODEMO CSECT                                                          
HELODEMO AMODE 31                                                       
HELODEMO RMODE ANY                                                      
*********************************************************************** 
*                                                                       
* A little info about z/OS calling convention:                          
*                                                                       
* There is no 'stack' on the mainframe like in other architectures      
* so everything is done through registers.                              
*                                                                       
* The OS branches to our program with our address in R15 and the        
* address we must return to in R14. R1 contains a parameter list.       
*                                                                       
* When we return, R15 will contain the return code.                     
*                                                                       
* R15 could essentially be thought of as our base register upon entry   
* (although it won't be for long). x86 has this same concept, but it    
* has a dedicated 'cs' or 'code segment' register, so you likely never  
* had to think about this. Since z/Arch doesn't have a dedicated base   
* register, we have to consider it when entering a program              
*                                                                       
*                                                                       
*********************************************************************** 
*                                Save caller registers              
         STM   R14,R12,12(R13)   R13 points to a 'pseudo stack'     
*                                This is standard convention on Z   
         LR    R12,R15           Establish R12 as our base register 
         USING HELODEMO,R12                                         
         LA    R0,DSA_LEN        Length of memory to acquire        
*                                Allocate memory                    
         STORAGE OBTAIN,LENGTH=(R0),LOC=24,COND=NO                  
*        address is returned in R1                                  
         XC    0(DSA_LEN,R1),0(R1) Clear memory                     
* Below essentially adds a 'stack frame' to our pseudo stack        
* Note: this is a doubly-linked list                                
         ST    R13,4(,R1)        Backward chain                     
         ST    R1,8(,R13)        Forward chain                      
         LR    R13,R1                               
*
*                         
         USING DSA,R13           R13 will be used to map our DSA 
MAIN     DS    0H
*

* Arithmetic With Labels
         LA    R4,2            //INITALIZE REG 4 WITH NUMERIC VALUE 2
*
         LA    R3,2              //LOAD NUMERIC VALUE 2 INTO REG 3
         ST    R3,TEST_RX1 //STORE NUMERIC VALUE 2 INTO LABEL TEST_RX1
         A     R4,TEST_RX1       //NUMERIC VALUE 2 IS ADDED INTO REG 4
*
         LA    R5,1              //LOAD REGISTER 5 WITH NUMERIC VAL 1
         ST    R5,TEST_RX2 //STORE NUMERIC VALUE 1 INTO LABEL TEST_RX2
         S     R4,TEST_RX2       //SUBTRACT VALUE 1 FROM REGISTER 4
*
         LA    R6,2        //LOAD REGISTER 6 WITH 2
         ST    R6,TEST_RX3 //STORE NUMERIC VALUE 2 INTO TEST_RX3
         M     R4,TEST_RX3 //MULTIPLY BY 2
*
         LA    R7,4        //LOAD REGISTER 7 WITH 4
         ST    R7,TEST_RX4 //STORE NUMERIC VALUE 4 INTO TEST_RX4
         D     R4,TEST_RX4 //DIVIDE BY NUMERIC VALUE 4 WITHIN LABEL
*                            (R4 = 2 (REMAINDER) AND R5 = 1 (QUOTIENT))
* CLEAR REGISTERS 3,4,5,6,7
*
         SR    R3,R3
         SR    R4,R4
         SR    R5,R5
         SR    R6,R6
         SR    R7,R7
*
* ALLOCATE VALUES WITHIN STORAGE
*
         L     R3,TEST_RX1
*
* (RR Instructions) Multiply Register 
         LHI   R0,10             // Load 10 into R0 (will be ignored)
         LHI   R1,10       // Load multiplicand (10) into R1 (Rx+1)
         LHI   R2,6              // Load multiplier (6) into R2  
         MR    R0,R2       // Multiply R1 by R2; result in R0/R1 pair
*                          
* Subtract Register 
         LHI   R2,10             //LOADS 10 INTO R2
         LHI   R3,6              //LOADS 6 INTO R3
         SR    R2,R3             //SUBTRACTS R3 FROM R2 (10 -6)
         LHI   R2,10             // Loads 10 into R2
         LHI   R3,6              // Loads 6 into R3
         LR    R1,R2             // Copy R2 to R1 first
         SR    R1,R3             // Now subtracts R3 from R1 (10 - 6)
*                                   R1 now contains 4 (00000004 in hex)
*
* DIVIDE REGISTER 
         LHI   R2,5               //Divisor = 5
         LHI   R1,10              //Dividend = 10 (low half)
         LHI   R0,0               //High half of dividend 
*                                   = 0 (since it's only 32-bit)
*
         XR    R3,R3              //Clear R3 
*                                 (optional: to hold result if needed)
*
         XR    R4,R4              //Clear R4 (optional: for remainder)
         DR    R0,R2              //Divide R0:R1 (64-bit) 
*                                   by R2 (32-bit)
*                                  Quotient is in R0
*                                  Remainder is in R1
*
* ADD REGISTER 
         LHI   R2,15             //Load 15 into R2
         LHI   R3,8              //Load 8 into R3
         AR    R2,R3             //Add R3 to R2 logically
         LHI   R2,15             // Load 15 into R2 (R2 = 0000000F)
         LHI   R3,8              // Load 8 into R3 (R3 = 00000008)
         LR    R4,R2             // Copy R2 to R4 first (R4 = 0000000F)
         AR    R4,R3             // Add R3 to R4 (R4=00000017/23 deci)
* 
*BASR TEST
         LA    R2,6              //Load 2 into R2 for test
         LHI   R2,0              //Clear R2
         BASR  R14,R2            //Save return address
         LHI   R1,2              //Dummy work
         BR    R14               //Return
*
* Branch on condition
         LHI   R1,5              //LOAD 5 INTO R1
         AHI   R1,10              //SUBROUTINE LOGIC
         BR    R14                //RETURN
*
*CLGR TEST (32-BIT)
         LHI   R1,5              //Load 5 into R1
         LHI   R2,5              //Load 5 into R2
         CR    R1,R2             //32-bit signed compare
*
*LPR TEST 
         LHI   R2,-25            // Load signed -25 into R2
         LHI   R4,-7             // Load signed -7 into R4
         LPR   R3,R2             // R3 = absolute value of R2 (25)
         LPR   R5,R4             // R5 = absolute value of R4 (7)
*
*SPM TEST
        LHI   0,6                //R0=00000006 
* Set CC=1 (for comparison)
        LHI   1,-1               //R1=FFFFFFFF 
        LTR   1,1                //Sets CC=1 (negative)
* Step 3: Apply SPM 
        SPM   0                  //Sets CC=2 (from R0 bits 0-1) 
*
*BALR TEST 
        USING *,R15              //Establish base register
* Setup
        LA    R2,CONTINUE        //Load full address of CONTINUE
        XR    R14,R14            //Clear R14      
* Test
        BALR  R14,R2             //Branch CONTINUE,savereturnaddrinR14
        
* Should NOT execute if BALR works
ABEND1  ABEND 1                  //Labeled for reference
CONTINUE DS    0H
* Verification
        LA    R1,ABEND1          //Get address of ABEND instruction
        CR    R14,R1             //Compare R14 (return addr)w ABEND1
        BNE   FAIL
        WTO   'BALR TEST PASSED'
        BR    R14            //Return to ABEND1 (demonstrates linkage)
FAIL    ABEND 2
*
* TM TEST UNDER MASK
         LHI   R2,X'B4'          //Load B4 (10110100) into R2
         TM    0(R2),X'F0'       //Test high nibble (11110000 mask)
         BC    8,ALLONES         //Branch if all tested bits are 1
         BC    4,MIXED           //Branch if mixed (some 0, some 1)
         BC    1,ALLZEROS        //Branch if all tested bits are 0
*
* Arithmetic With Labels
         LA    R4,2            //INITALIZE REG 4 WITH NUMERIC VALUE 2
*
         LA    R3,2              //LOAD NUMERIC VALUE 2 INTO REG 3
         ST    R3,TEST_RX1 //STORE NUMERIC VALUE 2 INTO LABEL TEST_RX1
         A     R4,TEST_RX1       //NUMERIC VALUE 2 IS ADDED INTO REG 4
*
         LA    R5,1              //LOAD REGISTER 5 WITH NUMERIC VAL 1
         ST    R5,TEST_RX2 //STORE NUMERIC VALUE 1 INTO LABEL TEST_RX2
         S     R4,TEST_RX2       //SUBTRACT VALUE 1 FROM REGISTER 4
*
         LA    R6,2        //LOAD REGISTER 6 WITH 2
         ST    R6,TEST_RX3 //STORE NUMERIC VALUE 2 INTO TEST_RX3
         M     R4,TEST_RX3 //MULTIPLY BY 2
*
         LA    R7,4        //LOAD REGISTER 7 WITH 4
         ST    R7,TEST_RX4 //STORE NUMERIC VALUE 4 INTO TEST_RX4
         D     R4,TEST_RX4 //DIVIDE BY NUMERIC VALUE 4 WITHIN LABEL
*                            (R4 = 2 (REMAINDER) AND R5 = 1 (QUOTIENT)) 
* CLEAR REGISTERS 3,4,5,6,7
*
         SR    R3,R3
         SR    R4,R4
         SR    R5,R5
         SR    R6,R6
         SR    R7,R7
*
* ALLOCATE VALUES WITHIN STORAGE
*
         L     R3,TEST_RX1
*
* Test RRE instruction Types (Single Digits)
*
         LA    R4,5        //LOAD REGISTER 4 WITH 5
         LA    R5,4        //LOAD REGISTER 5 WITH 4
         AGR   R4,R5       //REGISTER 4 SHOULD CONTAIN 9
         SGR   R4,R5       //REGISTER 4 SHOULD CONTAIN 5
         CGR   R4,R5       //statusBits(CC) SHOULD BE 2 R4 > R5
         LGR   R6,R4       //LOAD THE VALUE IN R4 INTO R6 (5)
*
* LOGICAL OPERATIONS (Single Digits)
*
         NGR   R4,R5       //statusBits(CC) => 1 R4 NOT ZERO

         OGR   R4,R5       //statusBits(CC) => 1 R4 NOT ZERO

         XGR   R4,R5       //statusBits(CC) => 0 R4 ZERO
*
*
* Test RRE instruction Types (More than a single digit test area)
*
         LA    R4,10       //LOAD REGISTER 4 WITH 10
         LA    R5,4        //LOAD REGISTER 5 WITH 4
         AGR   R4,R5       //REGISTER 4 SHOULD CONTAIN 14
         SGR   R4,R5       //REGISTER 4 SHOULD CONTAIN 4
         CGR   R4,R5       //statusBits(CC) SHOULD BE 2 R4 > R5
         LGR   R6,R4       //LOAD THE VALUE IN R4 INTO R6 (10)
*
* LOGICAL OPERATIONS (More than a single digit test area)
*
*         NGR   R4,R5       //statusBits(CC) => 1 R4 NOT ZERO

         OGR   R4,R5       //statusBits(CC) => 1 R4 NOT ZERO

         XGR   R4,R5       //statusBits(CC) => 0 R4 ZERO
*

* Test DC Declarations
         A     R8,TEST_DCB1
* Write Hello world                                                 
         MVC   DSA_WTOTEXT,=C'Hello World!'                            
         LHI   R1,80                                    
         STH   R1,DSA_WTOLEN                                        
         WTO   TEXT=DSA_WTOPARM                                     
*                                     
* (RX Instructions) Fullword Literal Arithmetic
*
         LA    R4,2     //INITIALIZE 2 INTO REGISTER 4 (R4 = 2)
         A     R4,=F'2' //ADD 2 TO VALUE IN REGISTER 4 (R4 = 4)
         S     R4,=F'1' //SUBTRACT 1 FROM VALUE IN REGISTER (R4 = 3)
         M     R4,=F'2' //MULTIPLY 2 BY VALUE IN REGISTER 4 (R4 = 6)
         D     R4,=F'4' //DIVIDE VALUE IN REGISTER 4 BY 4 
*                        (R4 = 2 (REMAINDER) AND R5 = 1 (QUOTIENT))
*
*
* CLEAR REGISTERS 4,6,7
         SR    R4,R4
         SR    R6,R6
         SR    R7,R7
*
*
* Do Fibonacci sequence                                             
         LA    R4,10           Compute 10 Fibonacci numbers         
         ST    R4,DSA_TARGET                                        
         LA    R4,1            First Fibonacci number               
         ST    R4,DSA_NEXTFIB                                       
         MVC   DSA_WTOTEXT,=C'Fibonacci number: '                   
FIB      DS    0H                                                   
         L     R4,DSA_FIBCTR                                        
         C     R4,DSA_TARGET  ? Computed desired count?             
         JZ    EXIT           Y Leave                               
         L     R7,DSA_NEXTFIB                                       
         BAS   R14,BIN2STR                                          
*                      
         LA R1,DSA_WTOTEXT     
         MVC   18(12,R1),DSA_NUMSTR              
         LA    R1,30                                           
         STH   R1,DSA_WTOLEN                                        
         WTO   TEXT=DSA_WTOPARM                                     
         L     R1,DSA_PREVFIB                                       
         A     R1,DSA_NEXTFIB                                       
         L     R2,DSA_NEXTFIB                                       
         ST    R2,DSA_PREVFIB                                       
         ST    R1,DSA_NEXTFIB                                       
         L     R1,DSA_FIBCTR                                        
         LA    R1,1(R1)                                             
         ST    R1,DSA_FIBCTR                                        
         J     FIB                                                  
*                                                                 
* R7 should contain number to convert on entry                    
* Output is put into DSA_NUMSTR                                   
*                                                                 
BIN2STR  DS    0H                                                 
         XC    DSA_CONVRT,DSA_CONVRT                              
         XC    DSA_NUMSTR,DSA_NUMSTR                              
         XR    R6,R6                                              
         LA    R8,10                                              
         LA    R9,DSA_CONVRT                                      
CONVRT   DS    0H                                                 
         DR    R6,R8           R6 = remainder, R7 = quotient      
         AHI   R6,C'0'                                            
         STC   R6,0(R9)                                           
         AHI   R9,1                                               
         XR    R6,R6                                              
         LTR   R7,R7         ? R7 > 0                             
         JNZ   CONVRT        Y Continue processing                
*                                                                 
* All converted, need to reverse number                           
* R9 contains pointer past reversed number                        
* R8 points into the output buffer NUMSTR                         
*                                                                 
* Start           |  End                                          
*-------------------------------------                            
*                 |                                               
*              R9 |          R9                                   
*              |  |          |                                    
*              v  |          v                                    
* CONVRT: 54321   |  CONVRT: 54321                                
* NUMSTR: xxxxxx  |  NUMSTR: 12345                                
*         ^       |               ^                               
*         |       |               |                               
*         R8      |               R8                              
*                                                                 
         LA    R6,DSA_CONVRT                                            
         LA    R8,DSA_NUMSTR                                            
FLIP     DS    0H                                                       
         SLFI  R9,1                                                     
         LLC   R10,0(R9)                                                
         STC   R10,0(R8)                                                
         LA    R8,1(R8)                                                 
         LR    R7,R9                                                    
         CR    R6,R9                                                    
         JNZ   FLIP                                                     
         BR    R14          
*                                                                 
EXIT     DS    0H                                                 
         LR    R2,R13          Save area to Freemain              
         LA    R3,DSA_LEN      length to free                     
         L     R13,4(,R13)     Get orginal R13                    
*                                                                 
         STORAGE RELEASE,LENGTH=(R3),ADDR=(R2)                    
         LM    R14,R12,12(R13) Restore caller registers           
         XR    R15,R15         Always give a Zero                 
         BR    R14                                                
                                                                                          
* ------------------------------------------------------------------- * 
*        DYNAMIC WORKING STORAGE                                      * 
* ------------------------------------------------------------------- * 
DSA         DSECT 0D                                                    
            DS    18F            18 fullwords for save area             
*                                                                       
DSA_WTOPARM DS    0H                                                    
DSA_WTOLEN  DS    H                                                     
DSA_WTOTEXT DS    CL80                                                  
DSA_NUMSTR  DS    CL12                                                  
DSA_CONVRT  DS    CL12                                                  
DSA_FIBCTR  DS    F              Fibonacci counter                      
DSA_TARGET  DS    F              How many fib numbers we want           
DSA_PREVFIB DS    F                                                     
DSA_NEXTFIB DS    F
TEST_RX1    DS    F
TEST_RX2    DS    F
TEST_RX3    DS    F
TEST_RX4    DS    F
TEST_DCB1   DC    F'4'
TEST_DCB2   DC    F'8'                                                     
DSA_LEN     EQU   *-DSA                                                 
*                                                                       
         END   HELODEMO                                                 