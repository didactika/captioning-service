import type { z } from "zod";

/**
 * One concern of the environment: the variables it declares and, optionally,
 * values it composes from others before validation.
 */
export interface EnvironmentSection {
    /** The variables of the concern, each with its type, default and limits. */
    readonly shape: z.ZodRawShape;

    /**
     * Values composed from the given variables, merged before validation.
     *
     * @param given - The environment as given, without empty values.
     * @returns The composed values.
     */
    readonly derive?: (given: Record<string, unknown>) => Record<string, unknown>;

    /**
     * Rules that involve several variables of the concern.
     *
     * @param values - The validated values of every section of the runtime.
     * @returns The problems found, empty when there are none.
     */
    readonly check?: (values: Record<string, unknown>) => readonly string[];
}
