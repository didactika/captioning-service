import { Controller, Get, Header } from "@nestjs/common";
import { RequireScope } from "../auth/auth.decorators";
import { ContractDocuments } from "./contract-documents";
import type { ContractDocument } from "../../types/contracts/contracts.types";

/**
 * `/v1/openapi.*` and `/v1/asyncapi.*`: the contracts of the service, for
 * whoever may read from it. A client, a gateway or a documentation portal
 * loads them from the deployment itself and is sure they are the ones it runs.
 */
@Controller("v1")
export class ContractsController {
    public constructor(private readonly documents: ContractDocuments) {}

    /**
     * The contract of the HTTP API, as JSON.
     *
     * @returns The OpenAPI document.
     */
    @Get("openapi.json")
    @RequireScope("captionings:read")
    public async openapiJson(): Promise<ContractDocument> {
        return await this.documents.document("openapi");
    }

    /**
     * The contract of the HTTP API, as YAML.
     *
     * @returns The OpenAPI document.
     */
    @Get("openapi.yaml")
    @Header("content-type", "application/yaml; charset=utf-8")
    @RequireScope("captionings:read")
    public async openapiYaml(): Promise<string> {
        return await this.documents.yaml("openapi");
    }

    /**
     * The contract of the messages, as JSON.
     *
     * @returns The AsyncAPI document.
     */
    @Get("asyncapi.json")
    @RequireScope("captionings:read")
    public async asyncapiJson(): Promise<ContractDocument> {
        return await this.documents.document("asyncapi");
    }

    /**
     * The contract of the messages, as YAML.
     *
     * @returns The AsyncAPI document.
     */
    @Get("asyncapi.yaml")
    @Header("content-type", "application/yaml; charset=utf-8")
    @RequireScope("captionings:read")
    public async asyncapiYaml(): Promise<string> {
        return await this.documents.yaml("asyncapi");
    }
}
