***********************************************************************
*                                                                     *
*        SHIFTDEMO                                                    *
*                                                                     *
*        Demonstrates the basic 32-bit shift instructions: SLL, SRL,  *
*        SLA, SRA. Step through and check the Registers panel in HEX  *
*        mode after each shift - the comment beside it gives the      *
*        expected 8-digit hex value.                                  *
*                                                                     *
*        Register operands are written as plain numbers - no R0-R15   *
*        EQU list needed, since the interpreter resolves a register   *
*        straight from the instruction's own operand position.        *
*                                                                     *
***********************************************************************
SHIFTDEMO CSECT
SHIFTDEMO AMODE 31
SHIFTDEMO RMODE ANY
*
         USING WTODSECT,10
*
* Test 1: SLL (Shift Left Logical) - zeros shift in from the right,
* bits shifted out the left are simply lost. No sign handling, no
* overflow, and no condition code is set.
*
         XR    2,2                Clear R2
         A     2,=X'0000000F'     R2 = X'0000000F' (15)
         SLL   2,4                R2 = X'000000F0' (240) - 15 shifted 1 byte
*
* Test 2: SRL (Shift Right Logical) - zeros shift in from the left;
* the sign bit is NOT preserved, this is a pure logical shift.
*
         XR    3,3                Clear R3
         A     3,=X'F0000000'     R3 = X'F0000000'
*        - logical shift, no sign extension
         SRL   3,4                R3 = X'0F000000' 
*
* Test 3: SLA (Shift Left Algebraic), no overflow - the sign bit
* (here, 0/positive) is preserved throughout the shift.
*
         XR    4,4                Clear R4
         A     4,=X'00000001'     R4 = X'00000001' (1)
*        - no overflow, stays positive
         SLA   4,3                R4 = X'00000008' (8) 
*
* Test 4: SLA (Shift Left Algebraic), WITH overflow - shifting a
* significant bit into the sign position (flipping it from positive
* to negative) sets the fixed-point overflow condition (CC=3).
*
         XR    5,5                Clear R5
         A     5,=X'40000000'     R5 = X'40000000' (2**30)
*        - overflow! sign flips + to -
         SLA   5,1                R5 = X'80000000' 
*
* Test 5: SRA (Shift Right Algebraic) on a negative value - the sign
* bit is replicated (sign-extended) into the vacated high-order bits.
*
         XR    6,6                Clear R6
         A     6,=F'-8'           R6 = X'FFFFFFF8' (-8)
*         sign-extended, still negative
         SRA   6,1                R6 = X'FFFFFFFC' (-4) 
*
* Test 6: SRA (Shift Right Algebraic) on a positive value.
*
         XR    7,7                Clear R7
         A     7,=X'00000010'     R7 = X'00000010' (16)
         SRA   7,2                R7 = X'00000004' (4)
*
         MVC   WTOTEXT,=C'Shift tests complete - check R2-R7 in HEX mode'
         LHI   1,46
         STH   1,WTOLEN
         WTO   TEXT=WTOPARM
*
         DROP  10
         BR    14
*
***********************************************************************
*        DYNAMIC WORKING STORAGE                                      *
***********************************************************************
WTODSECT DSECT 0D
WTOPARM  DS    0H
WTOLEN   DS    H
WTOTEXT  DS    CL80
*
         END   SHIFTDEMO
