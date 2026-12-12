/**
 * How a call to another service went wrong, which decides what the job does next:
 *
 * - `busy`: the service limits the caller or is full; wait.
 * - `missing`: what was asked for does not exist (`404`).
 * - `conflict`: a condition did not hold (`409`, `412`).
 * - `rejected`: the request is not acceptable (`400`, `401`, `403`, `422`).
 * - `unavailable`: the service failed or did not answer; try again.
 */
export type ServiceErrorKind = "busy" | "missing" | "conflict" | "rejected" | "unavailable";

/** An answer of another service that is not a success. */
export class ServiceError extends Error {
    /**
     * @param service - Which service answered.
     * @param kind - What the job should do about it.
     * @param status - The HTTP status, or 0 when there was no answer.
     * @param code - The stable code of the answer, when it had one.
     * @param detail - What happened, without secrets.
     */
    public constructor(
        public readonly service: string,
        public readonly kind: ServiceErrorKind,
        public readonly status: number,
        public readonly code: string,
        detail: string,
    ) {
        super(detail);
        this.name = "ServiceError";
    }
}
