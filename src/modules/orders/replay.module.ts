import { Module } from "@nestjs/common";
import { DeadLetterReplay } from "./dead-letter-replay";

/** The `replay` runtime: the dead-letter queue of the subscriber sent back to its queue. */
@Module({
    providers: [DeadLetterReplay],
    exports: [DeadLetterReplay],
})
export class ReplayModule {}
