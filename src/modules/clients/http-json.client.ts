import { Logger } from "@nestjs/common";
import { JobWebServiceStatus, type Prisma } from "@prisma/client";
import { readFileSync } from "node:fs";
import { PrismaService } from "../../database/prisma.service";
import { ServiceError, type ServiceErrorKind } from "./service.error";

/** An answer of another service. */
export interface HttpAnswer<T> {
    readonly status: number;
    readonly body: T;
    readonly headers: Headers;
}

/** How to reach another service. */
export interface ServiceEndpoint {
    /** The name used in the logs and in `webservice_log`. */
    readonly name: string;
    readonly baseUrl: string;
    readonly key: string;
    readonly timeoutMs: number;
}

/**
 * Calls the HTTP API of another service with its key, writes every call to
 * `operations.webservice_log` with its duration and result, and turns every
 * answer that is not a success into a {@link ServiceError}.
 */
export abstract class HttpJsonClient {
    protected readonly logger: Logger;

    protected constructor(
        protected readonly endpoint: ServiceEndpoint,
        private readonly prisma: PrismaService,
    ) {
        this.logger = new Logger(`${endpoint.name}-client`);
    }

    /**
     * Reads a key from a file when one is given, otherwise from a value.
     *
     * @param file - The file of the key, if any.
     * @param value - The key itself, if any.
     * @returns The key, trimmed, or an empty text.
     */
    protected static keyFrom(file: string | undefined, value: string | undefined): string {
        return (file ? readFileSync(file, "utf8") : value ?? "").trim();
    }

    /**
     * Calls the service.
     *
     * @param operation - The name of the operation, for the logs.
     * @param method - The HTTP method.
     * @param path - The path, from the base address.
     * @param options - The body, extra headers and the statuses that are not errors.
     * @returns The answer.
     * @throws ServiceError when the answer is not a success.
     */
    protected async call<T>(operation: string, method: string, path: string, options: { body?: unknown; headers?: Record<string, string>; accept?: readonly number[] } = {}): Promise<HttpAnswer<T>> {
        const started = Date.now();
        const url = new URL(path.replace(/^\//, ""), this.endpoint.baseUrl.endsWith("/") ? this.endpoint.baseUrl : `${this.endpoint.baseUrl}/`);
        let response: Response;

        try {
            response = await fetch(url, {
                method,
                headers: {
                    authorization: `Bearer ${this.endpoint.key}`,
                    accept: "application/json",
                    ...(options.body === undefined ? {} : { "content-type": "application/json" }),
                    ...options.headers,
                },
                ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
                signal: AbortSignal.timeout(this.endpoint.timeoutMs),
            });
        } catch (error) {
            this.log(operation, path, JobWebServiceStatus.failed, started, { kind: "unavailable" });

            throw new ServiceError(this.endpoint.name, "unavailable", 0, "unreachable", error instanceof Error ? error.message : String(error));
        }

        const text = await response.text();
        const body = HttpJsonClient.parse(text);

        if (response.ok || options.accept?.includes(response.status)) {
            this.log(operation, path, JobWebServiceStatus.completed, started, { status: response.status });

            return { status: response.status, body: body as T, headers: response.headers };
        }

        const code = (body as { code?: string } | null)?.code ?? `http_${response.status}`;
        const kind = HttpJsonClient.kindOf(response.status);

        this.log(operation, path, JobWebServiceStatus.failed, started, { status: response.status, code });

        throw new ServiceError(this.endpoint.name, kind, response.status, code, (body as { detail?: string } | null)?.detail ?? `${this.endpoint.name} answered ${response.status}`);
    }

    private static kindOf(status: number): ServiceErrorKind {
        if (status === 429 || status === 503) return "busy";
        if (status === 404 || status === 410) return "missing";
        if (status === 409 || status === 412) return "conflict";
        if (status >= 400 && status < 500) return "rejected";

        return "unavailable";
    }

    private static parse(text: string): unknown {
        if (text.length === 0) return null;

        try {
            return JSON.parse(text) as unknown;
        } catch {
            return text;
        }
    }

    private log(operation: string, path: string, status: JobWebServiceStatus, started: number, result: Prisma.InputJsonObject): void {
        this.prisma.webserviceLog.create({
            data: {
                webserviceName: `${this.endpoint.name}.${operation}`,
                status,
                details: { request: { path: path.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ":uuid").replace(/\?.*$/, "") }, result, durationMs: Date.now() - started },
            },
        }).catch((error: unknown) => this.logger.warn(`Could not write the call: ${error instanceof Error ? error.message : String(error)}`));
    }
}
