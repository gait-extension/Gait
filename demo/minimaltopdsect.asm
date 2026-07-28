DSB         DSECT 0D
DSB_WTOPARM DS    0H
DSB_WTOLEN  DS    H
DSB_WTOTEXT DS    CL12
DSB_LEN     EQU   *-DSB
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
         USING DSB,11           R13 will be used to map our DSB 
MAIN     DS    0H
* Write Hello world                                                 
         MVC   DSB_WTOTEXT,=C'Hello World!'                            
         LHI   1,12                                  
         STH   1,DSB_WTOLEN                                        
         WTO   TEXT=DSB_WTOPARM        
         DROP  11               Drop DSB 
*********************************************************************** 
         END   HFIBDEMO     