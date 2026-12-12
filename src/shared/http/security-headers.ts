import type { NestFastifyApplication } from "@nestjs/platform-fastify";

/** The part of a Fastify reply this class writes to. */
interface FastifyReplyLike {
    header(name: string, value: string): unknown;
}

interface FastifyInstanceLike {
    addHook(
        name: "onSend",
        hook: (_request: unknown, reply: FastifyReplyLike, payload: unknown, done: (error: null, payload: unknown) => void) => void,
    ): void;
}

/**
 * The headers every answer of the API carries, and the one it does not.
 *
 * The API answers a server, not a browser, but its answers hold data that is not meant
 * to be shared, so none of them may be kept by anything in between or
 * read as something it is not. It also does not tell what it is made of.
 */
export default class SecurityHeaders {
    /** What every answer carries. */
    private static readonly HEADERS: Readonly<Record<string, string>> = {
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
    };

    /**
     * Applies them to a Fastify HTTP application.
     *
     * @param app - The HTTP application, before it listens.
     */
    public static apply(app: NestFastifyApplication): void {
        const fastify = app.getHttpAdapter().getInstance() as FastifyInstanceLike;

        fastify.addHook("onSend", (_request, reply, payload, done) => {
            for (const [name, value] of Object.entries(SecurityHeaders.HEADERS)) reply.header(name, value);

            done(null, payload);
        });
    }
}
