import { defineConfig } from "vitest/config";
import swc from "unplugin-swc";

export default defineConfig({
    plugins: [swc.vite({ module: { type: "es6" } })],
    test: {
        include: ["tests/**/*.spec.ts"],
        globalSetup: ["tests/support/global-setup.ts"],
        setupFiles: ["tests/support/environment.ts"],
        fileParallelism: false,
        hookTimeout: 120_000,
        testTimeout: 60_000,
        coverage: {
            provider: "v8",
            include: ["src/**/*.ts"],
            exclude: ["src/main.*.ts"],
            reporter: ["text-summary", "lcov"],
        },
    },
});
