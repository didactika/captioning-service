import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { HalLink, HalPage, PageSlice } from "../../types/http/hal.types";

/** A host the relative address of a request is read against; never part of an answer. */
const PLACEHOLDER_ORIGIN = "http://service.invalid";

/**
 * Writes the pages of a list in HAL, as `@didactika/prisma-autoread` does:
 * `data`, `pagination` and `_links`. By page, the links are `self`, `first`,
 * `last`, `prev` and `next`; by cursor, `self` and `next`, which disappears
 * on the last page. Links are absolute, under `PUBLIC_BASE_URL`, and keep the
 * filters of the request.
 */
@Injectable()
export class HalPages {
    private readonly base: string;

    public constructor(config: ConfigService) {
        this.base = config.getOrThrow<string>("PUBLIC_BASE_URL").replace(/\/+$/, "");
    }

    /**
     * One page in HAL.
     *
     * @param slice - The page as the service read it.
     * @param url - The address of the request, relative to the service.
     * @returns The page.
     */
    public page<T>(slice: PageSlice<T>, url: string): HalPage<T> {
        const { data, total, page, limit, cursorMode, nextCursor } = slice;
        const totalPages = Math.ceil(total / limit) || 0;
        const link = (params: Record<string, string>): HalLink => ({ href: this.href(url, params) });

        if (cursorMode) {
            return {
                data,
                pagination: { page, limit, total, totalPages, hasNext: nextCursor !== null, hasPrev: false, ...(nextCursor !== null ? { nextCursor } : {}) },
                _links: { self: { href: `${this.base}${url}` }, ...(nextCursor !== null ? { next: link({ cursor: nextCursor, limit: String(limit) }) } : {}) },
            };
        }

        const at = (number: number): HalLink => link({ page: String(number), limit: String(limit) });

        return {
            data,
            pagination: { page, limit, total, totalPages, hasNext: page < totalPages, hasPrev: page > 1 },
            _links: {
                self: at(page),
                first: at(1),
                last: at(Math.max(totalPages, 1)),
                ...(page > 1 ? { prev: at(Math.min(page - 1, Math.max(totalPages, 1))) } : {}),
                ...(page < totalPages ? { next: at(page + 1) } : {}),
            },
        };
    }

    /**
     * The address of the same list with other paging parameters.
     *
     * @param url - The address of the request, relative to the service.
     * @param params - The paging parameters of the link.
     * @returns The absolute address.
     */
    private href(url: string, params: Record<string, string>): string {
        const parsed = new URL(url, PLACEHOLDER_ORIGIN);

        for (const name of ["page", "cursor", "limit"]) parsed.searchParams.delete(name);
        for (const [name, value] of Object.entries(params)) parsed.searchParams.set(name, value);

        return `${this.base}${parsed.pathname}?${parsed.searchParams.toString()}`;
    }
}
