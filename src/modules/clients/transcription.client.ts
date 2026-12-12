import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../../database/prisma.service";
import { HttpJsonClient } from "./http-json.client";
import type { SegmentBody } from "../../types/events/event.types";

/** A transcription, as its API tells it. */
export interface RemoteTranscription {
    readonly uuid: string;
    readonly status: "queued" | "planning" | "transcribing" | "assembling" | "completed" | "failed" | "canceled";
    readonly language: string | null;
    readonly failure: { reason_code: string; message: string; retryable: boolean } | null;
}

/** The result of a transcription, as its API gives it. */
export interface RemoteTranscript {
    readonly transcript: { language: string | null; segments: SegmentBody[] };
}

/**
 * The client of the API of the transcription service, for `SERVICES_TRANSPORT`
 * `api` and `both`.
 */
@Injectable()
export class TranscriptionClient extends HttpJsonClient {
    public constructor(config: ConfigService, prisma: PrismaService) {
        super({
            name: "transcription",
            baseUrl: config.get<string>("TRANSCRIPTION_URL") ?? "http://transcription.invalid",
            key: HttpJsonClient.keyFrom(config.get<string>("TRANSCRIPTION_KEY_FILE"), config.get<string>("TRANSCRIPTION_KEY")),
            timeoutMs: config.getOrThrow<number>("SERVICE_TIMEOUT_MS"),
        }, prisma);
    }

    /**
     * Asks for a transcription, with the same body as the order.
     *
     * @param body - The request.
     */
    public async submit(body: Record<string, unknown>): Promise<void> {
        await this.call("submit", "POST", "/v1/transcriptions", { body });
    }

    /**
     * Reads a transcription.
     *
     * @param uuid - Its `request.uuid`.
     * @returns The transcription.
     */
    public async get(uuid: string): Promise<RemoteTranscription> {
        return (await this.call<RemoteTranscription>("get", "GET", `/v1/transcriptions/${uuid}`)).body;
    }

    /**
     * Reads the result of a completed transcription.
     *
     * @param uuid - Its `request.uuid`.
     * @returns The result.
     */
    public async result(uuid: string): Promise<RemoteTranscript> {
        return (await this.call<RemoteTranscript>("result", "GET", `/v1/transcriptions/${uuid}/result`)).body;
    }

    /**
     * Cancels a transcription.
     *
     * @param uuid - Its `request.uuid`.
     */
    public async cancel(uuid: string): Promise<void> {
        await this.call("cancel", "DELETE", `/v1/transcriptions/${uuid}`, { accept: [404] });
    }
}
