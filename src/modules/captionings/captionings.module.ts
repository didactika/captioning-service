import { Module } from "@nestjs/common";
import { EventsModule } from "../events/events.module";
import { QueueModule } from "../queue/queue.module";
import { AdmissionPolicy } from "./admission-policy";
import { CaptioningLedger } from "./captioning-ledger";
import { CaptioningsService } from "./captionings.service";
import { DeletedRecordService } from "./deleted-record.service";
import { FileMirror } from "./file-mirror";
import { InboundService } from "./inbound.service";
import { ManualCaptionAnswers } from "./manual-caption-answers";

/** Captionings: starting, canceling and reading them, and taking what the other services tell. */
@Module({
    imports: [EventsModule, QueueModule],
    providers: [CaptioningsService, CaptioningLedger, InboundService, ManualCaptionAnswers, AdmissionPolicy, FileMirror, DeletedRecordService],
    exports: [CaptioningsService, CaptioningLedger, InboundService, ManualCaptionAnswers, AdmissionPolicy, FileMirror],
})
export class CaptioningsModule {}
