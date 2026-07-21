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
*        HFIBDEMO                                                     * 
*                                                                     * 
*          PROGRAM ENTRY                                              * 
*                                                                     * 
*********************************************************************** 
HFIBDEMO CSECT                                                          
HFIBDEMO AMODE 31                                                       
HFIBDEMO RMODE ANY                                                      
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
         USING HFIBDEMO,R12                                         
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
         USING DSA,R13           Have the USING to store DSB@
* Get storage for DSB                       
         LA    R0,DSB_LEN
         STORAGE OBTAIN,LENGTH=(R0),LOC=24,COND=NO
*        Address is returned in R1
         XC    0(DSB_LEN,R1),0(R1) Clear memory
         LR    R11,R1
*
*                         
         USING DSB,R11           R13 will be used to map our DSB 
MAIN     DS    0H
* Write Hello world                                                 
         MVC   DSB_WTOTEXT,=C'Hello World!'                            
         LHI   R1,12                                    
         STH   R1,DSB_WTOLEN                                        
         WTO   TEXT=DSB_WTOPARM        
         DROP  R11               Drop DSB 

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
         LA    R1,DSA_WTOTEXT     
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
* End of Fib code
*
* Demonstration of OC4 error below using exit, since
* no original R13 exists in savearea   
*                                            
EXIT     DS    0H                                                 
         LR    R2,R13          Save area to Freemain              
         LA    R3,DSA_LEN      length to free                     
         L     R13,4(,R13)     Get orginal R13                    
*             
*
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
DSA_DSB@    DS    F             Addr for DSB DSECT
DSA_LEN     EQU   *-DSA                                                 
*                      
DSB         DSECT 0D
            DS    18F
DSB_WTOPARM DS    0H
DSB_WTOLEN  DS    H
DSB_WTOTEXT DS    CL80
DSB_LEN     EQU   *-DSB
         END   HFIBDEMO                                                 