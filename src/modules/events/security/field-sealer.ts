import { Injectable } from "@nestjs/common";
import EventCrypto from "./event-crypto";
import { MessageKeys } from "./message-keys";

/**
 * Seals the fields that must travel unreadable to anyone but their receiver,
 * such as an address that grants access to a file. A field is sealed only
 * when `EVENT_RECIPIENT_KEYS_FILE` has a key for the receiver; otherwise it
 * travels in clear, protected only by the transport.
 */
@Injectable()
export class FieldSealer {
    public constructor(private readonly keys: MessageKeys) {}

    /**
     * Seals a field for a receiver, when its key is known.
     *
     * @param value - The text of the field.
     * @param receiver - The namespace of the receiver.
     * @param type - The type of the message that carries it.
     * @param path - The dotted path of the field in the body.
     * @returns The sealed value, or the value itself.
     */
    public seal(value: string, receiver: string, type: string, path: string): string {
        const key = this.keys.recipients.get(receiver);

        return key ? EventCrypto.seal(value, key, `${type}\n${path}`) : value;
    }
}
