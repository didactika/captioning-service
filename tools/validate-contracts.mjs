/**
 * Checks that the OpenAPI and AsyncAPI documents of docs/api are valid
 * documents, before the contract tests check that the service matches them.
 */
import { Parser } from "@asyncapi/parser";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readFileSync } from "node:fs";
import { parse } from "yaml";

const openapi = parse(readFileSync("docs/api/openapi.yaml", "utf8"));
const problems = [];

if (!String(openapi.openapi).startsWith("3.1")) problems.push("openapi.yaml must be OpenAPI 3.1");

const ajv = new Ajv2020({ strict: false });
addFormats(ajv);
ajv.addSchema({ $id: "contract", components: openapi.components });

const rewrite = (node) => Array.isArray(node) ? node.map(rewrite) : node && typeof node === "object"
    ? Object.fromEntries(Object.entries(node).map(([key, value]) => [key, key === "$ref" && typeof value === "string" ? `contract${value}` : rewrite(value)]))
    : node;
let examples = 0;
const resolve = (node) => node && typeof node.$ref === "string" ? node.$ref.slice(2).split("/").reduce((at, part) => at[part], openapi) : node;
const check = (label, media) => {
    if (!media.schema) return;

    const validate = ajv.compile(rewrite(media.schema));

    for (const [name, example] of Object.entries(media.examples ?? {})) {
        examples++;
        if (!validate(resolve(example).value)) problems.push(`${label} example ${name}: ${ajv.errorsText(validate.errors)}`);
    }
};

for (const [route, item] of Object.entries(openapi.paths)) {
    for (const [method, operation] of Object.entries(item)) {
        if (!operation || typeof operation !== "object" || !operation.responses) continue;
        if (!operation.operationId) problems.push(`${method.toUpperCase()} ${route} has no operationId`);

        for (const [type, media] of Object.entries(operation.requestBody?.content ?? {})) {
            if (type.includes("json")) check(`${method.toUpperCase()} ${route} request`, media);
        }

        for (const [status, response] of Object.entries(operation.responses)) {
            for (const [type, media] of Object.entries(resolve(response).content ?? {})) {
                if (type.includes("json")) check(`${method.toUpperCase()} ${route} ${status}`, media);
            }
        }
    }
}

const { diagnostics } = await new Parser().parse(readFileSync("docs/api/asyncapi.yaml", "utf8"));
const errors = diagnostics.filter((one) => one.severity === 0);

for (const error of errors) problems.push(`asyncapi.yaml: ${error.message} at ${error.path.join(".")}`);

if (problems.length > 0) {
    process.stderr.write(`${problems.join("\n")}\n`);
    process.exit(1);
}

process.stdout.write(`openapi.yaml: ${examples} examples valid; asyncapi.yaml: no errors\n`);
