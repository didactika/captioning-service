import { Logger, type LogLevel } from "@nestjs/common";

/**
 * What the logger shows, decided once per process before anything is logged.
 *
 * It has to run before `NestFactory`, which is before there is a
 * `ConfigService` to ask, so it reads the environment directly — the same
 * arrangement `RUNTIME_NAME` has, and the same reason the variable is declared
 * in the schema anyway: a variable nobody declares is a variable nobody checks.
 *
 * Nest shows every level by default, `debug` and `verbose` among them. In a
 * cluster that is a cost as well as a nuisance — every line is collected,
 * shipped and stored — and a consumer's debug lines are written once per
 * message.
 */
export default class LoggingConfig {
    /**
     * Applies the threshold this process is to log at.
     *
     * `SERVICE_LOG_LEVEL` decides when it is set. When it is not, the
     * environment decides for it: production is quiet and everywhere else is
     * not, so no deployment has to remember to silence debug and no developer
     * has to remember to switch it on.
     *
     * @param level - The threshold, or the environment's when omitted.
     * @param environment - Which environment this is, when no threshold is set.
     * @returns void
     */
    public static configure(
        level = process.env.SERVICE_LOG_LEVEL,
        environment = process.env.SERVICE_ENVIRONMENT,
    ): void {
        const asked = level?.trim().toUpperCase();
        const normalized = asked || this.defaultFor(environment);

        if (normalized === "NONE" || normalized === "SILENT" || normalized === "OFF") {
            Logger.overrideLogger(false);

            return;
        }

        Logger.overrideLogger(this.levelsFor(normalized));
    }

    /**
     * The threshold an environment gets when none is configured.
     *
     * @param environment - The value of `SERVICE_ENVIRONMENT`.
     * @returns The threshold name.
     */
    public static defaultFor(environment?: string): string {
        return environment?.trim().toLowerCase() === "production" ? "INFO" : "DEBUG";
    }

    /**
     * The Nest levels at or above a severity.
     *
     * @param level - Normalised threshold name.
     * @returns The levels that stay enabled.
     */
    public static levelsFor(level: string): LogLevel[] {
        switch (level) {
            case "ERROR":
                return ["error"];
            case "WARN":
            case "WARNING":
                return ["error", "warn"];
            case "DEBUG":
                return ["error", "warn", "log", "debug"];
            case "VERBOSE":
            case "TRACE":
                return ["error", "warn", "log", "debug", "verbose"];
            default:
                return ["error", "warn", "log"];
        }
    }
}
