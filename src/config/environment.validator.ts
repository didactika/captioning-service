import RuntimeSchema from "./schemas/runtime.schema";
import type { RuntimeName } from "../types/config/runtime.types";

export type { RuntimeName } from "../types/config/runtime.types";

/**
 * Checks the environment of a process at start-up and fails at once, listing
 * every problem, when it is not usable.
 */
export default class EnvironmentValidator {
    /**
     * Validates the environment of a runtime.
     *
     * @param runtime - The runtime, or nothing for the test process.
     * @param source - The environment as given.
     * @returns The typed values.
     * @throws Error when a variable is missing or wrong, with every problem listed.
     */
    public static validate(runtime: RuntimeName | undefined, source: Record<string, unknown>): Record<string, unknown> {
        const given = EnvironmentValidator.withoutEmptyValues(source);
        const sections = RuntimeSchema.sectionsFor(runtime);
        const derived = sections.reduce((values, section) => ({ ...values, ...section.derive?.(given) }), {});
        const result = RuntimeSchema.for(runtime).safeParse({ ...given, ...derived });
        const problems = result.success
            ? sections.flatMap((section) => section.check?.(result.data) ?? [])
            : result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);

        if (problems.length > 0) {
            throw new Error(`The ${runtime ?? "full"} environment is not usable:\n${problems.map((problem) => `  ${problem}`).join("\n")}`);
        }

        return { ...given, ...result.data };
    }

    /**
     * Treats an empty variable as an absent one, so that a blank line in an
     * environment file falls back to the default instead of failing.
     *
     * @param source - The environment as given.
     * @returns The environment without empty values.
     */
    private static withoutEmptyValues(source: Record<string, unknown>): Record<string, unknown> {
        return Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ""));
    }
}
