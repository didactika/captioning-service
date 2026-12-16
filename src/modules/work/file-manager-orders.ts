import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";
import { AUDIO_RENDITION } from "../clients/file-manager.rendition";
import { EventOutbox } from "../events/event-outbox";

/**
 * The orders the captioning sends to the file manager when
 * `FILE_MANAGER_TRANSPORT=bus`: `issue_read_grant` for the audio of a file
 * (always the rendition `audio`, which the file manager chooses),
 * `read_attachment` for the caption a person wrote in a language and
 * `store_attachment` for a caption. Each is written to the outbox in the
 * transaction of the caller; the answers arrive as events of the file manager
 * (`read_grant_issued`, `read_grant_refused`, `attachment_read`,
 * `attachment_read_refused`, `attachment_stored`, `attachment_refused`) with
 * the captioning in `request.reference`.
 */
@Injectable()
export class FileManagerOrders {
    private readonly namespace: string;

    private readonly requester: string;

    private readonly grantSeconds: number;

    public constructor(
        config: ConfigService,
        private readonly outbox: EventOutbox,
    ) {
        this.namespace = config.getOrThrow<string>("FILE_MANAGER_EVENT_NAMESPACE");
        this.requester = config.getOrThrow<string>("EVENT_NAMESPACE");
        this.grantSeconds = config.getOrThrow<number>("MEDIA_GRANT_SECONDS");
    }

    /**
     * The reference that ties an answer about a track to it.
     *
     * @param captioningUuid - The captioning.
     * @param language - The language of the track.
     * @returns The reference.
     */
    public static trackReference(captioningUuid: string, language: string): string {
        return `${captioningUuid}:${language}`;
    }

    /**
     * Asks for a read grant of the audio of a file: the rendition `audio`,
     * the lightest one with audio, whatever a former grant read.
     *
     * @param captioningUuid - The captioning, given back in `request.reference`.
     * @param fileUuid - The file.
     */
    public async askGrant(captioningUuid: string, fileUuid: string): Promise<void> {
        await this.outbox.record([{
            name: "issue_read_grant",
            namespace: this.namespace,
            body: { request: { uuid: randomUUID(), reference: captioningUuid }, requester: this.requester, file: { uuid: fileUuid }, rendition: AUDIO_RENDITION, expires_in_seconds: this.grantSeconds },
        }]);
    }

    /**
     * Asks for the content of the caption a person wrote in a language.
     *
     * @param captioningUuid - The captioning, given back in `request.reference`.
     * @param fileUuid - The file.
     * @param language - The language of the speech.
     */
    public async askManualCaption(captioningUuid: string, fileUuid: string, language: string): Promise<void> {
        await this.outbox.record([{
            name: "read_attachment",
            namespace: this.namespace,
            body: { request: { uuid: randomUUID(), reference: captioningUuid }, requester: this.requester, file: { uuid: fileUuid }, attachment: { kind: "caption", language, origin: "manual" } },
        }]);
    }

    /**
     * Asks to store a caption as an attachment of a file.
     *
     * @param captioningUuid - The captioning.
     * @param fileUuid - The file.
     * @param caption - Its key, label, language and WebVTT content.
     */
    public async storeCaption(captioningUuid: string, fileUuid: string, caption: { key: string; label: string; language: string; content: string }): Promise<void> {
        await this.outbox.record([{
            name: "store_attachment",
            namespace: this.namespace,
            body: {
                request: { uuid: randomUUID(), reference: FileManagerOrders.trackReference(captioningUuid, caption.language) },
                requester: this.requester,
                file: { uuid: fileUuid },
                attachment: { kind: "caption", key: caption.key, label: caption.label, language: caption.language, origin: "generated", media_type: "text/vtt", content: caption.content },
                replace: "generated_only",
            },
        }]);
    }
}
