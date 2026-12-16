/**
 * An error the API answers with a known status and a stable code, written as
 * `application/problem+json`. Anything else that escapes a handler is answered
 * as a 500 without details.
 */
export class ProblemError extends Error {
    /**
     * @param status - The HTTP status.
     * @param code - The stable, machine-readable code.
     * @param detail - What happened, for a person; never internal data.
     */
    public constructor(
        public readonly status: number,
        public readonly code: string,
        public readonly detail?: string,
    ) {
        super(detail ?? code);
        this.name = "ProblemError";
    }

    /**
     * The request does not match the contract.
     *
     * @param detail - What is wrong.
     * @returns The error.
     */
    public static invalid(detail: string): ProblemError {
        return new ProblemError(400, "invalid_request", detail);
    }

    /**
     * The object does not exist, or the identity may not see it: both answer the
     * same, so that nobody learns what exists by asking.
     *
     * @param what - What was looked for.
     * @returns The error.
     */
    public static notFound(what: string): ProblemError {
        return new ProblemError(404, "not_found", `${what} not found.`);
    }

    /**
     * The identity lacks a scope.
     *
     * @param scope - The scope needed.
     * @returns The error.
     */
    public static forbidden(scope: string): ProblemError {
        return new ProblemError(403, "insufficient_scope", `This operation needs the scope ${scope}.`);
    }

    /**
     * The caller has used up its requests for now.
     *
     * @returns The error.
     */
    public static rateLimited(): ProblemError {
        return new ProblemError(429, "rate_limited", "Too many requests; try again later.");
    }

    /**
     * The state of the object does not allow the operation.
     *
     * @param code - The stable code.
     * @param detail - Why.
     * @returns The error.
     */
    public static conflict(code: string, detail: string): ProblemError {
        return new ProblemError(409, code, detail);
    }

    /**
     * A condition of the request (`If-Match`, `If-None-Match`) does not hold.
     *
     * @param detail - Which one.
     * @returns The error.
     */
    public static preconditionFailed(detail: string): ProblemError {
        return new ProblemError(412, "precondition_failed", detail);
    }

    /**
     * The service does not offer what was asked for.
     *
     * @param capability - The capability that is missing.
     * @returns The error.
     */
    public static notSupported(capability: string): ProblemError {
        return new ProblemError(501, "not_supported", `The service does not offer ${capability}.`);
    }

    /**
     * The request is understood but cannot be done as asked.
     *
     * @param code - The stable code.
     * @param detail - Why.
     * @returns The error.
     */
    public static unprocessable(code: string, detail: string): ProblemError {
        return new ProblemError(422, code, detail);
    }
}
