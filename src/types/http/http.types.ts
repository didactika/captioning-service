/** The part of a Fastify reply this code uses. */
export interface ReplyLike {
    status(code: number): ReplyLike;
    header(name: string, value: string): ReplyLike;
    send(body: unknown): void;
}
