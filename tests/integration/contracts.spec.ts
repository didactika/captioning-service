import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { ContractDocuments } from "../../src/modules/contracts/contract-documents";
import { ConfigService } from "@nestjs/config";
import { createTestApplication, writeKeys } from "../support/test-application";
import type { TestKey } from "../support/types/test-application.types";

describe("the contracts served by the service", () => {
    let app: NestFastifyApplication;
    let keys: Record<string, TestKey>;

    beforeAll(async () => {
        keys = await writeKeys([{ id: "reader", scopes: ["captionings:read"] }, { id: "other", scopes: ["operations:read"] }]);
        app = await createTestApplication();
    });

    afterAll(async () => {
        await app.close();
    });

    const get = async (url: string, key: TestKey | null) => await app.inject({ method: "GET", url, headers: key ? key.header : {} });

    it("serves the OpenAPI document kept in the repository, with this deployment as its server", async () => {
        const kept = parse(readFileSync("docs/api/openapi.yaml", "utf8")) as { info: unknown; paths: Record<string, unknown> };
        const json = await get("/v1/openapi.json", keys.reader!);
        const yaml = await get("/v1/openapi.yaml", keys.reader!);
        const served = JSON.parse(json.body) as { openapi: string; info: unknown; servers: unknown; paths: Record<string, unknown> };

        expect(json.statusCode).toBe(200);
        expect(json.headers["content-type"]).toContain("application/json");
        expect(served.openapi).toBe("3.1.0");
        expect(served.info).toEqual(kept.info);
        expect(Object.keys(served.paths)).toEqual(Object.keys(kept.paths));
        expect(served.servers).toEqual([{ url: process.env.PUBLIC_BASE_URL, description: "This deployment" }]);
        expect(yaml.statusCode).toBe(200);
        expect(yaml.headers["content-type"]).toContain("application/yaml");
        expect(parse(yaml.body)).toEqual(served);
    });

    it("serves the AsyncAPI document kept in the repository", async () => {
        const kept = parse(readFileSync("docs/api/asyncapi.yaml", "utf8")) as Record<string, unknown>;
        const json = await get("/v1/asyncapi.json", keys.reader!);
        const yaml = await get("/v1/asyncapi.yaml", keys.reader!);

        expect(json.statusCode).toBe(200);
        expect(JSON.parse(json.body)).toEqual(kept);
        expect(yaml.headers["content-type"]).toContain("application/yaml");
        expect(parse(yaml.body)).toEqual(kept);
    });

    it("asks for a credential that may read", async () => {
        for (const url of ["/v1/openapi.json", "/v1/openapi.yaml", "/v1/asyncapi.json", "/v1/asyncapi.yaml"]) {
            expect((await get(url, null)).statusCode, url).toBe(401);
            expect((await get(url, keys.other!)).statusCode, url).toBe(403);
        }
    });

    it("answers 404 when the deployment does not carry the documents", async () => {
        const documents = new ContractDocuments(new ConfigService({ CONTRACTS_DIR: "tests/no-such-directory", PUBLIC_BASE_URL: "https://service.example.org" }));

        await expect(documents.document("openapi")).rejects.toMatchObject({ status: 404 });
        await expect(documents.yaml("asyncapi")).rejects.toMatchObject({ status: 404 });
    });
});
