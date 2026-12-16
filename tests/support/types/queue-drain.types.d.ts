import type { ProcessType } from "@prisma/client";
import type { ProcessOutcome } from "../../../src/types/queue/process-queue.types";

/** An outcome with the type of the job it belongs to. */
export interface DrainedOutcome extends ProcessOutcome {
    readonly type: ProcessType;
}
