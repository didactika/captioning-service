import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OpenApiContract } from "../support/contract";
import { createTestApplication, writeKeys } from "../support/test-application";
import type { TestKey } from "../support/types/test-application.types";

describe("the limits of requests", () => {
    const contract = new OpenApiContract();
    let app: NestFastifyApplication;
    let keys: Record<string, TestKey>;

    const call = async (address: string, headers: Record<string, string> = {}, url = "/v1/captionings") => {
        const response = await app.inject({ method: "GET", url, remoteAddress: address, headers });

        return { status: response.statusCode, type: String(response.headers["content-type"] ?? ""), body: JSON.parse(response.body) as Record<string, unknown> };
    };
    const statuses = async (times: number, address: string, headers: Record<string, string> = {}, url?: string) => {
        const answers: number[] = [];

        for (let index = 0; index < times; index++) answers.push((await call(address, headers, url)).status);

        return answers;
    };

    beforeAll(async () => {
        process.env.RATE_LIMIT_PER_MINUTE = "3";
        keys = await writeKeys([{ id: "first" }, { id: "second" }, { id: "third" }]);
        app = await createTestApplication();
    });

    afterAll(async () => {
        await app.close();
        process.env.RATE_LIMIT_PER_MINUTE = "100000";
    });

    it("counts each identity apart, also when several call from one address", async () => {
        expect(await statuses(4, "192.0.2.10", keys.first!.header)).toEqual([200, 200, 200, 429]);
        expect(await statuses(3, "192.0.2.10", keys.second!.header)).toEqual([200, 200, 200]);
    });

    it("counts the failed authentications of an address, and then refuses it before checking any credential", async () => {
        const wrong = { authorization: `Bearer svk_first.${"A".repeat(43)}` };
        const first = await call("192.0.2.20", wrong);

        expect(await statuses(2, "192.0.2.20", wrong)).toEqual([401, 401]);
        expect([first.status, (await call("192.0.2.20", wrong)).status]).toEqual([401, 429]);
        expect((await call("192.0.2.20", keys.third!.header)).status).toBe(429);
        expect((await call("192.0.2.21", keys.third!.header)).status).toBe(200);
    });

    it("answers 429 as the problem the contract lists, and never limits the health checks", async () => {
        const anonymous = await call("192.0.2.30");

        for (let index = 0; index < 3; index++) await call("192.0.2.30");

        const limited = await call("192.0.2.30");

        expect(anonymous.status).toBe(401);
        expect([limited.status, limited.body.code]).toEqual([429, "rate_limited"]);
        expect(contract.check({ method: "GET", route: "/v1/captionings", status: limited.status, contentType: limited.type, body: limited.body })).toEqual([]);
        expect(await statuses(5, "192.0.2.30", {}, "/health/live")).toEqual([200, 200, 200, 200, 200]);
    });

    it("counts the failed authentications of a request with a body, refused before its body is read", async () => {
        const body = async () => (await app.inject({ method: "POST", url: "/v1/captionings", remoteAddress: "192.0.2.40", headers: { "content-type": "application/json" }, payload: "{}" })).statusCode;

        expect([await body(), await body(), await body(), await body()]).toEqual([401, 401, 401, 429]);
        expect((await call("192.0.2.40", keys.third!.header)).status).toBe(429);
    });
});
