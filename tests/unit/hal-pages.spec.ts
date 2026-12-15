import type { ConfigService } from "@nestjs/config";
import { describe, expect, it } from "vitest";
import { HalPages } from "../../src/shared/http/hal-pages";

describe("HAL pages", () => {
    const hal = new HalPages({ getOrThrow: () => "https://api.example.org/service/" } as unknown as ConfigService);
    const slice = { data: ["a", "b"], total: 5, page: 2, limit: 2, cursorMode: false, nextCursor: null };

    it("writes a page by number with its summary and every link, keeping the filters", () => {
        expect(hal.page(slice, "/v1/items?status=done&page=2&limit=2")).toEqual({
            data: ["a", "b"],
            pagination: { page: 2, limit: 2, total: 5, totalPages: 3, hasNext: true, hasPrev: true },
            _links: {
                self: { href: "https://api.example.org/service/v1/items?status=done&page=2&limit=2" },
                first: { href: "https://api.example.org/service/v1/items?status=done&page=1&limit=2" },
                last: { href: "https://api.example.org/service/v1/items?status=done&page=3&limit=2" },
                prev: { href: "https://api.example.org/service/v1/items?status=done&page=1&limit=2" },
                next: { href: "https://api.example.org/service/v1/items?status=done&page=3&limit=2" },
            },
        });
    });

    it("leaves out prev on the first page and next on the last one", () => {
        expect(Object.keys(hal.page({ ...slice, page: 1 }, "/v1/items")._links)).toEqual(["self", "first", "last", "next"]);
        expect(Object.keys(hal.page({ ...slice, page: 3 }, "/v1/items")._links)).toEqual(["self", "first", "last", "prev"]);
        expect(hal.page({ ...slice, data: [], total: 0, page: 1 }, "/v1/items")).toMatchObject({ pagination: { total: 0, totalPages: 0, hasNext: false, hasPrev: false }, _links: { last: { href: "https://api.example.org/service/v1/items?page=1&limit=2" } } });
    });

    it("writes a page by cursor with the next cursor and only self and next", () => {
        const page = hal.page({ ...slice, page: 1, cursorMode: true, nextCursor: "eyJ1dWlkIjoiMSJ9" }, "/v1/items?cursor=eyJ1dWlkIjoiMCJ9&limit=2");

        expect(page.pagination).toEqual({ page: 1, limit: 2, total: 5, totalPages: 3, hasNext: true, hasPrev: false, nextCursor: "eyJ1dWlkIjoiMSJ9" });
        expect(page._links).toEqual({
            self: { href: "https://api.example.org/service/v1/items?cursor=eyJ1dWlkIjoiMCJ9&limit=2" },
            next: { href: "https://api.example.org/service/v1/items?cursor=eyJ1dWlkIjoiMSJ9&limit=2" },
        });
        expect(hal.page({ ...slice, cursorMode: true, nextCursor: null }, "/v1/items?cursor=x")).toMatchObject({ pagination: { hasNext: false }, _links: { self: { href: "https://api.example.org/service/v1/items?cursor=x" } } });
    });
});
