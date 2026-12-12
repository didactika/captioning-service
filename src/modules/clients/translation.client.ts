import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../../database/prisma.service";
import { HttpJsonClient } from "./http-json.client";
import type { SegmentBody } from "../../types/events/event.types";

/** A translation, as its API tells it. */
export interface RemoteTranslation {
    readonly uuid: string;
    readonly status: "queued" | "planning" | "translating" | "completed" | "failed" | "canceled";
    readonly targets: { language: string; status: string; routes: { model: string }[]; failure: { reason_code: string; message: string } | null }[];
    readonly failure: { reason_code: string; message: string } | null;
}

/** The result of one target language, as its API gives it. */
export interface RemoteTargetResult {
    readonly target: { language: string; routes: { model: string }[]; content: { type: "segments"; items: SegmentBody[] } };
}

/**
 * The client of the API of the translation service, for `SERVICES_TRANSPORT`
 * `api` and `both`.
 */
@Injectable()
export class TranslationClient extends HttpJsonClient {
    public constructor(config: ConfigService, prisma: PrismaService) {
        super({
            name: "translation",
            baseUrl: config.get<string>("TRANSLATION_URL") ?? "http://translation.invalid",
            key: HttpJsonClient.keyFrom(config.get<string>("TRANSLATION_KEY_FILE"), config.get<string>("TRANSLATION_KEY")),
            timeoutMs: config.getOrThrow<number>("SERVICE_TIMEOUT_MS"),
        }, prisma);
    }

    /**
     * Asks for a translation, with the same body as the order.
     *
     * @param body - The request.
     */
    public async submit(body: Record<string, unknown>): Promise<void> {
        await this.call("submit", "POST", "/v1/translations", { body });
    }

    /**
     * Reads a translation with the state of each target language.
     *
     * @param uuid - Its `request.uuid`.
     * @returns The translation.
     */
    public async get(uuid: string): Promise<RemoteTranslation> {
        return (await this.call<RemoteTranslation>("get", "GET", `/v1/translations/${uuid}`)).body;
    }

    /**
     * Reads the result of one target language.
     *
     * @param uuid - Its `request.uuid`.
     * @param language - The target language.
     * @returns The result.
     */
    public async result(uuid: string, language: string): Promise<RemoteTargetResult> {
        return (await this.call<RemoteTargetResult>("result", "GET", `/v1/translations/${uuid}/targets/${language}/result`)).body;
    }

    /**
     * Cancels a translation.
     *
     * @param uuid - Its `request.uuid`.
     */
    public async cancel(uuid: string): Promise<void> {
        await this.call("cancel", "DELETE", `/v1/translations/${uuid}`, { accept: [404] });
    }
}
