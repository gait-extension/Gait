         TITLE 'EBCDIC CHARACTER STORAGE DEMO'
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
*        EBCDEMO                                                      *
*                                                                     *
*        Demonstrates that character data now lives in virtual        *
*        memory as EBCDIC (IBM CP037), not ASCII, and only gets       *
*        converted back to ASCII for display - WTO output, and the    *
*        Memory/Fields/Registers panels' CHR view.                    *
*                                                                     *
*        After running, open the Memory panel, switch to HEX, and     *
*        inspect FLDUPPER/FLDLOWER: 'C' should read X'C3' and 'c'     *
*        should read X'83' - real EBCDIC codes, not their ASCII       *
*        equivalents (X'43'/X'63'). Flip to CHR mode and they should  *
*        decode straight back to the letters you typed.               *
*                                                                     *
*        PROGRAM ENTRY                                                *
*                                                                     *
***********************************************************************
EBCDEMO  CSECT
EBCDEMO  AMODE 31
EBCDEMO  RMODE ANY
*                                Save caller registers
         USING DSA,R13
         STM   R14,R12,12(R13)   R13 points to a 'pseudo stack'
         LR    R12,R15           Establish R12 as our base register
         LA    R0,DSA_LEN        Length of memory to acquire
         STORAGE OBTAIN,LENGTH=(R0),LOC=24,COND=NO
         XC    0(DSA_LEN,R1),0(R1) Clear memory
         ST    R13,4(,R1)        Backward chain
         ST    R1,8(,R13)        Forward chain
         LR    R13,R1
MAIN     DS    0H
*
* Test 1: write several different character strings into memory as
* EBCDIC (via MVC =C'...') and print them right back out with WTO.
* If storage/decoding are both wired correctly, every line below
* should read exactly as typed, despite being stored as EBCDIC.
*
         MVC   DSA_WTOTEXT,=C'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
         LHI   R1,26
         STH   R1,DSA_WTOLEN
         WTO   TEXT=DSA_WTOPARM
*
         MVC   DSA_WTOTEXT,=C'abcdefghijklmnopqrstuvwxyz'
         LHI   R1,26
         STH   R1,DSA_WTOLEN
         WTO   TEXT=DSA_WTOPARM
*
         MVC   DSA_WTOTEXT,=C'0123456789'
         LHI   R1,10
         STH   R1,DSA_WTOLEN
         WTO   TEXT=DSA_WTOPARM
*
         MVC   DSA_WTOTEXT,=C'Hello, EBCDIC World!'
         LHI   R1,20
         STH   R1,DSA_WTOLEN
         WTO   TEXT=DSA_WTOPARM
*
* Test 2: CLC is a plain memory-to-memory byte compare - it doesn't
* need to know or care that both sides are EBCDIC rather than ASCII,
* since they're stored the same way either way.
*
         MVC   FLDUPPER,=C'CAT'
         MVC   FLDLOWER,=C'CAT'
         CLC   FLDUPPER,FLDLOWER
         JNZ   NOTSAME1
         MVC   DSA_WTOTEXT,=C'(CAT vs CAT): EQUAL'
         LHI   R1,30
         STH   R1,DSA_WTOLEN
         WTO   TEXT=DSA_WTOPARM
         J     TEST3
NOTSAME1 DS    0H
         MVC   DSA_WTOTEXT,=C'CLC (CAT vs CAT): NOT EQUAL (BUG!)'
         LHI   R1,80
         STH   R1,DSA_WTOLEN
         WTO   TEXT=DSA_WTOPARM
*
TEST3    DS    0H
         MVC   FLDUPPER,=C'CAT'
         MVC   FLDLOWER,=C'cat'
         CLC   FLDUPPER,FLDLOWER
         JZ    SAME2
         MVC   DSA_WTOTEXT,=C'CLC (CAT vs cat): NOT EQUAL, as expected'
         LHI   R1,80
         STH   R1,DSA_WTOLEN
         WTO   TEXT=DSA_WTOPARM
         J     TEST4
SAME2    DS    0H
         MVC   DSA_WTOTEXT,=C'(CAT vs cat): EQUAL (BUG!)'
         LHI   R1,37
         STH   R1,DSA_WTOLEN
         WTO   TEXT=DSA_WTOPARM
*
* Note: under real EBCDIC (CP037), 'C' is X'C3' and 'c' is X'83' -
* the OPPOSITE ordering from ASCII, where lowercase letters have a
* HIGHER byte value than uppercase. FLDUPPER/FLDLOWER still hold
* 'CAT'/'cat' at this point - check them in the Memory panel (HEX
* mode) to see this directly before the XC test below clears them.
*
TEST4    DS    0H
*
* Test 3: XC clears a character field the same as it clears any other
* bytes - EBCDIC or not, X'00' is X'00' either way.
*
         XC    FLDLOWER,FLDLOWER
         MVC   DSA_WTOTEXT,=C'FLDLOWER cleared via XC'
         LHI   R1,44
         STH   R1,DSA_WTOLEN
         WTO   TEXT=DSA_WTOPARM
*
EXIT     DS    0H
*
*
*
         LR    R2,R13          Save area to Freemain
         LA    R3,DSA_LEN      length to free
         L     R13,4(,R13)     Get orginal R13
         STORAGE RELEASE,LENGTH=(R3),ADDR=(R2)
         LM    R14,R12,12(R13) Restore caller registers
         XR    R15,R15         Always give a Zero
         BR    R14
*
* ------------------------------------------------------------------- *
*        DYNAMIC WORKING STORAGE                                      *
* ------------------------------------------------------------------- *
DSA         DSECT 0D
            DS    18F            18 fullwords for save area
*
DSA_WTOPARM DS    0H
DSA_WTOLEN  DS    H
DSA_WTOTEXT DS    CL80
FLDUPPER    DS    CL3            Holds 'CAT'/'CAT' or 'CAT'/'cat'
FLDLOWER    DS    CL3            depending which CLC test just ran
DSA_LEN     EQU   *-DSA
*
         END   EBCDEMO
