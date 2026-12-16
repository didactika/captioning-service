import EnvironmentValues from "./environment-values";
import type { EnvironmentSection } from "../../types/config/environment-section.types";

/**
 * The background worker: how often it looks for work, how many times a job is
 * tried, how many jobs run at once, how often the captionings past their
 * deadline are looked for and how long data is kept.
 */
export const WorkerEnvironmentSchema: EnvironmentSection = {
    shape: {
        WORKER_POLL_MIN_MS: EnvironmentValues.integer(500, 50),
        WORKER_POLL_MAX_MS: EnvironmentValues.integer(5000, 100),
        WORKER_MAX_ATTEMPTS: EnvironmentValues.integer(10, 1, 50),
        WORKER_CONCURRENCY: EnvironmentValues.integer(8, 1, 256),
        WORKER_PLAN_CONCURRENCY: EnvironmentValues.integer(2, 1, 64),
        SWEEP_INTERVAL_MS: EnvironmentValues.integer(60_000, 1000),
        RETENTION_INTERVAL_MS: EnvironmentValues.integer(3_600_000, 1000),
        RETENTION_FINISHED_JOB_DAYS: EnvironmentValues.integer(7, 1),
        RETENTION_FAILED_JOB_DAYS: EnvironmentValues.integer(30, 1),
        RETENTION_SERVICE_CALL_DAYS: EnvironmentValues.integer(30, 1),
        RETENTION_AUDIT_DAYS: EnvironmentValues.integer(365, 1),
        RETENTION_MESSAGE_DAYS: EnvironmentValues.integer(7, 1),
        RETENTION_METRIC_DAYS: EnvironmentValues.integer(30, 1),
        RETENTION_REQUEST_DAYS: EnvironmentValues.integer(30, 1),
        RETENTION_TOMBSTONE_DAYS: EnvironmentValues.integer(365, 1),
    },
};
