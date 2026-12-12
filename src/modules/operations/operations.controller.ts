import { Controller, Get, Headers, Res } from "@nestjs/common";
import { PublicRoute, RequireScope } from "../auth/auth.decorators";
import { OperationsService } from "./operations.service";

interface ReplyLike {
    status(code: number): ReplyLike;
    header(name: string, value: string): ReplyLike;
    send(body: unknown): void;
}

/**
 * Queue, metrics and health.
 */
@Controller()
export class OperationsController {
    public constructor(private readonly operations: OperationsService) {}

    /**
     * The queue by type of job.
     *
     * @returns The counters.
     */
    @Get("v1/operations/queue")
    @RequireScope("operations:read")
    public async queue(): Promise<{ types: Record<string, unknown>[] }> {
        return await this.operations.queue();
    }

    /**
     * The figures of the last hour, in JSON or, with `Accept: text/plain`, in the
     * text format of Prometheus.
     *
     * @param accept - The `Accept` header.
     * @param reply - The reply.
     */
    @Get("v1/operations/metrics")
    @RequireScope("operations:read")
    public async metrics(@Headers("accept") accept: string | undefined, @Res() reply: ReplyLike): Promise<void> {
        if (accept?.includes("text/plain")) {
            reply.status(200).header("content-type", "text/plain; version=0.0.4").send(await this.operations.prometheus());

            return;
        }

        reply.status(200).header("content-type", "application/json").send(await this.operations.metrics());
    }

    /**
     * The process is up.
     *
     * @returns Always ok.
     */
    @Get("health/live")
    @PublicRoute()
    public live(): { status: "ok" } {
        return { status: "ok" };
    }

    /**
     * The process can serve: its database answers.
     *
     * @param reply - The reply.
     */
    @Get("health/ready")
    @PublicRoute()
    public async ready(@Res() reply: ReplyLike): Promise<void> {
        const database = await this.operations.databaseReady();

        reply.status(database ? 200 : 503).header("content-type", "application/json").send({ status: database ? "ok" : "unavailable", checks: { database: database ? "ok" : "unavailable" } });
    }
}
