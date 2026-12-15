import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse, stringify } from "yaml";
import { ProblemError } from "../../shared/http/problem.error";
import type { ContractDocument, ContractName } from "../../types/contracts/contracts.types";

/**
 * The contracts of the service, for the service to serve them itself: the
 * OpenAPI document of its HTTP API and the AsyncAPI document of its messages,
 * the very files kept in `docs/api`. Each is read once and kept. The OpenAPI
 * document is served with the address of this deployment as its only server,
 * so that a client that loads it calls the service it was read from.
 */
@Injectable()
export class ContractDocuments {
    private readonly directory: string;

    private readonly base: string;

    private readonly loaded = new Map<ContractName, Promise<ContractDocument>>();

    public constructor(config: ConfigService) {
        this.directory = path.resolve(config.getOrThrow<string>("CONTRACTS_DIR"));
        this.base = config.getOrThrow<string>("PUBLIC_BASE_URL");
    }

    /**
     * A contract as an object, for JSON.
     *
     * @param name - Which contract.
     * @returns The document.
     * @throws ProblemError 404 when this deployment does not carry the document.
     */
    public async document(name: ContractName): Promise<ContractDocument> {
        let pending = this.loaded.get(name);

        if (!pending) {
            pending = this.read(name);
            this.loaded.set(name, pending);
            pending.catch(() => this.loaded.delete(name));
        }

        return await pending;
    }

    /**
     * A contract as YAML.
     *
     * @param name - Which contract.
     * @returns The document.
     * @throws ProblemError 404 when this deployment does not carry the document.
     */
    public async yaml(name: ContractName): Promise<string> {
        return stringify(await this.document(name), { lineWidth: 0 });
    }

    /**
     * Reads a contract from its file.
     *
     * @param name - Which contract.
     * @returns The document.
     * @throws ProblemError 404 when the file is not there.
     */
    private async read(name: ContractName): Promise<ContractDocument> {
        let text: string;

        try {
            text = await readFile(path.join(this.directory, `${name}.yaml`), "utf8");
        } catch {
            throw ProblemError.notFound("Contract");
        }

        const document = parse(text) as ContractDocument;

        return name === "openapi" ? { ...document, servers: [{ url: this.base, description: "This deployment" }] } : document;
    }
}
