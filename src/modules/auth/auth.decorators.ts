import { createParamDecorator, SetMetadata, type ExecutionContext } from "@nestjs/common";
import type { Identity, Scope } from "../../types/auth/identity.types";

/** Metadata key of the scope a route needs. */
export const REQUIRED_SCOPE = "auth:required-scope";

/** Metadata key of a route anyone may call. */
export const PUBLIC_ROUTE = "auth:public-route";

/**
 * The scope a route needs, or the scopes of which it needs any one.
 *
 * @param scope - The scope.
 * @param alternatives - Other scopes that open the route as well.
 * @returns The decorator.
 */
export const RequireScope = (scope: Scope, ...alternatives: Scope[]): MethodDecorator & ClassDecorator => SetMetadata(REQUIRED_SCOPE, [scope, ...alternatives]);

/**
 * Marks a route anyone may call, such as the health checks, which need no credential.
 *
 * @returns The decorator.
 */
export const PublicRoute = (): MethodDecorator & ClassDecorator => SetMetadata(PUBLIC_ROUTE, true);

/** The identity of the caller, set by the guard. */
export const CurrentIdentity = createParamDecorator((_data: unknown, context: ExecutionContext): Identity => {
    const request = context.switchToHttp().getRequest<{ identity?: Identity }>();

    if (!request.identity) throw new Error("No identity on an authenticated route");

    return request.identity;
});
