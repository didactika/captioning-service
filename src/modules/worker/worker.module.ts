import { Module } from "@nestjs/common";
import { EventsModule } from "../events/events.module";
import { QueueModule } from "../queue/queue.module";
import { WorkModule } from "../work/work.module";
import { CaptioningSweeper } from "./captioning-sweeper";
import { RetentionRunner } from "./runners/retention.runner";
import { ServiceWorker } from "./service.worker";

/** The background worker and the jobs it runs. */
@Module({
    imports: [EventsModule, QueueModule, WorkModule],
    providers: [ServiceWorker, RetentionRunner, CaptioningSweeper],
    exports: [ServiceWorker, CaptioningSweeper],
})
export class WorkerModule {}
