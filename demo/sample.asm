HELLO    CSECT
* Standard linkage setup
         STM   14,12,12(13)     Save caller's registers
         BALR  12,0             Establish base register
         USING *,12             Addressability
* Set up dynamic save area chain
         LA    15,SAVE          Get address of our save area
         ST    13,4(15)         Save caller's save area pointer in ours
         ST    15,8(13)         Save our pointer in caller's save area
         LR    13,15            Set R13 to our save area
* Write message to console log
         WTO   'HELLO, WORLD!'  Issue Write to Operator macro
* Restore registers and return
         L     13,4(13)         Restore caller's save area pointer
         LM    14,12,12(13)     Restore registers
         SR    15,15            Return code = 0
         BR    14               Return to caller
* Data areas
SAVE     DS    18F              Save area (72 bytes)
         LTORG                  Literal pool
         END   HELLO