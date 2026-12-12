import type { ServiceErrorKind } from "../../types/clients/service-error.types";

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
