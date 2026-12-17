import { Injectable, type CanActivate, type ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ProblemError } from "../../shared/http/problem.error";
import { AuditService } from "../audit/audit.service";
import { PUBLIC_ROUTE, REQUIRED_SCOPE } from "./auth.decorators";
import { Authenticator } from "./authenticator";
import { RequestLimiter } from "./request-limiter";
import type { RequestLike } from "../../types/auth/auth.types";

/**
 * Lets a request through only with a valid service key or token that has the
 * scope of the route. Every route needs one unless it is marked public; a route
 * that forgot to name its scope is closed, not open.
 *
 * It also keeps to `RATE_LIMIT_PER_MINUTE`: an identity is counted by its
 * subject once its credential is checked, and failed authentications by the
 * address they come from. An address past the limit of failures is answered
 * 429 before any credential is checked, so trying keys costs nothing. A
 * request whose credential was checked before its body was read
 * ({@link CredentialFirst}) is counted here, once.
 *
 * Every refusal is written to the audit log.
 */
@Injectable()
export class AuthGuard implements CanActivate {
    public constructor(
        private readonly reflector: Reflector,
        private readonly authenticator: Authenticator,
        private readonly audit: AuditService,
        private readonly limiter: RequestLimiter,
    ) {}

    /**
     * Decides whether the request goes on.
     *
     * @param context - The request.
     * @returns Whether it goes on.
     * @throws ProblemError 401, 403 or 429 when it does not.
     */
    public async canActivate(context: ExecutionContext): Promise<boolean> {
        const targets = [context.getHandler(), context.getClass()];

        if (this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, targets)) return true;

        const request = context.switchToHttp().getRequest<RequestLike>();
        const route = `${request.method ?? "?"} ${request.routeOptions?.url ?? "?"}`;
        const scopes = this.reflector.getAllAndOverride<string[] | undefined>(REQUIRED_SCOPE, targets) ?? [];
        const address = RequestLimiter.addressOf(request);

        if (!request.identity && this.limiter.exceeded(address)) throw ProblemError.rateLimited();

        const identity = request.identity ?? await this.authenticator.identify(request.headers.authorization);

        if (!identity) {
            this.audit.record({ subject: "anonymous", action: route, target: "api", result: "unauthorized" });

            if (!this.limiter.hit(address)) throw ProblemError.rateLimited();

            throw new ProblemError(401, "unauthorized", "A valid service key or token is required.");
        }

        if (!this.limiter.hit(identity.subject)) throw ProblemError.rateLimited();

        if (!scopes.some((scope) => identity.scopes.has(scope))) {
            this.audit.record({ subject: identity.subject, action: route, target: "api", result: "forbidden" });

            throw ProblemError.forbidden(scopes.length > 0 ? scopes.join(" or ") : "none");
        }

        request.identity = identity;

        return true;
    }
}
