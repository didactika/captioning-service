import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../../database/prisma.service";
import { HttpJsonClient } from "./http-json.client";

/** A rendition of a file, as the file manager tells it. */
export interface Rendition {
    readonly key: string;
    readonly kind: "original" | "video" | "audio";
    readonly has_audio: boolean;
    readonly has_video: boolean;
    readonly size_bytes: number | null;
}

/** A file, with its renditions and the references of its attachments. */
export interface ManagedFile {
    readonly uuid: string;
    readonly library: { provider: string; external_id: string };
    readonly name: string;
    readonly media_type: string;
    readonly status: string;
    readonly languages?: string[];
    readonly renditions?: Rendition[];
}

/** The record of an attachment, and the fingerprint to send back to change it. */
export interface AttachmentRecord {
    readonly origin: "generated" | "manual";
    readonly etag: string | null;
}

/** What is written as an attachment. */
export interface AttachmentWrite {
    readonly label: string;
    readonly languages: string[];
    readonly origin: "generated";
    readonly media_type: string;
    readonly content: string;
}

/**
 * The client of the API of the file manager: files with their renditions,
 * read grants for the audio, and attachments written with a condition so that
 * a caption put there by a person is never replaced unless allowed.
 */
@Injectable()
export class FileManagerClient extends HttpJsonClient {
    public constructor(config: ConfigService, prisma: PrismaService) {
        super({
            name: "file-manager",
            baseUrl: config.getOrThrow<string>("FILE_MANAGER_URL"),
            key: HttpJsonClient.keyFrom(config.get<string>("FILE_MANAGER_KEY_FILE"), config.get<string>("FILE_MANAGER_KEY")),
            timeoutMs: config.getOrThrow<number>("SERVICE_TIMEOUT_MS"),
        }, prisma);
    }

    /**
     * Reads a file with its renditions.
     *
     * @param uuid - The file.
     * @returns The file.
     */
    public async file(uuid: string): Promise<ManagedFile> {
        return (await this.call<ManagedFile>("file", "GET", `/v1/files/${uuid}?include=renditions`)).body;
    }

    /**
     * Creates a read grant for a rendition of a file.
     *
     * @param uuid - The file.
     * @param rendition - The rendition.
     * @param seconds - How long the grant lasts.
     * @returns The address of the grant.
     */
    public async grant(uuid: string, rendition: string, seconds: number): Promise<string> {
        return (await this.call<{ url: string }>("grant", "POST", `/v1/files/${uuid}/grants`, { body: { rendition, expires_in_seconds: seconds } })).body.url;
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
