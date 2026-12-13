import { Module } from "@nestjs/common";
import { EventsModule } from "../events/events.module";
import { QueueModule } from "../queue/queue.module";
import { CaptioningLedger } from "./captioning-ledger";
import { CaptioningsService } from "./captionings.service";
import { InboundService } from "./inbound.service";
import { TrackLedger } from "./track-ledger";

/** Captionings: starting, canceling and reading them, and taking what the other services tell. */
@Module({
    imports: [EventsModule, QueueModule],
    providers: [CaptioningsService, CaptioningLedger, InboundService, TrackLedger],
    exports: [CaptioningsService, CaptioningLedger, InboundService, TrackLedger],
})
export class CaptioningsModule {}
