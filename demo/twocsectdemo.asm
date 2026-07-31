***********************************************************************
*                                                                     *
*        TWOCSECTDEMO                                                *
*                                                                     *
*        Demonstrates multiple CSECTs in one module - use the        *
*        "CSECT:" dropdown in the Code panel's header to switch      *
*        between FIRSTCSECT and SECONDCSECT.                         *
*                                                                     *
*        Both USINGs deliberately share register 10 - switching the  *
*        dropdown re-establishes that CSECT's own addressing on the  *
*        shared register file, without resetting registers/memory,  *
*        so R10 correctly re-points at whichever DSECT belongs to    *
*        the CSECT you just switched to.                             *
*                                                                     *
***********************************************************************
FIRSTCSECT CSECT
FIRSTCSECT AMODE 31
FIRSTCSECT RMODE ANY
*
        USING DSECT1,10
*
* Adds two numbers and reports the result via WTO.
*
         XR    2,2                Clear R2
         A     2,=F'15'           R2 = 15
         A     2,=F'27'           R2 = 15 + 27 = 42
*
         MVC   F1TEXT,=C'FIRSTCSECT complete - check R2 in DEC mode'
         LHI   1,42
         STH   1,F1LEN
         WTO   TEXT=F1PARM
*
         DROP  10
         BR    14
*
***********************************************************************
*        DYNAMIC WORKING STORAGE - FIRSTCSECT                        *
***********************************************************************
DSECT1   DSECT 0D
F1PARM   DS    0H
F1LEN    DS    H
F1TEXT   DS    CL80
*
SECONDCSECT CSECT
SECONDCSECT AMODE 31
SECONDCSECT RMODE ANY
*
        USING DSECT2,10
*
* Subtracts two numbers and reports the result via WTO.
*
         XR    3,3                Clear R3
         A     3,=F'50'           R3 = 50
         S     3,=F'8'            R3 = 50 - 8 = 42
*
         MVC   F2TEXT,=C'SECONDCSECT complete - check R3 in DEC mode'
         LHI   1,43
         STH   1,F2LEN
         WTO   TEXT=F2PARM
*
         DROP  10
         BR    14
*
***********************************************************************
*        DYNAMIC WORKING STORAGE - SECONDCSECT                       *
***********************************************************************
DSECT2   DSECT 0D
F2PARM   DS    0H
F2LEN    DS    H
F2TEXT   DS    CL80
*
         END   FIRSTCSECT
