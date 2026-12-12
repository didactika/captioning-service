import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AuditModule } from "../audit/audit.module";
import { AuthGuard } from "./auth.guard";
import { ServiceKeyStore } from "./service-key.store";
import { TokenVerifier } from "./token.verifier";

/**
 * Who may call the API: the guard every route goes through, the service keys
 * and the tokens of the trusted issuer.
 */
@Module({
    imports: [AuditModule],
    providers: [ServiceKeyStore, TokenVerifier, { provide: APP_GUARD, useClass: AuthGuard }],
})
export class AuthModule {}
