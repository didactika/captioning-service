import { Module } from "@nestjs/common";
import { EventOutbox } from "./event-outbox";

/**
 * The outbox a feature writes its facts to. The process that sends them to the
 * broker is the publisher, which loads {@link PublisherModule} instead.
 */
@Module({
    providers: [EventOutbox],
    exports: [EventOutbox],
})
export class EventsModule {}
