import { Module } from "@nestjs/common";
import { ProcessQueueService } from "./process-queue.service";
import { ProcessIdentityRegistry } from "./process-identity.registry";
import { PROCESS_IDENTITY_RESOLVER } from "./process-identity.token";

/**
 * The work queue, shared by every process of the service.
 *
 * Exported rather than global: a module that queues work says so by importing
 * this one, which is what keeps the dependency visible.
 *
 * The registry is bound here and nowhere else, so the queue itself stays a piece
 * that another service can take as it is.
 */
@Module({
    providers: [
        ProcessQueueService,
        { provide: PROCESS_IDENTITY_RESOLVER, useClass: ProcessIdentityRegistry },
    ],
    exports: [ProcessQueueService],
})
export class QueueModule {}
