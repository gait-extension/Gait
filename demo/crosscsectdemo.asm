***********************************************************************
*                                                                     *
*        CROSSCSECTDEMO                                              *
*                                                                     *
*        Demonstrates branching between CSECTs via a register        *
*        holding another CSECT's own address (`LA 15,HELPER`) - the  *
*        way real HLASM CSECTs address each other after link-        *
*        editing - rather than the Code panel's "CSECT:" dropdown,   *
*        which only switches which CSECT is being manually viewed/   *
*        run, not a runtime branch target.                           *
*                                                                     *
*        MAIN loads R2, branches into HELPER via BASR to double it,  *
*        then HELPER branches back via BR 14 - the very same         *
*        register BASR just saved a return address into, now         *
*        holding a fully-qualified address back into MAIN. Step      *
*        through this with Step to watch the "CSECT:" dropdown       *
*        switch itself as execution actually crosses into HELPER     *
*        and back - each CSECT's own USING (both deliberately share  *
*        register 10) gets re-established automatically at the       *
*        moment of the branch, the same way switching the dropdown   *
*        by hand already does.                                       *
*                                                                     *
***********************************************************************
MAIN     CSECT
MAIN     AMODE 31
MAIN     RMODE ANY
*
         USING MAINWS,10
*
* R2 = 21, branch into HELPER to double it (R2 = 42), then continue.
*
         XR    2,2                Clear R2
         A     2,=F'21'           R2 = 21
*
         LA    15,HELPER          R15 = HELPER's own (synthetic) address
         BASR  13,15              Save return addr in R14, branch to HELPER
*
         MVC   MTEXT,=C'MAIN: back from HELPER - check R2 in DEC mode'
         LHI   1,44
         STH   1,MLEN
         WTO   TEXT=MPARM
*
         DROP  10
         BR    14                 No real caller - ends the run
*
***********************************************************************
*        DYNAMIC WORKING STORAGE - MAIN                              *
***********************************************************************
MAINWS   DSECT 0D
MPARM    DS    0H
MLEN     DS    H
MTEXT    DS    CL80
*
HELPER   CSECT
HELPER   AMODE 31
HELPER   RMODE ANY
*
         USING HELPWS,10
*
* Doubles R2 (still holding MAIN's own value - registers are shared
* across CSECTs), reports it, then returns via the address BASR saved.
*
         AR    2,2                R2 = R2 + R2 = 42
*
         MVC   HTEXT,=C'HELPER: doubled it - check R2 in DEC mode'
         LHI   1,41
         STH   1,HLEN
         WTO   TEXT=HPARM
*
         DROP  10
         BR    14                 Return to MAIN via BASR's saved address
*
***********************************************************************
*        DYNAMIC WORKING STORAGE - HELPER                            *
***********************************************************************
HELPWS   DSECT 0D
HPARM    DS    0H
HLEN     DS    H
HTEXT    DS    CL80
*
         END   MAIN
