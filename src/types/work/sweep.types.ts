/** What one sweep of the captionings did. */
export interface SweepReport {
    /** Captionings past their deadline whose order was sent again. */
    resent: number;
    /** Captionings past their second deadline, timed out. */
    timedOut: number;
    /** Captionings whose result had every part and whose status moved now. */
    reconciled: number;
    /** Orders nobody took, whose stage was failed. */
    undelivered: number;
}
