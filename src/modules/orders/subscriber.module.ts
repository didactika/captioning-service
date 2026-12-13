import { Module } from "@nestjs/common";
import { EventStores } from "../events/event-stores";
import { EventsModule } from "../events/events.module";
import { CaptioningsModule } from "../captionings/captionings.module";
import { OrderSubscriberService } from "./order-subscriber.service";

/** The subscriber runtime: the orders of the service, read from the bus. */
@Module({
    imports: [EventsModule, CaptioningsModule],
    providers: [EventStores, OrderSubscriberService],
    exports: [OrderSubscriberService],
})
export class SubscriberModule {}
