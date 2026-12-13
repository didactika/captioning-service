import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../../database/prisma.service";
import { HttpJsonClient } from "./http-json.client";
import type { RemoteTranscript, RemoteTranscription } from "../../types/clients/transcription.types";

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
            key: config.get<string>("SERVICES_TRANSPORT") !== "bus" ? HttpJsonClient.keyFrom(config.get<string>("TRANSCRIPTION_KEY_FILE"), config.get<string>("TRANSCRIPTION_KEY")) : "",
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
