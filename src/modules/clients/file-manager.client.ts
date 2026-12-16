import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../../database/prisma.service";
import { HttpJsonClient } from "./http-json.client";
import CaptionChoice from "../tracks/caption-choice";
import { AUDIO_RENDITION } from "./file-manager.rendition";
import type { CaptionContent, ListedCaption } from "../../types/captionings/manual-caption.types";
import type { AttachmentRecord, AttachmentWrite, IssuedGrant, ManagedFile } from "../../types/clients/file-manager.types";

/**
 * The client of the API of the file manager, as its contract describes it:
 * files, read grants for the audio (the keyword `audio`, which lets the file
 * manager choose the rendition) and their revocation, and attachments written
 * with a condition so that a caption put there by a person is never replaced
 * unless allowed. Its key is read whenever `FILE_MANAGER_URL` is set, also with
 * `FILE_MANAGER_TRANSPORT=bus`, where it only revokes read grants.
 */
@Injectable()
export class FileManagerClient extends HttpJsonClient {
    public constructor(config: ConfigService, prisma: PrismaService) {
        super({
            name: "file-manager",
            baseUrl: config.get<string>("FILE_MANAGER_URL") ?? "http://file-manager.invalid",
            key: config.get<string>("FILE_MANAGER_URL") ? HttpJsonClient.keyFrom(config.get<string>("FILE_MANAGER_KEY_FILE"), config.get<string>("FILE_MANAGER_KEY")) : "",
            timeoutMs: config.getOrThrow<number>("SERVICE_TIMEOUT_MS"),
        }, prisma);
    }

    /**
     * Reads a file: where it is in its life, its library and its name. Its
     * renditions are never asked for: which one is read is the file manager's
     * choice ({@link FileManagerClient.grant}).
     *
     * @param uuid - The file.
     * @returns The file.
     */
    public async file(uuid: string): Promise<ManagedFile> {
        return (await this.call<ManagedFile>("file", "GET", `/v1/files/${uuid}`)).body;
    }

    /**
     * Creates a read grant of the audio of a file: the rendition `audio`, the
     * lightest one with audio, which the file manager chooses.
     *
     * @param uuid - The file.
     * @param seconds - How long the grant lasts.
     * @returns The grant: its uuid, its address and the rendition it reads.
     */
    public async grant(uuid: string, seconds: number): Promise<IssuedGrant> {
        const { uuid: grantUuid, url, rendition: read } = (await this.call<IssuedGrant>("grant", "POST", `/v1/files/${uuid}/grants`, { body: { rendition: AUDIO_RENDITION, expires_in_seconds: seconds } })).body;

        return { ...(grantUuid ? { uuid: grantUuid } : {}), url, rendition: read };
    }

    /**
     * Revokes a read grant; one the file manager no longer knows counts as revoked.
     *
     * @param uuid - The grant.
     */
    public async revokeGrant(uuid: string): Promise<void> {
        await this.call("revoke_grant", "DELETE", `/v1/grants/${uuid}`, { accept: [404] });
    }

    /**
     * Reads the record of an attachment.
     *
     * @param uuid - The file.
     * @param kind - The kind of attachment.
     * @param key - Its key.
     * @returns Its origin and fingerprint, or `null` when it does not exist.
     */
    public async attachment(uuid: string, kind: string, key: string): Promise<AttachmentRecord | null> {
        const answer = await this.call<{ origin: "generated" | "manual" } | null>("attachment", "GET", `/v1/files/${uuid}/attachments/${kind}/${encodeURIComponent(key)}`, { accept: [404] });

        if (answer.status === 404 || !answer.body) return null;

        return { origin: answer.body.origin, etag: answer.headers.get("etag") };
    }

    /**
     * Reads the caption a person wrote in a language: the one in exactly that
     * language, otherwise the first in a regional variant of it.
     *
     * @param uuid - The file.
     * @param language - The language.
     * @returns Its key, its language and its content, or `null` when the file has none.
     */
    public async manualCaption(uuid: string, language: string): Promise<CaptionContent | null> {
        const listed = await this.call<{ data?: ListedCaption[] } | null>("attachments", "GET", `/v1/files/${uuid}/attachments?kind=caption&limit=200`, { accept: [404] });
        const chosen = listed.status === 404 ? null : CaptionChoice.manualIn(listed.body?.data ?? [], language);

        if (!chosen) return null;

        const content = await this.call<unknown>("attachment_content", "GET", `/v1/files/${uuid}/attachments/caption/${encodeURIComponent(chosen.key)}`, { headers: { accept: "text/vtt, text/plain;q=0.9, */*;q=0.1" }, accept: [404] });

        return content.status === 404 || typeof content.body !== "string" ? null : { key: chosen.key, language: chosen.language ?? language, content: content.body };
    }

    /**
     * Writes an attachment, only if it does not exist (`etag` null) or if the
     * one stored has not changed.
     *
     * @param uuid - The file.
     * @param kind - The kind of attachment.
     * @param key - Its key.
     * @param body - What to write.
     * @param etag - The fingerprint of the one stored, or `null` to write only a new one.
     */
    public async putAttachment(uuid: string, kind: string, key: string, body: AttachmentWrite, etag: string | null): Promise<void> {
        await this.call("put_attachment", "PUT", `/v1/files/${uuid}/attachments/${kind}/${encodeURIComponent(key)}`, { body, headers: etag ? { "if-match": etag } : { "if-none-match": "*" } });
    }
}
