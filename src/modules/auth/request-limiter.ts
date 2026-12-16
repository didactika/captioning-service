import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { RequestLike } from "../../types/auth/auth.types";
import type { RateWindow } from "../../types/auth/rate-limit.types";

/** The length of a window. */
const WINDOW_MS = 60_000;

/**
 * Counts requests per tracker in windows of one minute and tells when one has
 * gone past `RATE_LIMIT_PER_MINUTE`. The API counts the requests of an
 * identity by its subject, once the credential is checked, and the failed
 * authentications of an address by the address, so that callers behind one
 * address do not share a budget and nobody can try credentials without end.
 * The counts live in the process: each replica of the API limits on its own.
 */
@Injectable()
export class RequestLimiter {
    private readonly windows = new Map<string, RateWindow>();

    private readonly limit: number;

    private prunedAt = 0;

    public constructor(config: ConfigService) {
        this.limit = config.getOrThrow<number>("RATE_LIMIT_PER_MINUTE");
    }

    /**
     * The tracker of the failed authentications of a request: its address.
     *
     * @param request - The request.
     * @returns The tracker.
     */
    public static addressOf(request: Pick<RequestLike, "ip">): string {
        return `address:${request.ip ?? "unknown"}`;
    }

    /**
     * Whether a tracker has used up its window, without counting a request.
     *
     * @param tracker - Who is counted.
     * @param now - The time, in milliseconds since the epoch.
     * @returns Whether it has.
     */
    public exceeded(tracker: string, now = Date.now()): boolean {
        const window = this.windows.get(tracker);

        return window !== undefined && window.resetAt > now && window.count >= this.limit;
    }

    /**
     * Counts a request of a tracker.
     *
     * @param tracker - Who is counted.
     * @param now - The time, in milliseconds since the epoch.
     * @returns Whether the request is within the limit.
     */
    public hit(tracker: string, now = Date.now()): boolean {
        this.prune(now);

        const current = this.windows.get(tracker);
        const window = current && current.resetAt > now ? current : { count: 0, resetAt: now + WINDOW_MS };

        window.count += 1;
        this.windows.set(tracker, window);

        return window.count <= this.limit;
    }

    /**
     * Forgets the windows that ended, at most once a window.
     *
     * @param now - The time, in milliseconds since the epoch.
     */
    private prune(now: number): void {
        if (now - this.prunedAt < WINDOW_MS) return;

        this.prunedAt = now;

        for (const [tracker, window] of this.windows) if (window.resetAt <= now) this.windows.delete(tracker);
    }
}
