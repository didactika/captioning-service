import { Module } from "@nestjs/common";
import { EventOutbox } from "./event-outbox";
import { FieldSealer } from "./security/field-sealer";
import { MessageGuard } from "./security/message-guard";
import { MessageKeys } from "./security/message-keys";
import { MessageSigner } from "./security/message-signer";

/**
 * The outbox a feature writes its facts to. The process that sends them to the
 * broker is the publisher, which loads {@link PublisherModule} instead.
 */
@Module({
    providers: [EventOutbox, MessageKeys, MessageSigner, FieldSealer, MessageGuard],
    exports: [EventOutbox, MessageKeys, MessageSigner, FieldSealer, MessageGuard],
})
export class EventsModule {}
