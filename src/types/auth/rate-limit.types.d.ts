/** The requests of one tracker in the current window of the request limiter. */
export interface RateWindow {
    /** Requests counted in the window. */
    count: number;
    /** When the window ends, in milliseconds since the epoch. */
    resetAt: number;
}
