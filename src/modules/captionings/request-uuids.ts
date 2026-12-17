import { createHash } from "node:crypto";

/**
 * The `request.uuid` a captioning sends to transcription and translation,
 * derived from the captioning, the stage, the renewal of its read grant and
 * the times a review asked to transcribe it again (a UUID version 5). Asking
 * twice for the same work, because a call timed out after the other service
 * had taken it or because a job ran again, sends the same uuid, and the other
 * service creates no new work: a retry never pays twice for one
 * transcription. A captioning whose grant is renewed, or that a review sends
 * back to the transcription, asks for new work, so both are part of the name.
 *
 * The `uuid` of a language of a captioning is derived the same way, from the
 * captioning and the language, so that it is the same on every retry of a
 * job; the migration 20261217180000 computed it for the languages that
 * existed before, with the same name.
 */
export default class RequestUuids {
    /** The namespace of the names, a uuid of this service. */
    private static readonly NAMESPACE = "3f6c1e52-9b7a-4d0e-8a51-2c4d6e8f0a13";

    /**
     * The `request.uuid` of a stage of a captioning.
     *
     * @param captioningUuid - The captioning.
     * @param stage - `transcription` or `translation`.
     * @param renewal - How many times its read grant was renewed.
     * @param retranscription - How many times a review asked to transcribe it again; 0 keeps the names given before reviews existed.
     * @returns The uuid, the same for the same four.
     */
    public static of(captioningUuid: string, stage: "transcription" | "translation", renewal: number, retranscription = 0): string {
        return RequestUuids.named(`${captioningUuid}:${stage}:${renewal}${retranscription > 0 ? `:retranscription:${retranscription}` : ""}`);
    }

    /**
     * The `uuid` of a language of a captioning.
     *
     * @param captioningUuid - The captioning, as the database writes it.
     * @param language - The language.
     * @returns The uuid, the same for the same two.
     */
    public static language(captioningUuid: string, language: string): string {
        return RequestUuids.named(`${captioningUuid}:language:${language}`);
    }

    /**
     * The `request.uuid` of the translation of one language asked for again,
     * named after the translation of the captioning and the attempt, so that
     * a retry sent twice is one translation and every retry is a new one.
     *
     * @param captioningUuid - The captioning.
     * @param language - The target language.
     * @param attempt - The attempt of the language: 2 for the first retry.
     * @param retranscription - How many times a review asked to transcribe it again.
     * @returns The uuid.
     */
    public static retranslation(captioningUuid: string, language: string, attempt: number, retranscription = 0): string {
        return RequestUuids.named(`${captioningUuid}:translation:0${retranscription > 0 ? `:retranscription:${retranscription}` : ""}:language:${language}:attempt:${attempt}`);
    }

    /**
     * A UUID version 5 of a name in the namespace of the service.
     *
     * @param name - The name.
     * @returns The uuid.
     */
    private static named(name: string): string {
        const namespace = Buffer.from(RequestUuids.NAMESPACE.replace(/-/g, ""), "hex");
        const bytes = createHash("sha1").update(namespace).update(name).digest().subarray(0, 16);

        bytes[6] = (bytes[6]! & 0x0f) | 0x50;
        bytes[8] = (bytes[8]! & 0x3f) | 0x80;

        const hex = bytes.toString("hex");

        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
}
