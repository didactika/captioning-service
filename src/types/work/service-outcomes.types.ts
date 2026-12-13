import type { ProcessOutcome } from "../queue/process-queue.types";

/** What a job does about an error of another service. */
export type ServiceVerdict =
    | { readonly action: "wait" | "retry"; readonly outcome: ProcessOutcome }
    | { readonly action: "fail"; readonly code: string; readonly message: string };
