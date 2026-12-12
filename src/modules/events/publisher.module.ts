import { Module } from "@nestjs/common";
import { EventPublisherService } from "./event-publisher.service";
import { EventStores } from "./event-stores";

/**
 * The publisher process: the outbox and the connection to the broker, nothing else.
 */
@Module({
    providers: [EventStores, EventPublisherService],
    exports: [EventPublisherService],
})
export class PublisherModule {}
