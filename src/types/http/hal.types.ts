/** A link of a HAL answer. */
export interface HalLink {
    /** The absolute address. */
    readonly href: string;
}

/** The summary of a page, as `@didactika/prisma-autoread` writes it. */
export interface HalPagination {
    /** The page, from 1; 1 when the page was asked by cursor. */
    readonly page: number;
    /** The size of the page. */
    readonly limit: number;
    /** How many items the whole list has. */
    readonly total: number;
    /** How many pages of `limit` items the list has. */
    readonly totalPages: number;
    /** Whether a next page exists. */
    readonly hasNext: boolean;
    /** Whether a previous page exists. */
    readonly hasPrev: boolean;
    /** The cursor of the next page, when the page was asked by cursor and one follows. */
    readonly nextCursor?: string;
}

/** One page of a list in HAL: the items, the summary and the links to move through the list. */
export interface HalPage<T> {
    /** The items of the page. */
    readonly data: T[];
    /** The summary of the page. */
    readonly pagination: HalPagination;
    /** `self`, `first`, `last`, `prev` and `next` by page; `self` and `next` by cursor. */
    readonly _links: Record<string, HalLink>;
}

/** One page of a list as a service reads it, before it becomes HAL. */
export interface PageSlice<T> {
    /** The items of the page. */
    readonly data: T[];
    /** How many items the whole list has. */
    readonly total: number;
    /** The page, from 1. */
    readonly page: number;
    /** The size of the page. */
    readonly limit: number;
    /** Whether the page was asked by cursor. */
    readonly cursorMode: boolean;
    /** The cursor of the next page, by cursor; null on the last page or by page. */
    readonly nextCursor: string | null;
}
