import EnvironmentValues from "./environment-values";
import type { EnvironmentSection } from "../../types/config/environment-section.types";

/**
 * How long the mark of a record deleted from a mirror is kept: long enough
 * for an older event of the record that arrives after its deletion (seconds
 * in practice) to find it, and short enough that the marks do not pile up.
 */
export const MirrorEnvironmentSchema: EnvironmentSection = {
    shape: {
        DELETED_RECORD_RETENTION_MS: EnvironmentValues.integer(86_400_000, 60_000),
    },
};
