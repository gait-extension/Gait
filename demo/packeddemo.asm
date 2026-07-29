***********************************************************************
*                                                                     *
*        PACKEDDEMO                                                  *
*                                                                     *
*        Demonstrates the packed decimal instructions: ZAP, AP, SP,  *
*        CP, MP, DP, PACK, UNPK. Step through and check the Fields   *
*        panel (it decodes each PL field as signed decimal           *
*        automatically) - the comment beside each instruction gives  *
*        the expected value and condition code.                      *
*                                                                     *
*        Register operands are written as plain numbers - no R0-R15  *
*        EQU list needed, same as shiftdemo.                         *
*                                                                     *
***********************************************************************
PACKEDDEMO CSECT
PACKEDDEMO AMODE 31
PACKEDDEMO RMODE ANY
*
        USING WTODSECT,10
*
* Test 1: ZAP (Zero and Add Packed) - PACKA is entirely replaced by
* the literal's value. CC=2 since the result is positive.
*
         ZAP   PACKA,=P'12345'    PACKA = 12345, CC=2
*
* Test 2: AP (Add Packed) - PACKB = 100 + 25 = 125. CC=2 (positive).
*
         ZAP   PACKB,=P'100'      PACKB = 100
         AP    PACKB,=P'25'       PACKB = 125, CC=2
*
* Test 3: SP (Subtract Packed), no overflow - PACKB = 125 - 200 = -75.
* CC=1 (negative).
*
         SP    PACKB,=P'200'      PACKB = -75, CC=1
*
* Test 4: SP WITH decimal overflow - PACKD is only 1 byte (a single
* digit + sign), so 5 - (-7) = 12 loses its high-order digit and
* truncates to 2. CC=3 (overflow) takes priority over the sign.
*
         ZAP   PACKD,=P'5'        PACKD = 5
         SP    PACKD,=P'-7'       PACKD = 2 (truncated from 12), CC=3
*
* Test 5: CP (Compare Packed) - read-only, no field is written.
* PACKA (12345) is compared against PACKB (-75): PACKA is high, CC=2.
*
         CP    PACKA,PACKB        CC=2 (PACKA high)
*
* Test 6: MP (Multiply Packed) - PACKB = PACKB * PACKC = 123 * 11 =
* 1353. The multiplier (PACKC) must be shorter than the destination
* (PACKB) field. MP sets no condition code.
*
         ZAP   PACKC,=P'11'       PACKC = 11
         ZAP   PACKB,=P'123'      PACKB = 123 (overwrites the -75 above)
         MP    PACKB,PACKC        PACKB = 1353
*
* Test 7: DP (Divide Packed) - DPFIELD = 1353 is divided by PACKC
* (11). The divisor must be shorter than the dividend field. The
* quotient (123) overwrites DPFIELD's high-order 3 bytes and the
* remainder (0) overwrites its low-order 2 bytes - afterward DPFIELD
* holds two packed sub-fields back to back, so the Fields panel's
* single decoded value for DPFIELD as a whole no longer means anything
* on its own; inspect the Memory panel bytes directly to see the
* quotient/remainder split. DP sets no condition code.
*
         ZAP   DPFIELD,=P'1353'   DPFIELD = 1353
         DP    DPFIELD,PACKC      DPFIELD bytes -> quotient 123, remainder 0
*
* Test 8: PACK - converts zoned decimal (one digit per EBCDIC byte,
* written here via MVC =C'789') into packed decimal. No CC is set.
*
         MVC   ZONEDA,=C'789'     ZONEDA = zoned "789" (EBCDIC F7,F8,F9)
         PACK  PACKZ,ZONEDA       PACKZ = packed 789 (positive)
*
* Test 9: UNPK - converts packed decimal back into zoned decimal. No
* CC is set. The destination's LAST byte gets the source's sign
* nibble as its zone instead of the usual unsigned F - this is the
* classic zoned decimal "overpunch": reading ZONEDB back as EBCDIC
* text (Fields panel, Character Length view) will show "04K", not
* "042" - the final digit 2 combined with the negative sign nibble
* renders as the letter K, exactly like real hardware/COBOL zoned
* signed fields do.
*
         ZAP   PACKZ,=P'-42'      PACKZ = -42 (overwrites the 789 above)
         UNPK  ZONEDB,PACKZ       ZONEDB bytes -> EBCDIC text "04K"
*
         MVC   WTOTEXT,=C'Packed decimal tests complete check PL fields'
         LHI   1,46
         STH   1,WTOLEN
         WTO   TEXT=WTOPARM
*
         DROP  10
         BR    14
*
***********************************************************************
*        DYNAMIC WORKING STORAGE                                     *
***********************************************************************
WTODSECT DSECT 0D
WTOPARM  DS    0H
WTOLEN   DS    H
WTOTEXT  DS    CL80
PACKA    DS    PL5              9-digit capacity - ZAP, CP
PACKB    DS    PL3              5-digit capacity - AP, SP, MP
PACKC    DS    PL2              3-digit capacity - MP/DP multiplier-divisor
PACKD    DS    PL1              1-digit capacity - demonstrates SP overflow
DPFIELD  DS    PL5              9-digit capacity - dedicated DP dividend/result
ZONEDA   DS    CL3              zoned decimal source for PACK
PACKZ    DS    PL2              3-digit capacity - PACK destination / UNPK source
ZONEDB   DS    CL3              zoned decimal destination for UNPK
*
         END   PACKEDDEMO
