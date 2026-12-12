import { Module } from "@nestjs/common";
import { EventsModule } from "../events/events.module";
import { QueueModule } from "../queue/queue.module";
import { CaptioningLedger } from "./captioning-ledger";
import { CaptioningsService } from "./captionings.service";
import { InboundService } from "./inbound.service";

/** Captionings: starting, canceling and reading them, and taking what the other services tell. */
@Module({
    imports: [EventsModule, QueueModule],
    providers: [CaptioningsService, CaptioningLedger, InboundService],
    exports: [CaptioningsService, CaptioningLedger, InboundService],
})
export class CaptioningsModule {}
