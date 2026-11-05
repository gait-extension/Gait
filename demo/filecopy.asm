COPYDEMO CSECT
* Copies every record of the dataset assigned to INFILE into the dataset assigned to OUTFILE.
* Open the DD tab, give INFILE the file filecopy_input.txt (it sits next to this program) and
* OUTFILE a new file such as filecopy_output.txt, then run. Each line of a file is one record.
* Standard linkage setup
         STM   14,12,12(13)     Save caller's registers
         BALR  12,0             Establish base register
         USING *,12             Addressability
* Set up dynamic save area chain
         LA    15,SAVE          Get address of our save area
         ST    13,4(15)         Save caller's save area pointer in ours
         ST    15,8(13)         Save our pointer in caller's save area
         LR    13,15            Set R13 to our save area
* Open both datasets
         OPEN  (INFILE,(INPUT),OUTFILE,(OUTPUT))
* Read a record, write it, repeat until end of data
READ     GET   INFILE,RECORD    Next input record into RECORD
         PUT   OUTFILE,RECORD   Write it to the output dataset
         B     READ             Back for the next one
* GET branches here once the input is exhausted (EODAD)
DONE     CLOSE (INFILE,,OUTFILE) Close both, which writes the output file
         WTO   'FILE COPY COMPLETE'
* Restore registers and return
         L     13,4(13)         Restore caller's save area pointer
         LM    14,12,12(13)     Restore registers
         SR    15,15            Return code = 0
         BR    14               Return to caller
* Data areas
SAVE     DS    18F              Save area (72 bytes)
RECORD   DS    CL80             One record
INFILE   DCB   DDNAME=INFILE,DSORG=PS,MACRF=GM,RECFM=FB,LRECL=80,      X
               EODAD=DONE
OUTFILE  DCB   DDNAME=OUTFILE,DSORG=PS,MACRF=PM,RECFM=FB,LRECL=80
