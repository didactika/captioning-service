import { Global, Module } from "@nestjs/common";
import { PrismaService } from "./prisma.service";

/**
 * The database connection, shared by every process of the service.
 *
 * Global because a single client per process is the point: several would open
 * several pools against the same database.
 */
@Global()
@Module({
    providers: [PrismaService],
    exports: [PrismaService],
})
export class PrismaModule {}
