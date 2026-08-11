START ,
         YREGS ,
HELLO    CSECT ,
HELLO    AMODE 31
HELLO    RMODE ANY
*---------------------------------------------------------------------
* Prolog
*---------------------------------------------------------------------
         BAKR  R14,R0
         LR    R12,R15
         USING HELLO,R12
         STORAGE OBTAIN,LENGTH=72
         LR    R13,R1
         MVC   4(4,R13),=C'F1SA'
*---------------------------------------------------------------------
* Program Logic
*---------------------------------------------------------------------
         MVC   MSG(12),=C'Hello world!'
         MVI   MSG+12,X'15'
         MVC   MSGLEN,=F'13'
         MVC   FD,=F'1'
         CALL  BPX1WRT,                                                x
               (FD,                                                    x
               MSGADDR,                                                x
               ALET,                                                   x
               MSGLEN,                                                 x
               RETVAL,                                                 x
               RC,                                                     x
               RSN)
*---------------------------------------------------------------------
* Epilog
*---------------------------------------------------------------------
         STORAGE RELEASE,ADDR=(R13),LENGTH=72
         LA    R15,0
         PR    ,
*---------------------------------------------------------------------
* Define fields and literal pool
*---------------------------------------------------------------------
ALET     DC    F'0'
FD       DS    F
MSG      DS    CL80
MSGADDR  DC    A(MSG)
MSGLEN   DS    F
RETVAL   DS    F
RC       DS    F
RSN      DS    F
         LTORG ,
         END   HELLO