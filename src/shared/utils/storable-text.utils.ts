/** Half of a surrogate pair: broken UTF-16, which PostgreSQL refuses to store in JSON. */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

/** The same, to replace every one. */
const LONE_SURROGATES = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** What a character that cannot be stored becomes. */
const REPLACEMENT_CHARACTER = "�";

/**
 * Text PostgreSQL can store as it is: it refuses the NUL character in text
 * and in JSON, and broken UTF-16 in JSON. JSON can carry both (`\u0000`,
 * `\ud800`), so a body that follows its schema can still make every statement
 * that stores it fail.
 */
export default class StorableText {
    /**
     * Whether a text can be stored as it came.
     *
     * @param value - The text.
     * @returns Whether it can.
     */
    public static is(value: string): boolean {
        return !value.includes("\u0000") && !LONE_SURROGATE.test(value);
    }

    /**
     * Whether every text inside a value, keys included, can be stored as it came.
     *
     * @param value - Any JSON value.
     * @returns Whether it can.
     */
    public static within(value: unknown): boolean {
        if (typeof value === "string") return StorableText.is(value);
        if (Array.isArray(value)) return value.every((item) => StorableText.within(item));
        if (value !== null && typeof value === "object") return Object.entries(value).every(([key, item]) => StorableText.is(key) && StorableText.within(item));

        return true;
    }

    /**
     * A copy of a value whose texts can be stored: every NUL character and every
     * half of a surrogate pair is written as U+FFFD. Only for a copy kept as a
     * record, never for what the service works with.
     *
     * @param value - Any JSON value.
     * @returns The copy.
     */
    public static cleaned<T>(value: T): T {
        if (typeof value === "string") return (StorableText.is(value) ? value : value.replaceAll("\u0000", REPLACEMENT_CHARACTER).replace(LONE_SURROGATES, REPLACEMENT_CHARACTER)) as T;
        if (Array.isArray(value)) return value.map((item: unknown) => StorableText.cleaned(item)) as T;
        if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [StorableText.cleaned(key), StorableText.cleaned(item)])) as T;

        return value;
    }
}
