/**
 * The result of a process could not be written because this worker no longer
 * holds its lease: the lease expired and another worker took the process, or
 * the worker handed it back on shutdown. The result is discarded, together with
 * whatever the worker meant to write with it in the same transaction.
 */
export class LeaseLostError extends Error {
    /**
     * @param processId - The process whose lease was lost.
     */
    public constructor(public readonly processId: number) {
        super(`The lease of process #${processId} was lost; its result is discarded`);
        this.name = "LeaseLostError";
    }
}
