import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ProblemError } from "../../shared/http/problem.error";
import { AuditService } from "../audit/audit.service";
import { Authenticator } from "./authenticator";
import { RequestLimiter } from "./request-limiter";
import type { RequestLike } from "../../types/auth/auth.types";
import type { CredentialHookInstance } from "../../types/auth/credential-first.types";

/**
 * Checks the credential of a request that carries a body before its body is
 * read. No route anyone may call takes a body, so a request with one and
 * without a valid credential is answered `401` at once: nobody makes the
 * service read and parse up to `BODY_LIMIT_BYTES` without being known, and an
 * anonymous caller learns nothing of the body it sent. The identity found is
 * kept on the request, so the guard does not check it twice; the scope of the
 * route and the count of the identity are still the guard's. A failed
 * authentication is counted against its address here as in the guard.
 */
export default class CredentialFirst {
    /**
     * Applies it to a Fastify HTTP application with the API loaded, before it listens.
     *
     * @param app - The HTTP application.
     */
    public static apply(app: NestFastifyApplication): void {
        const authenticator = app.get(Authenticator, { strict: false });
        const audit = app.get(AuditService, { strict: false });
        const limiter = app.get(RequestLimiter, { strict: false });
        const fastify = app.getHttpAdapter().getInstance() as unknown as CredentialHookInstance;

        fastify.addHook("onRequest", async (request: RequestLike & { url?: string }) => {
            if (!CredentialFirst.hasBody(request)) return;

            const address = RequestLimiter.addressOf(request);

            if (limiter.exceeded(address)) throw ProblemError.rateLimited();

            const identity = await authenticator.identify(request.headers.authorization);

            if (!identity) {
                audit.record({ subject: "anonymous", action: `${request.method ?? "?"} ${request.url?.split("?")[0] ?? "?"}`, target: "api", result: "unauthorized" });

                if (!limiter.hit(address)) throw ProblemError.rateLimited();

                throw new ProblemError(401, "unauthorized", "A valid service key or token is required.");
            }

            request.identity = identity;
        });
    }

    /**
     * Whether a request says it carries a body.
     *
     * @param request - The request.
     * @returns Whether it does.
     */
    private static hasBody(request: RequestLike): boolean {
        const length = request.headers["content-length"];

        return request.headers["transfer-encoding"] !== undefined || (length !== undefined && length !== "0");
    }
}
