/**
 * Writes the Postman collection of the service from its OpenAPI document, so that the
 * collection never says anything the contract does not: one folder per tag, one request
 * per operation and per example of its body, and every example answer saved with it.
 *
 *   node tools/build-postman.mjs           writes docs/_assets/postman/<service>.postman_collection.json
 *   node tools/build-postman.mjs --check   fails when that file is not what the contract gives
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parse } from "yaml";

const openapi = parse(readFileSync("docs/api/openapi.yaml", "utf8"));
const service = JSON.parse(readFileSync("package.json", "utf8")).name;
const target = `docs/_assets/postman/${service}.postman_collection.json`;
const port = /^APP_PORT=(\d+)$/m.exec(readFileSync(".env.example", "utf8"))?.[1] ?? "3000";

const resolve = (node) => node && typeof node.$ref === "string" ? node.$ref.slice(2).split("/").reduce((at, part) => at[part], openapi) : node;
const identifier = (text) => {
    const digest = createHash("sha1").update(`${service}:${text}`).digest("hex");

    return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
};
const sample = (parameter) => {
    const value = parameter.example ?? resolve(parameter.schema)?.example ?? resolve(parameter.schema)?.default ?? "";

    return Array.isArray(value) ? value.join(",") : String(value);
};
const reason = { 200: "OK", 201: "Created", 202: "Accepted", 204: "No Content", 400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 409: "Conflict", 410: "Gone", 413: "Content Too Large", 415: "Unsupported Media Type", 422: "Unprocessable Content", 429: "Too Many Requests", 500: "Internal Server Error", 503: "Service Unavailable" };

/**
 * The request of an operation in the format of Postman.
 *
 * @param method - The HTTP method.
 * @param path - The path of the contract, with `{name}` parameters.
 * @param operation - The operation.
 * @param shared - The parameters declared on the path.
 * @param body - The example body, or undefined.
 * @returns The request.
 */
function request(method, path, operation, shared, body) {
    const parameters = [...shared, ...(operation.parameters ?? [])].map(resolve);
    const query = parameters.filter((one) => one.in === "query").map((one) => ({ key: one.name, value: sample(one), description: one.description ?? "", disabled: !one.required }));
    const variable = parameters.filter((one) => one.in === "path").map((one) => ({ key: one.name, value: sample(one), description: one.description ?? "" }));
    const segments = path.split("/").filter(Boolean).map((part) => part.replace(/^\{(.+)\}$/, ":$1"));
    const enabled = query.filter((one) => !one.disabled).map((one) => `${one.key}=${one.value}`).join("&");
    const built = {
        method: method.toUpperCase(),
        header: body === undefined ? [] : [{ key: "Content-Type", value: body.type }],
        url: { raw: `{{baseUrl}}/${segments.join("/")}${enabled ? `?${enabled}` : ""}`, host: ["{{baseUrl}}"], path: segments, ...(query.length ? { query } : {}), ...(variable.length ? { variable } : {}) },
        description: [operation.description ?? "", operation.security?.[0]?.bearer?.length ? `Scope: ${operation.security[0].bearer.join(", ")}.` : ""].filter(Boolean).join("\n\n"),
    };

    if (Array.isArray(operation.security) && operation.security.length === 0) built.auth = { type: "noauth" };
    if (body !== undefined) built.body = { mode: "raw", raw: typeof body.value === "string" ? body.value : JSON.stringify(body.value, null, 2), options: { raw: { language: body.type.includes("json") ? "json" : "text" } } };

    return built;
}

/**
 * The example answers of an operation, saved with a request.
 *
 * @param operation - The operation.
 * @param original - The request they answer.
 * @returns The answers.
 */
function answers(operation, original) {
    const saved = [];

    for (const [status, declared] of Object.entries(operation.responses ?? {})) {
        const response = resolve(declared);

        for (const [type, media] of Object.entries(response.content ?? {})) {
            for (const [name, example] of Object.entries(media.examples ?? {})) {
                const value = resolve(example).value;

                saved.push({
                    name: `${status} ${name}`, originalRequest: original, status: reason[status] ?? "", code: Number(status),
                    _postman_previewlanguage: type.includes("json") ? "json" : "text", header: [{ key: "Content-Type", value: type }],
                    body: typeof value === "string" ? value : JSON.stringify(value, null, 2),
                });
            }
        }
    }

    return saved;
}

const folders = new Map((openapi.tags ?? []).map((tag) => [tag.name, { name: tag.name, description: tag.description ?? "", item: [] }]));

for (const [path, declared] of Object.entries(openapi.paths)) {
    for (const [method, operation] of Object.entries(declared)) {
        if (!["get", "post", "put", "patch", "delete"].includes(method)) continue;

        const tag = operation.tags?.[0] ?? "other";

        if (!folders.has(tag)) folders.set(tag, { name: tag, description: "", item: [] });

        const media = Object.entries(resolve(operation.requestBody)?.content ?? {})[0];
        const bodies = media ? Object.entries(media[1].examples ?? {}).map(([name, example]) => ({ name, summary: resolve(example).summary, type: media[0], value: resolve(example).value })) : [];

        for (const [index, body] of (bodies.length ? bodies : [undefined]).entries()) {
            const built = request(method, path, operation, declared.parameters ?? [], body);
            const name = index === 0 ? operation.summary : `${operation.summary} (${body.summary ?? body.name})`;

            folders.get(tag).item.push({ name, request: built, response: index === 0 ? answers(operation, built) : [] });
        }
    }
}

const collection = {
    info: {
        _postman_id: identifier("collection"), name: openapi.info.title, version: openapi.info.version,
        description: `${openapi.info.description ?? ""}\n\nWritten from docs/api/openapi.yaml by tools/build-postman.mjs. Set the variables \`baseUrl\` and \`key\` of the collection before sending a request.`.trim(),
        schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    },
    auth: { type: "bearer", bearer: [{ key: "token", value: "{{key}}", type: "string" }] },
    variable: [
        { key: "baseUrl", value: `http://localhost:${port}`, description: "Where the API answers." },
        { key: "key", value: "", description: "A service key or a JWT with the scopes of the requests you send." },
    ],
    item: [...folders.values()].filter((folder) => folder.item.length > 0),
};
const written = `${JSON.stringify(collection, null, 2)}\n`;

if (process.argv.includes("--check")) {
    if (!existsSync(target) || readFileSync(target, "utf8") !== written) {
        console.error(`${target} is not what docs/api/openapi.yaml gives: run node tools/build-postman.mjs`);
        process.exit(1);
    }

    console.log(`${target}: up to date`);
} else {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, written);
    console.log(`${target}: ${collection.item.reduce((count, folder) => count + folder.item.length, 0)} requests in ${collection.item.length} folders`);
}
