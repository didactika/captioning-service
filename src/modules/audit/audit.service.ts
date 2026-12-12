import { Injectable, Logger, type OnApplicationShutdown } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";

/** One line of the audit log. */
export interface AuditEntry {
    /** Who: `key:<id>`, `token:<subject>` or `anonymous`. */
    readonly subject: string;
    /** What: the operation, `request_captioning` or `GET /v1/captionings/:uuid` for a refusal. */
    readonly action: string;
    /** On what: the kind of object, `item`… */
    readonly target: string;
    /** The `uuid` of the object, when there is one. */
    readonly targetUuid?: string | null;
    /** How it ended: `ok`, `unauthorized`, `forbidden`, `not_found`… */
    readonly result: string;
}

const FLUSH_SIZE = 100;

const FLUSH_INTERVAL_MS = 1000;

/**
 * Who did what through the API, and who was refused, without content and
 * without credentials. It replaces a log that copied whole rows: the object is
 * named by its `uuid` and read from its own table when needed.
 *
 * Lines are written in batches so that auditing never slows a request down.
 */
@Injectable()
export class AuditService implements OnApplicationShutdown {
    private readonly logger = new Logger(AuditService.name);

    private readonly pending: Prisma.AuditLogCreateManyInput[] = [];

    private timer: NodeJS.Timeout | null = null;

    public constructor(private readonly prisma: PrismaService) {}

    /**
     * Records a line.
     *
     * @param entry - The line.
     */
    public record(entry: AuditEntry): void {
        this.pending.push({
            subject: entry.subject.slice(0, 255),
            action: entry.action.slice(0, 80),
            target: entry.target.slice(0, 255),
            targetUuid: entry.targetUuid ?? null,
            result: entry.result.slice(0, 40),
        });

        if (this.pending.length >= FLUSH_SIZE) {
            void this.flush();
        } else if (!this.timer) {
            this.timer = setTimeout(() => void this.flush(), FLUSH_INTERVAL_MS);
            this.timer.unref();
        }
    }

    /**
     * Writes the lines still waiting.
     *
     * @returns Resolves once they are written.
     */
    public async flush(): Promise<void> {
        if (this.timer) clearTimeout(this.timer);

        this.timer = null;

        const rows = this.pending.splice(0);

        if (rows.length === 0) return;

        await this.prisma.auditLog.createMany({ data: rows }).catch((error: unknown) => {
            this.logger.warn(`Could not write ${rows.length} audit lines: ${error instanceof Error ? error.message : String(error)}`);
        });
    }

    /** Writes what is left before the process ends. */
    public async onApplicationShutdown(): Promise<void> {
        await this.flush();
    }
}
