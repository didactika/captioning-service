import { z } from "zod";

/**
 * Value types shared by the schemas of the environment.
 *
 * Every variable arrives as text; these turn it into what the code reads and
 * reject what cannot be turned.
 */
export default class EnvironmentValues {
    /**
     * A whole number within limits.
     *
     * @param fallback - The value when the variable is not set.
     * @param min - The smallest value accepted.
     * @param max - The largest value accepted.
     * @returns The schema.
     */
    public static integer(fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): z.ZodType<number> {
        return z.coerce.number().int().min(min).max(max).default(fallback);
    }

    /**
     * A yes or no written as `true` or `false`.
     *
     * @param fallback - The value when the variable is not set.
     * @returns The schema.
     */
    public static flag(fallback: boolean): z.ZodType<boolean> {
        return z
            .enum(["true", "false"])
            .default(fallback ? "true" : "false")
            .transform((value) => value === "true");
    }

    /**
     * A list written as comma-separated values, without blanks.
     *
     * @param fallback - The list when the variable is not set.
     * @returns The schema.
     */
    public static list(fallback: readonly string[] = []): z.ZodType<string[]> {
        return z
            .string()
            .default(fallback.join(","))
            .transform((value) => value.split(",").map((item) => item.trim()).filter((item) => item.length > 0));
    }

    /**
     * A name usable in a routing key, a queue or a path: lowercase letters,
     * digits, dots, dashes and underscores.
     *
     * @param fallback - The value when the variable is not set.
     * @returns The schema.
     */
    public static name(fallback: string): z.ZodType<string> {
        return z.string().regex(/^[a-z0-9][a-z0-9._-]*$/, "use lowercase letters, digits, dots, dashes and underscores").default(fallback);
    }

    /**
     * A name like {@link EnvironmentValues.name} that may be left unset, for a
     * value whose default depends on another variable.
     *
     * @returns The schema.
     */
    public static optionalName(): z.ZodType<string | undefined> {
        return z.string().regex(/^[a-z0-9][a-z0-9._-]*$/, "use lowercase letters, digits, dots, dashes and underscores").optional();
    }
}
