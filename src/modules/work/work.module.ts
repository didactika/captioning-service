import { Module } from "@nestjs/common";
import { CaptioningsModule } from "../captionings/captionings.module";
import { ClientsModule } from "../clients/clients.module";
import { EventsModule } from "../events/events.module";
import { QueueModule } from "../queue/queue.module";
import { Dispatcher } from "./dispatcher";
import { FileAvailability } from "./file-availability";
import { FileManagerOrders } from "./file-manager-orders";
import { ManualCaptions } from "./manual-captions";
import { OrderResender } from "./order-resender";
import { ResultParts } from "./result-parts";
import { ServiceOutcomes } from "./service-outcomes";
import { MediaProvisionRunner } from "./media-provision.runner";
import { StartRunner } from "./start.runner";
import { TrackPublicationRunner } from "./track-publication.runner";
import { RemoteCancellationRunner } from "./remote-cancellation.runner";
import { RetranslationRunner } from "./retranslation.runner";
import { TranscriptReadyRunner } from "./transcript-ready.runner";
import { TranscriptionPollRunner } from "./transcription-poll.runner";
import { TranslationPollRunner } from "./translation-poll.runner";
import { TranslationReadyRunner } from "./translation-ready.runner";

const RUNNERS = [StartRunner, MediaProvisionRunner, TranscriptionPollRunner, TranscriptReadyRunner, TranslationPollRunner, TranslationReadyRunner, TrackPublicationRunner, RemoteCancellationRunner, RetranslationRunner];

/** The jobs of a captioning: start, polls, results and the publication of each track. */
@Module({
    imports: [CaptioningsModule, ClientsModule, EventsModule, QueueModule],
    providers: [Dispatcher, FileAvailability, FileManagerOrders, ManualCaptions, OrderResender, ResultParts, ServiceOutcomes, ...RUNNERS],
    exports: [...RUNNERS, CaptioningsModule, FileManagerOrders, OrderResender],
})
export class WorkModule {}
