import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../../database/prisma.service";
import { HttpJsonClient } from "./http-json.client";
import type { RemoteTargetResult, RemoteTranslation } from "../../types/clients/translation.types";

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
            key: config.get<string>("SERVICES_TRANSPORT") !== "bus" ? HttpJsonClient.keyFrom(config.get<string>("TRANSLATION_KEY_FILE"), config.get<string>("TRANSLATION_KEY")) : "",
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
