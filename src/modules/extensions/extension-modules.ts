import { Logger, type DynamicModule, type Type } from "@nestjs/common";
import { existsSync } from "node:fs";
import path from "node:path";

/**
 * The extension point of the service: API modules that add routes over the
 * same domain services without touching the core.
 *
 * `EXTENSION_MODULES` lists their names. Each one is a folder
 * `src/modules/extensions/<name>/` whose `index` file exports `ExtensionModule`.
 * The public repository ships none; a deployment adds its own folder, so its
 * changes never mix with the files of the core.
 */
export class ExtensionModules {
    /**
     * Loads the modules named in `EXTENSION_MODULES`.
     *
     * @param names - The names; the variable when omitted.
     * @returns The modules.
     * @throws Error when a named module does not exist or exports nothing.
     */
    public static load(names: readonly string[] = ExtensionModules.names()): (Type | DynamicModule)[] {
        return names.map((name) => {
            if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`EXTENSION_MODULES: ${name} is not a valid module name`);

            const folder = path.join(__dirname, name);

            if (!existsSync(folder)) throw new Error(`EXTENSION_MODULES: there is no extension called ${name}`);

            /* eslint-disable-next-line @typescript-eslint/no-require-imports -- extensions are chosen at start-up by configuration. */
            const loaded = require(path.join(folder, "index")) as { ExtensionModule?: Type | DynamicModule };

            if (!loaded.ExtensionModule) throw new Error(`EXTENSION_MODULES: ${name} does not export ExtensionModule`);

            new Logger(ExtensionModules.name).log(`Loaded the extension ${name}`);

            return loaded.ExtensionModule;
        });
    }

    /**
     * The names in `EXTENSION_MODULES`.
     *
     * @returns The names.
     */
    private static names(): string[] {
        return (process.env.EXTENSION_MODULES ?? "").split(",").map((one) => one.trim()).filter(Boolean);
    }
}
