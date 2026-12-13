import { Module } from "@nestjs/common";
import { AuditService } from "./audit.service";

/**
 * The audit log of the API.
 */
@Module({
    providers: [AuditService],
    exports: [AuditService],
})
export class AuditModule {}
