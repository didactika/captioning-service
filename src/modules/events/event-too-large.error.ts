/**
 * A message would be larger than `EVENT_MAX_BYTES`, the largest the broker and
 * the receivers take, so it is not written. Sending it again gives the same
 * size: whoever sends it ends the work it was for instead of trying again.
 */
export class EventTooLargeError extends Error {
    /**
     * @param type - The type of the message.
     * @param size - Its size in bytes.
     * @param limit - The largest size written.
     */
    public constructor(
        public readonly type: string,
        public readonly size: number,
        public readonly limit: number,
    ) {
        super(`The event ${type} takes ${size} bytes, over EVENT_MAX_BYTES (${limit})`);
        this.name = "EventTooLargeError";
    }
}
