/** The part of a Fastify reply this class writes to. */
export interface FastifyReplyLike {
    header(name: string, value: string): unknown;
}

/** The part of the Fastify instance that registers hooks. */
export interface FastifyInstanceLike {
    addHook(
        name: "onSend",
        hook: (_request: unknown, reply: FastifyReplyLike, payload: unknown, done: (error: null, payload: unknown) => void) => void,
    ): void;
}
