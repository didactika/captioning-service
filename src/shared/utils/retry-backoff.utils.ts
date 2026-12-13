/**
 * How long to wait before trying failed work again.
 *
 * Two things matter, and the second is the one that is easy to miss.
 *
 * Exponential, so something that is down is asked less and less often instead of
 * being hammered while it recovers.
 *
 * With jitter, because failures arrive in batches: a source that goes down takes
 * every process in flight with it, and without jitter they all wake at the same
 * instant and hit it together — the same stampede that knocked it over, repeated
 * on a timer.
 */
export default class RetryBackoffUtils {
    /** Wait after the first failed attempt. */
    private static readonly BASE_DELAY_MS = 2_000;

    /** Ceiling the exponential growth stops at. */
    private static readonly MAX_DELAY_MS = 15 * 60 * 1000;

    /**
     * Works out how long to wait after a failed attempt.
     *
     * @param attempt - Which attempt just failed, counting from one.
     * @returns Delay in milliseconds, jittered.
     */
    public static delayMs(attempt: number): number {
        const exponential = Math.min(
            this.MAX_DELAY_MS,
            this.BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1),
        );

        return Math.floor(Math.random() * exponential);
    }

    /**
     * The instant an attempt becomes due.
     *
     * @param attempt - Which attempt just failed, counting from one.
     * @param from - When the failure happened. Now by default.
     * @returns The instant, ready to be written to `availableAt`.
     */
    public static nextAttemptAt(attempt: number, from: Date = new Date()): Date {
        return new Date(from.getTime() + this.delayMs(attempt));
    }
}
