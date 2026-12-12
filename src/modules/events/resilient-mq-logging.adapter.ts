import { Logger } from "@nestjs/common";
import * as resilientLogger from "@resilientmq/core/dist/logger/logger";
import type { LogLevel } from "@resilientmq/core";

/**
 * Routes ResilientMQ diagnostics through the configured Nest logger.
 *
 * The logger is imported from the library's build rather than its entry point:
 * what is replaced is the export the library's own internals call, and the
 * entry point only re-exports a getter onto it, so patching there would
 * compile, run, and silently log nothing.
 */
export default class ResilientMqLoggingAdapter {
    private static readonly logger = new Logger("ResilientMQ");
    private static configured = false;

    /**
     * Installs the adapter once for the current process.
     *
     * Nothing here is allowed to fail loudly. The adapter is a convenience —
     * it decides where the library's diagnostics are written, not whether the
     * service works — and the callers that install it are the consumer and the
     * publisher on their way up. Letting it throw meant a module namespace this
     * could not write to stopped the publisher from ever connecting, which is
     * an enormous consequence for a logging preference.
     *
     * It is marked configured first, so a failure is reported once and not
     * retried on every message. `log` is defined rather than assigned, because
     * a compiler that hands back a namespace of getters instead of the module
     * object makes a plain assignment fail silently. `isLogLevelEnabled` is
     * replaced too: a handful of call sites check it before calling `log`, and
     * this adapter decides nothing by level — it hands everything to the Nest
     * logger and lets the configured level decide.
     */
    public static configure(): void {
        if (this.configured) return;

        this.configured = true;

        try {
            Object.defineProperty(resilientLogger, "log", {
                configurable: true,
                writable: true,
                value: (level: LogLevel, message: string, ...details: unknown[]) =>
                    this.write(level, message, details),
            });

            Object.defineProperty(resilientLogger, "isLogLevelEnabled", {
                configurable: true,
                writable: true,
                value: () => true,
            });

            resilientLogger.setLogLevel("debug");
            resilientLogger.setLogTimestamps(false);
        } catch (error) {
            this.logger.warn(
                "ResilientMQ diagnostics could not be routed through this logger "
                + "and will be written to the console as the library writes them",
                error,
            );
        }
    }

    /**
     * Writes one library message at the corresponding Nest severity.
     *
     * A message RabbitMQ returned as unroutable is written as debug: the
     * library rejects such a publish with a plain `Error` that surfaces at
     * 'error', and whether a message is routed anywhere is recorded in the
     * library's own metrics, not this service's concern. This service only
     * consumes, so it is there for completeness.
     *
     * @param level - The library's level.
     * @param message - What it said.
     * @param details - What it passed alongside.
     */
    private static write(level: LogLevel, message: string, details: unknown[]): void {
        if (level === "error" && this.isUnroutablePublish(details)) {
            this.logger.debug(message, ...details);

            return;
        }

        if (level === "error") this.logger.error(message, ...details);
        else if (level === "warn") this.logger.warn(message, ...details);
        else if (level === "debug") this.logger.debug(message, ...details);
        else if (level === "info") this.logger.log(message, ...details);
    }

    /**
     * Whether an 'error'-level diagnostic is really just a message the broker
     * returned as unroutable, rather than a genuine failure.
     *
     * @param details - Whatever the library passed alongside the message —
     *                  the underlying `Error`, when there is one.
     * @returns True when one of them is the library's own unroutable error.
     */
    private static isUnroutablePublish(details: unknown[]): boolean {
        return details.some((detail) => detail instanceof Error && /unroutable/i.test(detail.message));
    }
}
