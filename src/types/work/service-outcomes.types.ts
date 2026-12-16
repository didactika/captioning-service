import type { FailureBody } from "../events/event.types";
import type { ProcessOutcome } from "../queue/process-queue.types";

/** What a job does about an error of another service: wait or try again with this outcome, or fail with this failure. */
export type ServiceVerdict =
    | { readonly action: "wait" | "retry"; readonly outcome: ProcessOutcome }
    | { readonly action: "fail"; readonly failure: FailureBody };
