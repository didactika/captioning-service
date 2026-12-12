import Ajv2020, { type ValidateFunction } from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";

type Json = Record<string, unknown>;

/** A recorded answer of the API. */
export interface RecordedAnswer {
    readonly method: string;
    readonly route: string;
    readonly status: number;
    readonly contentType: string;
    readonly body: unknown;
}

/**
 * The OpenAPI contract of the repository, with a validator per answer.
 */
export class OpenApiContract {
    public readonly document: Json;

    private readonly ajv: Ajv2020;

    private readonly validators = new Map<string, ValidateFunction>();

    public constructor(file = path.join(process.cwd(), "docs", "api", "openapi.yaml")) {
        this.document = parse(readFileSync(file, "utf8")) as Json;
        this.ajv = new Ajv2020({ strict: false, allErrors: true });
        addFormats(this.ajv);
        this.ajv.addSchema({ $id: "contract", components: (this.document.components as Json | undefined) ?? {} });
    }

    /**
     * Every operation of the contract, as `METHOD /path/{param}`.
     *
     * @returns The operations.
     */
    public operations(): string[] {
        const paths = this.document.paths as Record<string, Record<string, unknown>>;

        return Object.entries(paths).flatMap(([route, item]) => Object.keys(item).filter((key) => ["get", "post", "put", "patch", "delete"].includes(key)).map((method) => `${method.toUpperCase()} ${route}`));
    }

    /**
     * Checks an answer against the contract.
     *
     * @param answer - The answer.
     * @returns The problems, empty when it matches.
     */
    public check(answer: RecordedAnswer): string[] {
        const operation = ((this.document.paths as Record<string, Record<string, Json>>)[answer.route] ?? {})[answer.method.toLowerCase()];

        if (!operation) return [`${answer.method} ${answer.route} is not in the contract`];

        const responses = operation.responses as Record<string, Json>;
        let response = responses[String(answer.status)];

        if (response && typeof response.$ref === "string") response = this.resolve(response.$ref);
        if (!response) return [`${answer.method} ${answer.route} answers ${answer.status}, which the contract does not list`];

        const content = response.content as Record<string, { schema?: Json }> | undefined;

        if (!content || answer.body === null || answer.body === "") return [];

        const type = Object.keys(content).find((one) => answer.contentType.includes(one)) ?? Object.keys(content)[0]!;
        const schema = content[type]?.schema;

        if (!schema || !type.includes("json")) return [];

        const key = `${answer.method} ${answer.route} ${answer.status}`;
        let validate = this.validators.get(key);

        if (!validate) {
            validate = this.ajv.compile(this.rewrite(schema) as Json);
            this.validators.set(key, validate);
        }

        return validate(answer.body) ? [] : (validate.errors ?? []).map((error) => `${key}: ${error.instancePath || "/"} ${error.message ?? ""} ${JSON.stringify(error.params)}`);
    }

    /**
     * Follows a local reference.
     *
     * @param ref - `#/components/...`.
     * @returns The target.
     */
    private resolve(ref: string): Json {
        return ref.slice(2).split("/").reduce<Json>((node, part) => node[part] as Json, this.document);
    }

    /**
     * Points the references of a schema at the registered components.
     *
     * @param node - The schema.
     * @returns The schema with absolute references.
     */
    private rewrite(node: unknown): unknown {
        if (Array.isArray(node)) return node.map((item) => this.rewrite(item));
        if (node === null || typeof node !== "object") return node;

        return Object.fromEntries(Object.entries(node as Json).map(([key, value]) => [key, key === "$ref" && typeof value === "string" && value.startsWith("#/") ? `contract${value}` : this.rewrite(value)]));
    }
}
