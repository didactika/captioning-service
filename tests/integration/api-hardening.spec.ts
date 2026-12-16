import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { AuditService } from "../../src/modules/audit/audit.service";
import CursorUtils from "../../src/shared/utils/cursor.utils";
import { OpenApiContract } from "../support/contract";
import { createTestApplication, resetDatabase, writeKeys } from "../support/test-application";
import type { Json } from "../support/types/common.types";
import type { TestKey } from "../support/types/test-application.types";

const FILE = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";

describe("the HTTP API at its limits", () => {
    const contract = new OpenApiContract();
    let app: NestFastifyApplication;
    let writer: TestKey;
    let reader: TestKey;
    let other: TestKey;
    let auditor: TestKey;

    const json = (key: TestKey | null): Record<string, string> => ({ ...(key ? key.header : {}), "content-type": "application/json" });

    const post = async (key: TestKey | null, payload: string, headers: Record<string, string> = json(key)) => await app.inject({ method: "POST", url: "/v1/captionings", headers, payload });

    const problem = (response: { statusCode: number; headers: Record<string, unknown>; body: string }): Json => {
        expect(String(response.headers["content-type"])).toContain("application/problem+json");

        const body = JSON.parse(response.body) as Json;

        expect(contract.check({ method: "POST", route: "/v1/captionings", status: response.statusCode, contentType: "application/problem+json", body })).toEqual([]);

        return body;
    };

    beforeAll(async () => {
        process.env.BODY_LIMIT_BYTES = "4096";

        const keys = await writeKeys([
            { id: "writer", scopes: ["captionings:read", "captionings:write"] },
            { id: "reader", scopes: ["captionings:read"] },
            { id: "other", scopes: ["captionings:read", "captionings:write"] },
            { id: "auditor", scopes: ["captionings:read", "captionings:write", "captionings:read_all"] },
        ]);

        writer = keys.writer!;
        reader = keys.reader!;
        other = keys.other!;
        auditor = keys.auditor!;
        app = await createTestApplication();
    });

    afterAll(async () => {
        await app.close();
        delete process.env.BODY_LIMIT_BYTES;
    });

    beforeEach(async () => {
        await resetDatabase(app);
    });

    it("answers an anonymous request that carries a body with 401 before reading it", async () => {
        const anonymous = await post(null, "{not json");
        const unknownKey = await post(null, "{not json", { ...json(null), authorization: "Bearer svk_nobody.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" });
        const huge = await post(null, JSON.stringify({ file: { uuid: FILE }, padding: "a".repeat(10_000) }));

        expect([anonymous.statusCode, unknownKey.statusCode, huge.statusCode]).toEqual([401, 401, 401]);
        expect(problem(anonymous)).toMatchObject({ code: "unauthorized" });
        await app.get(AuditService).flush();
        expect(await app.get(PrismaService).auditLog.count({ where: { result: "unauthorized" } })).toBe(3);
    });

    it("refuses a body that is not JSON with 415 and one too large with 413, both documented", async () => {
        const text = await post(writer, "file", { ...writer.header, "content-type": "text/plain" });
        const large = await post(writer, JSON.stringify({ file: { uuid: FILE }, padding: "a".repeat(10_000) }));

        expect([text.statusCode, large.statusCode]).toEqual([415, 413]);
        expect(problem(text)).toMatchObject({ code: "unsupported_media_type", title: "Unsupported media type" });
        expect(problem(large)).toMatchObject({ code: "payload_too_large" });
    });

    it("takes an empty body with Content-Type: application/json as no body", async () => {
        const created = JSON.parse((await post(writer, JSON.stringify({ file: { uuid: FILE } }))).body) as Json;
        const canceled = await app.inject({ method: "DELETE", url: `/v1/captionings/${created.uuid}`, headers: json(writer) });
        const read = await app.inject({ method: "GET", url: `/v1/captionings/${created.uuid}`, headers: json(writer) });
        const empty = await post(writer, "");

        expect([canceled.statusCode, read.statusCode, empty.statusCode]).toEqual([202, 200, 400]);
        expect(problem(empty)).toMatchObject({ code: "invalid_request" });
    });

    it("refuses a reference with the NUL character instead of failing inside", async () => {
        const created = await post(writer, JSON.stringify({ request: { reference: "unit\u0000one" }, file: { uuid: FILE } }));
        const listed = await app.inject({ method: "GET", url: "/v1/captionings?reference=unit%00one", headers: writer.header });

        expect([created.statusCode, listed.statusCode]).toEqual([400, 400]);
        expect(problem(created)).toMatchObject({ code: "invalid_request", detail: "request.reference: must be text without NUL characters or broken UTF-16" });
        expect(await app.get(PrismaService).captioning.count()).toBe(0);
    });

    it("refuses broken UTF-16 in a reference, which would be stored changed", async () => {
        const created = await post(writer, '{"request":{"reference":"unit \\ud800 one"},"file":{"uuid":"0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e"}}');
        const listed = await app.inject({ method: "GET", url: "/v1/captionings?reference=%ED%A0%80", headers: writer.header });

        expect(created.statusCode).toBe(400);
        expect(problem(created)).toMatchObject({ detail: "request.reference: must be text without NUL characters or broken UTF-16" });
        expect(listed.statusCode).not.toBe(500);
    });

    it("answers one 201 to concurrent requests with one request.uuid, 200 to the same requester and 409 to another", async () => {
        const body = JSON.stringify({ request: { uuid: "6b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a12" }, file: { uuid: FILE } });
        const answers = await Promise.all([...Array.from({ length: 6 }, () => post(writer, body)), ...Array.from({ length: 3 }, () => post(other, body))]);
        const mine = answers.slice(0, 6).map((answer) => answer.statusCode).sort();
        const theirs = answers.slice(6).map((answer) => answer.statusCode);

        expect(mine).toEqual([200, 200, 200, 200, 200, 201]);
        expect(theirs).toEqual([409, 409, 409]);
        expect(JSON.parse(answers[6]!.body)).toMatchObject({ code: "request_uuid_taken" });
    });

    it("lets captionings:read_all read the captionings of others, but not take their request.uuid nor cancel them", async () => {
        const created = JSON.parse((await post(writer, JSON.stringify({ request: { uuid: "6b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a13" }, file: { uuid: FILE } }))).body) as Json;
        const read = await app.inject({ method: "GET", url: `/v1/captionings/${created.uuid}`, headers: auditor.header });
        const taken = await post(auditor, JSON.stringify({ request: { uuid: created.uuid }, file: { uuid: FILE } }));
        const canceled = await app.inject({ method: "DELETE", url: `/v1/captionings/${created.uuid}`, headers: auditor.header });

        expect([read.statusCode, taken.statusCode, canceled.statusCode]).toEqual([200, 409, 404]);
        expect((await app.get(PrismaService).captioning.findFirstOrThrow()).status).toBe("WAITING");
    });

    it("refuses the nil uuid as a file, which would hide the captioning from every list", async () => {
        const created = await post(writer, JSON.stringify({ file: { uuid: "00000000-0000-0000-0000-000000000000" } }));

        expect(created.statusCode).toBe(400);
        expect(problem(created)).toMatchObject({ detail: "file.uuid: must not be the nil uuid" });
    });

    it("answers 400, not 500, to a cursor whose position was not written by the service", async () => {
        const cursors = [
            CursorUtils.encode({ created_at: "not a date", uuid: FILE }),
            CursorUtils.encode({ created_at: "2026-12-11T09:00:00.000Z", uuid: "not a uuid" }),
            Buffer.from(JSON.stringify({ created_at: 1, uuid: 2 })).toString("base64url"),
        ];

        for (const cursor of cursors) {
            const response = await app.inject({ method: "GET", url: `/v1/captionings?cursor=${cursor}`, headers: writer.header });

            expect(response.statusCode).toBe(400);
            expect(JSON.parse(response.body)).toMatchObject({ code: "invalid_request", detail: "cursor is not valid." });
        }
    });

    it("reads page and limit as decimal digits only", async () => {
        for (const query of ["limit=0x10", "limit=1e1", "page=1.0", "limit=%2010", "page=-1"]) {
            const response = await app.inject({ method: "GET", url: `/v1/captionings?${query}`, headers: writer.header });

            expect(response.statusCode, query).toBe(400);
        }

        expect((await app.inject({ method: "GET", url: "/v1/captionings?page=2&limit=10", headers: writer.header })).statusCode).toBe(200);
    });

    it("checks the scope after the credential, and the body only of a known identity", async () => {
        const forbidden = await post(reader, JSON.stringify({ file: { uuid: FILE } }));

        expect(forbidden.statusCode).toBe(403);
        expect(problem(forbidden)).toMatchObject({ code: "insufficient_scope" });
    });

    it("keeps the health routes open without a credential", async () => {
        const live = await app.inject({ method: "GET", url: "/health/live", headers: { "content-type": "application/json" } });

        expect(live.statusCode).toBe(200);
    });
});
