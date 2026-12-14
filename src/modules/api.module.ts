import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { ConfigService } from "@nestjs/config";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { ContractDocuments } from "./contracts/contract-documents";
import { ContractsController } from "./contracts/contracts.controller";
import { AuthModule } from "./auth/auth.module";
import { AuditModule } from "./audit/audit.module";
import { CaptioningsModule } from "./captionings/captionings.module";
import { CaptioningsController } from "./captionings/captionings.controller";
import { OperationsController } from "./operations/operations.controller";
import { OperationsService } from "./operations/operations.service";
import { HalPages } from "../shared/http/hal-pages";
import { ProblemFilter } from "../shared/http/problem.filter";

/**
 * The HTTP API v1. Every route goes through authentication first and then
 * through the limit of `RATE_LIMIT_PER_MINUTE` requests per identity (or per
 * address for the anonymous ones).
 *
 * A feature joins the API by adding its module to `imports`.
 */
@Module({
    imports: [
        AuthModule,
        AuditModule,
        CaptioningsModule,
        ThrottlerModule.forRootAsync({
            inject: [ConfigService],
            useFactory: (config: ConfigService) => ({
                throttlers: [{ name: "default", ttl: 60_000, limit: config.getOrThrow<number>("RATE_LIMIT_PER_MINUTE") }],
                getTracker: (request: Record<string, unknown>) => {
                    const identity = request.identity as { subject?: string } | undefined;

                    return identity?.subject ?? String(request.ip ?? "unknown");
                },
            }),
        }),
    ],
    controllers: [CaptioningsController, OperationsController, ContractsController],
    providers: [
        OperationsService,
        ContractDocuments,
        HalPages,
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_FILTER, inject: [ConfigService], useFactory: (config: ConfigService) => new ProblemFilter(config.getOrThrow<string>("PUBLIC_BASE_URL")) },
    ],
})
export class ApiModule {}
