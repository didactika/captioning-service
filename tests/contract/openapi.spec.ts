import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { OpenApiContract } from "../support/contract";
import type { RecordedAnswer } from "../support/types/contract.types";
import { createTestApplication, resetDatabase, writeKeys } from "../support/test-application";
import RequestUuids from "../../src/modules/captionings/request-uuids";
import type { TestKey } from "../support/types/test-application.types";

describe("the OpenAPI contract", () => {
    const contract = new OpenApiContract();
    const answers: RecordedAnswer[] = [];
    let app: NestFastifyApplication;
    let admin: TestKey;
    let reader: TestKey;
    let stranger: TestKey;

    beforeAll(async () => {
        const keys = await writeKeys([{ id: "admin" }, { id: "reader", scopes: ["captionings:read"] }, { id: "stranger", scopes: ["captionings:read", "captionings:write"] }]);

        admin = keys.admin!;
        reader = keys.reader!;
        stranger = keys.stranger!;
        app = await createTestApplication();
        await resetDatabase(app);
    });

    afterAll(async () => {
        await app.close();
    });

    const call = async (method: "GET" | "POST" | "DELETE", url: string, route: string, key: TestKey | null, body?: unknown): Promise<RecordedAnswer> => {
        const response = await app.inject({ method, url, headers: { ...(key ? key.header : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, payload: body === undefined ? undefined : JSON.stringify(body) });
        const contentType = String(response.headers["content-type"] ?? "");
        const answer = { method, route, status: response.statusCode, contentType, body: contentType.includes("json") && response.body ? JSON.parse(response.body) : response.body };

        answers.push(answer);

        return answer;
    };

    it("answers every operation as the contract describes", async () => {
        const list = "/v1/captionings";
        const one = "/v1/captionings/{uuid}";
        const body = { request: { uuid: "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", reference: "course-2026/unit-01" }, file: { uuid: "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, target_languages: ["en"] };

        await call("GET", "/health/live", "/health/live", null);
        await call("GET", "/health/ready", "/health/ready", null);
        await call("GET", list, list, null);
        await call("POST", list, list, reader, body);
        await call("POST", list, list, admin, { file: {} });
        await call("POST", list, list, admin, { file: body.file, target_languages: Array.from({ length: 21 }, (_, index) => `x${String.fromCharCode(97 + index)}`) });

        const created = await call("POST", list, list, admin, body);
        const uuid = (created.body as { uuid: string }).uuid;

        await call("POST", list, list, admin, body);
        await call("POST", list, list, stranger, body);
        await call("GET", `${list}?limit=10&status=waiting&reference=course-2026%2Funit-01&file_uuid=${body.file.uuid}`, list, admin);
        await call("GET", `${list}?page=1&limit=1`, list, admin);
        await call("GET", `${list}?cursor=eyJjcmVhdGVkX2F0IjoiMjA5OS0wMS0wMVQwMDowMDowMC4wMDBaIiwidXVpZCI6ImZmZmZmZmZmLWZmZmYtNGZmZi04ZmZmLWZmZmZmZmZmZmZmZiJ9&limit=1`, list, admin);
        await call("GET", `${list}?page=1&cursor=x`, list, admin);
        await call("GET", `/v1/captionings/${uuid}`, one, reader);
        await call("GET", "/v1/captionings/00000000-0000-4000-8000-000000000000", one, admin);
        await call("DELETE", `/v1/captionings/${uuid}`, one, admin);
        await call("DELETE", "/v1/captionings/00000000-0000-4000-8000-000000000000", one, admin);
        const inReview = async (): Promise<string> => {
            const captioning = randomUUID();

            await app.get(PrismaService).captioning.create({
                data: {
                    uuid: captioning,
                    source: "api",
                    owner: "admin",
                    fileUuid: randomUUID(),
                    targets: [],
                    status: "NEEDS_REVIEW",
                    waitingOn: "captioning.review",
                    language: "es",
                    review: [{ stage: "transcription", language: "es", start_ms: 12_000, end_ms: 24_000, reason: "repetition" }],
                    history: [],
                    tracks: { create: [{ language: "es", uuid: RequestUuids.language(captioning, "es"), kind: "original", status: "HELD", content: "WEBVTT\n" }] },
                },
            });

            return captioning;
        };

        for (const decision of ["approve", "retranscribe", "reject"]) {
            const route = `/v1/captionings/{uuid}/${decision}`;
            const reviewed = await inReview();

            await call("POST", `/v1/captionings/${reviewed}/${decision}`, route, reader);
            await call("POST", `/v1/captionings/${reviewed}/${decision}`, route, admin);
            await call("POST", `/v1/captionings/${reviewed}/${decision}`, route, admin);
            await call("POST", "/v1/captionings/00000000-0000-4000-8000-000000000000/" + decision, route, admin);
        }

        await call("POST", `/v1/captionings/${await inReview()}/retranscribe`, "/v1/captionings/{uuid}/retranscribe", admin, { transcript_mode: "clean", region_max_seconds: 30 });
        await call("POST", `/v1/captionings/${await inReview()}/retranscribe`, "/v1/captionings/{uuid}/retranscribe", admin, { transcript_mode: "tidy" });

        const languageRoute = "/v1/captionings/{uuid}/languages/{language}";
        const failed = randomUUID();

        await app.get(PrismaService).captioning.create({
            data: {
                uuid: failed,
                reference: "campaign:2026-spring:unit-01",
                source: "api",
                owner: "admin",
                fileUuid: randomUUID(),
                targets: ["en", "pt"],
                status: "COMPLETED",
                language: "es",
                translationUuid: randomUUID(),
                history: [],
                tracks: {
                    create: [
                        { language: "es", uuid: RequestUuids.language(failed, "es"), kind: "original", status: "STORED", key: "es-auto", content: "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHola.\n" },
                        { language: "pt", uuid: RequestUuids.language(failed, "pt"), kind: "translated", status: "FAILED", failure: { stage: "translation", reason_code: "translation_engine_unavailable", message: "The translation into this language failed.", retryable: false, cause: "track" } },
                        { language: "en", uuid: RequestUuids.language(failed, "en"), kind: "translated", status: "STORED", key: "en-auto" },
                    ],
                },
            },
        });

        await call("GET", `${list}?reference_prefix=campaign%3A2026-spring%3A&language=pt&language_status=failed`, list, admin);
        await call("GET", `/v1/captionings/${failed}/languages/pt`, languageRoute, admin);
        await call("GET", `/v1/captionings/${failed}/languages/de`, languageRoute, admin);
        await call("GET", `/v1/captionings/${failed}/languages/pt`, languageRoute, null);
        await call("GET", `/v1/captionings/${failed}/languages/es/content`, `${languageRoute}/content`, admin);
        await call("GET", `/v1/captionings/${failed}/languages/en/content`, `${languageRoute}/content`, admin);
        await call("GET", `/v1/captionings/${failed}/languages/es/content`, `${languageRoute}/content`, stranger);
        await call("POST", `/v1/captionings/${failed}/languages/en/retry`, `${languageRoute}/retry`, admin);
        await call("POST", `/v1/captionings/${failed}/languages/de/retry`, `${languageRoute}/retry`, admin);
        await call("POST", `/v1/captionings/${failed}/languages/pt/retry`, `${languageRoute}/retry`, reader);
        await call("POST", `/v1/captionings/${failed}/languages/pt/retry`, `${languageRoute}/retry`, admin);

        for (const document of ["openapi.json", "openapi.yaml", "asyncapi.json", "asyncapi.yaml"]) {
            await call("GET", `/v1/${document}`, `/v1/${document}`, reader);
            await call("GET", `/v1/${document}`, `/v1/${document}`, null);
        }

        await call("GET", "/v1/operations/queue", "/v1/operations/queue", admin);
        await call("GET", "/v1/operations/metrics", "/v1/operations/metrics", admin);

        expect(answers.flatMap((answer) => contract.check(answer))).toEqual([]);
    });

    it("has every route of the service and no route the service lacks", () => {
        const served = new Set(answers.map((answer) => `${answer.method} ${answer.route}`));
        const declared = contract.operations();

        expect(declared.filter((operation) => !served.has(operation))).toEqual([]);
        expect([...served].filter((operation) => !declared.includes(operation))).toEqual([]);
    });
});
