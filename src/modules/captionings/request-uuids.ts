import { createHash } from "node:crypto";

/**
 * The `request.uuid` a captioning sends to transcription and translation,
 * derived from the captioning, the stage and the renewal of its read grant
 * (a UUID version 5). Asking twice for the same work, because a call timed out
 * after the other service had taken it or because a job ran again, sends the
 * same uuid, and the other service creates no new work: a retry never pays
 * twice for one transcription. A captioning whose grant is renewed asks for a
 * new transcription, so the renewal is part of the name.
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
     * @returns The uuid, the same for the same three.
     */
    public static of(captioningUuid: string, stage: "transcription" | "translation", renewal: number): string {
        const namespace = Buffer.from(RequestUuids.NAMESPACE.replace(/-/g, ""), "hex");
        const bytes = createHash("sha1").update(namespace).update(`${captioningUuid}:${stage}:${renewal}`).digest().subarray(0, 16);

        bytes[6] = (bytes[6]! & 0x0f) | 0x50;
        bytes[8] = (bytes[8]! & 0x3f) | 0x80;

        const hex = bytes.toString("hex");

        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
}
