import { Module } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { ConfigService } from "@nestjs/config";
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
 * The HTTP API v1. Every route but the health checks goes through
 * authentication, which also keeps to `RATE_LIMIT_PER_MINUTE` requests per
 * identity and failed authentications per address (see `AuthGuard`).
 *
 * A feature joins the API by adding its module to `imports`.
 */
@Module({
    imports: [
        AuthModule,
        AuditModule,
        CaptioningsModule,
    ],
    controllers: [CaptioningsController, OperationsController, ContractsController],
    providers: [
        OperationsService,
        ContractDocuments,
        HalPages,
        { provide: APP_FILTER, inject: [ConfigService], useFactory: (config: ConfigService) => new ProblemFilter(config.getOrThrow<string>("PUBLIC_BASE_URL")) },
    ],
})
export class ApiModule {}
