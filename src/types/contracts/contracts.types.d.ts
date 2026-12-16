/** A contract of the service: of its HTTP API or of its messages. */
export type ContractName = "openapi" | "asyncapi";

/** A contract as read from its file. */
export type ContractDocument = Record<string, unknown>;
