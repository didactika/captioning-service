import { Catch, HttpException, Logger, type ArgumentsHost, type ExceptionFilter } from "@nestjs/common";
import { ThrottlerException } from "@nestjs/throttler";
import { ZodError } from "zod";
import { ProblemError } from "./problem.error";
import type { ReplyLike } from "../../types/http/http.types";
import type { RequestLike } from "../../types/http/problem.types";

/**
 * Writes every error as `application/problem+json`: a known error with its own
 * status and code, a validation error as 400 with the first problem found, and
 * anything else as a 500 that says nothing about the inside.
 */
@Catch()
export class ProblemFilter implements ExceptionFilter {
    private readonly logger = new Logger(ProblemFilter.name);

    /**
     * @param baseUrl - The public address of the service; problem types live under it.
     */
    public constructor(private readonly baseUrl: string) {}

    /**
     * Answers the error.
     *
     * @param error - Whatever was thrown.
     * @param host - The request context.
     */
    public catch(error: unknown, host: ArgumentsHost): void {
        const reply = host.switchToHttp().getResponse<ReplyLike>();
        const request = host.switchToHttp().getRequest<RequestLike>();
        const problem = this.toProblem(error);

        if (problem.status >= 500) {
            this.logger.error(`${request.url ?? "?"}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
        }

        reply
            .status(problem.status)
            .header("content-type", "application/problem+json")
            .send({
                type: `${this.baseUrl}/problems/${problem.code.replaceAll("_", "-")}`,
                title: ProblemFilter.title(problem.status),
                status: problem.status,
                code: problem.code,
                ...(problem.detail ? { detail: problem.detail } : {}),
            });
    }

    /**
     * Turns what was thrown into a status, a code and a detail.
     *
     * @param error - Whatever was thrown.
     * @returns The problem.
     */
    private toProblem(error: unknown): { status: number; code: string; detail?: string } {
        if (error instanceof ProblemError) return { status: error.status, code: error.code, detail: error.detail };

        if (error instanceof ZodError) {
            const issue = error.issues[0];
            const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";

            return { status: 400, code: "invalid_request", detail: `${where}${issue?.message ?? "invalid"}` };
        }

        if (error instanceof ThrottlerException) return { status: 429, code: "rate_limited", detail: "Too many requests; try again later." };

        if (error instanceof HttpException) {
            const status = error.getStatus();
            const codes: Record<number, string> = { 400: "invalid_request", 401: "unauthorized", 403: "forbidden", 404: "not_found", 405: "method_not_allowed", 413: "payload_too_large", 415: "unsupported_media_type" };

            return { status, code: codes[status] ?? "http_error", detail: status < 500 ? error.message : undefined };
        }

        return { status: 500, code: "internal_error" };
    }

    /**
     * The usual title of a status.
     *
     * @param status - The HTTP status.
     * @returns The title.
     */
    private static title(status: number): string {
        const titles: Record<number, string> = {
            400: "Invalid request",
            401: "Unauthorized",
            403: "Forbidden",
            404: "Not found",
            409: "Conflict",
            410: "Gone",
            405: "Method not allowed",
            412: "Precondition failed",
            413: "Payload too large",
            415: "Unsupported media type",
            422: "Unprocessable request",
            429: "Too many requests",
            501: "Not supported",
            502: "Bad gateway",
            503: "Unavailable",
        };

        return titles[status] ?? (status >= 500 ? "Internal error" : "Error");
    }
}
