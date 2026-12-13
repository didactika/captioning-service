import { Injectable } from "@nestjs/common";
import EventCrypto from "./event-crypto";
import { MessageKeys } from "./message-keys";
import type { SignatureHeaders, SignedContent } from "../../../types/events/message-security.types";

/**
 * Signs what the service writes to its outbox, when `EVENT_SIGNING_KEY_FILE`
 * is set; otherwise its messages go unsigned.
 */
@Injectable()
export class MessageSigner {
    public constructor(private readonly keys: MessageKeys) {}

    /**
     * The signature headers of a message.
     *
     * @param content - Its type, id and final body.
     * @returns The headers, or nothing when the service does not sign.
     */
    public headersFor(content: SignedContent): SignatureHeaders | Record<string, never> {
        const signing = this.keys.signing;

        if (!signing) return {};

        return { "x-signature-key": signing.fingerprint, "x-signature": EventCrypto.sign(content, signing.key) };
    }
}
