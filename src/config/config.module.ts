import { Global, Module } from "@nestjs/common";
import { ConfigModule as NestConfigModule } from "@nestjs/config";
import EnvironmentValidator, { type RuntimeName } from "./environment.validator";

/**
 * The configuration every process shares, validated for its runtime at start-up.
 */
@Global()
@Module({
    imports: [
        NestConfigModule.forRoot({
            isGlobal: true,
            cache: true,
            ignoreEnvFile: process.env.SERVICE_ENVIRONMENT === "production",
            validate: (source: Record<string, unknown>) =>
                EnvironmentValidator.validate(process.env.RUNTIME_NAME as RuntimeName | undefined, source),
        }),
    ],
})
export class ConfigModule {}
