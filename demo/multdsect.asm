         TITLE 'DSECT TEST'                               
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
         MVC   DSA_WTOTEXT,=C"Test Text"
         USING DSA,R9
         USING DSB,R10
         MVC   DSA_WTOTEXT2,=C"Test more text"
*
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
*
DSB         DSECT 0D                                                    
            DS    18F            18 fullwords for save area             
*                                                                       
DSA_WTOPARM DS    0H                                                    
DSA_WTOLEN  DS    H                                                     
DSA_WTOTEXT2 DS    CL80                                                  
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
TEST_DCB3   DC    F'4'
TEST_DCB4   DC    F'8'                                                     
DSA_LEN     EQU   *-DSB                                                 
*                                                                       
         END   HELODEMO                                                 