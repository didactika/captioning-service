import { createHash } from "node:crypto";
import http from "node:http";

/** The port the tests reach the stand-in services on. */
export const FAKE_SERVICES_PORT = 58590;

/** A file the stand-in file manager knows. */
export interface FakeFile {
    readonly uuid: string;
    readonly media_type: string;
    readonly renditions: { key: string; kind: string; has_audio: boolean; has_video: boolean; size_bytes: number | null }[];
}

/** An attachment the stand-in file manager keeps. */
export interface FakeAttachment {
    origin: "generated" | "manual";
    content: string;
    label: string;
    etag: string;
}

/** One call received, with the service it went to. */
export interface FakeCall {
    readonly service: "fm" | "tr" | "tl";
    readonly method: string;
    readonly path: string;
    readonly headers: http.IncomingHttpHeaders;
    readonly body: Record<string, unknown> | null;
}

/** A segment, as the stand-in services write them. */
export interface FakeSegment {
    start_ms: number;
    end_ms: number;
    text: string;
    language?: string;
}

/**
 * Stand-ins for the file manager (`/fm`), the transcription service (`/tr`)
 * and the translation service (`/tl`), with the same routes the captioning
 * calls. Transcriptions complete on the first read with the segments a test
 * sets; translations write the target language before each text.
 */
export class FakeServices {
    public readonly files = new Map<string, FakeFile>();

    public readonly attachments = new Map<string, FakeAttachment>();

    public readonly calls: FakeCall[] = [];

    /** What the transcription of any medium gives. */
    public transcript: { language: string | null; segments: FakeSegment[] } = { language: "es", segments: [] };

    /** How many of the next calls to the file manager answer 503. */
    public busy = 0;

    private readonly transcriptions = new Map<string, Record<string, unknown>>();

    private readonly translations = new Map<string, Record<string, unknown>>();

    private server: http.Server | null = null;

    /**
     * The key of an attachment in {@link attachments}.
     *
     * @param file - The file.
     * @param key - The key of the caption.
     * @returns The key in the map.
     */
    public static attachmentKey(file: string, key: string): string {
        return `${file}/caption/${key}`;
    }

    /**
     * Starts listening.
     */
    public async start(): Promise<void> {
        this.server = http.createServer((request, response) => {
            const chunks: Buffer[] = [];

            request.on("data", (chunk: Buffer) => chunks.push(chunk));
            request.on("end", () => {
                const text = Buffer.concat(chunks).toString("utf8");
                const body = text ? JSON.parse(text) as Record<string, unknown> : null;
                const [, service = "", ...rest] = (request.url ?? "").split("/");
                const path = `/${rest.join("/")}`;

                this.calls.push({ service: service as FakeCall["service"], method: request.method ?? "", path, headers: request.headers, body });
                this.answer(service, request.method ?? "", path, request.headers, body, response);
            });
        });

        await new Promise<void>((resolve) => this.server!.listen(FAKE_SERVICES_PORT, "127.0.0.1", resolve));
    }

    /**
     * Stops listening.
     */
    public async stop(): Promise<void> {
        await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
        this.server = null;
    }

    /**
     * Forgets everything.
     */
    public reset(): void {
        this.files.clear();
        this.attachments.clear();
        this.calls.length = 0;
        this.transcriptions.clear();
        this.translations.clear();
        this.busy = 0;
        this.transcript = { language: "es", segments: [] };
    }

    private answer(service: string, method: string, path: string, headers: http.IncomingHttpHeaders, body: Record<string, unknown> | null, response: http.ServerResponse): void {
        const send = (status: number, payload: unknown, extra: Record<string, string> = {}): void => {
            const data = payload === null ? "" : JSON.stringify(payload);

            response.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(data), ...extra });
            response.end(data);
        };

        if (headers.authorization !== "Bearer svk_captioning.test-key-of-the-captioning-service") return send(401, { code: "unauthorized" });

        if (service === "fm") {
            if (this.busy > 0) {
                this.busy -= 1;

                return send(503, { code: "busy" });
            }

            const file = /^\/v1\/files\/([0-9a-f-]{36})(\/.*)?$/.exec(path.replace(/\?.*$/, ""));
            const known = file ? this.files.get(file[1]!) : undefined;

            if (!file || !known) return send(404, { code: "not_found", detail: "File not found." });
            if (method === "GET" && !file[2]) return send(200, { uuid: known.uuid, library: { provider: "local", external_id: "media" }, name: "Lesson 01", media_type: known.media_type, status: "available", renditions: known.renditions });
            if (method === "POST" && file[2] === "/grants") return send(201, { url: `https://files.example.org/v1/content/${known.uuid}-${String(body?.rendition)}` });

            const attachment = /^\/attachments\/caption\/(.+)$/.exec(file[2] ?? "");

            if (attachment) {
                const id = FakeServices.attachmentKey(known.uuid, decodeURIComponent(attachment[1]!));
                const existing = this.attachments.get(id);

                if (method === "GET") return existing ? send(200, { kind: "caption", key: attachment[1], origin: existing.origin }, { etag: existing.etag }) : send(404, { code: "not_found" });

                if (method === "PUT") {
                    const unknown = Object.keys(body ?? {}).filter((key) => !["label", "language", "origin", "media_type", "content", "encoding"].includes(key));

                    if (unknown.length > 0) return send(400, { code: "invalid_request", detail: `Unrecognized key: ${unknown.join(", ")}` });
                    if (headers["if-none-match"] === "*" && existing) return send(412, { code: "precondition_failed" });
                    if (headers["if-match"] && headers["if-match"] !== existing?.etag) return send(412, { code: "precondition_failed" });

                    const content = String(body?.content);

                    this.attachments.set(id, { origin: "generated", content, label: String(body?.label), etag: `"${createHash("sha256").update(content).digest("hex")}"` });

                    return send(existing ? 200 : 201, { kind: "caption", key: attachment[1] });
                }
            }

            return send(404, { code: "not_found" });
        }

        if (service === "tr") {
            if (method === "POST" && path === "/v1/transcriptions") {
                const uuid = String((body?.request as { uuid?: string })?.uuid);

                this.transcriptions.set(uuid, body ?? {});

                return send(201, { uuid, status: "queued" });
            }

            const match = /^\/v1\/transcriptions\/([0-9a-f-]{36})(\/result)?$/.exec(path.replace(/\?.*$/, ""));

            if (!match || !this.transcriptions.has(match[1]!)) return send(404, { code: "not_found" });
            if (method === "DELETE") return send(202, { uuid: match[1], status: "canceled" });
            if (match[2]) return send(200, { transcript: this.transcript });

            return send(200, { uuid: match[1], status: "completed", language: this.transcript.language, failure: null });
        }

        if (service === "tl") {
            if (method === "POST" && path === "/v1/translations") {
                const uuid = String((body?.request as { uuid?: string })?.uuid);

                this.translations.set(uuid, body ?? {});

                return send(201, { uuid, status: "queued" });
            }

            const match = /^\/v1\/translations\/([0-9a-f-]{36})(\/targets\/([a-z-]+)\/result)?$/.exec(path.replace(/\?.*$/, ""));
            const asked = match ? this.translations.get(match[1]!) : undefined;

            if (!match || !asked) return send(404, { code: "not_found" });
            if (method === "DELETE") return send(202, { uuid: match[1], status: "canceled" });

            const targets = asked.target_languages as string[];

            if (match[3]) {
                const items = ((asked.content as { items: FakeSegment[] }).items).map((segment) => ({ start_ms: segment.start_ms, end_ms: segment.end_ms, text: `${match[3]}: ${segment.text}` }));

                return send(200, { target: { language: match[3], routes: [{ source: asked.source_language, model: "opus-mt-test" }], content: { type: "segments", items } } });
            }

            return send(200, { uuid: match[1], status: "completed", failure: null, targets: targets.map((language) => ({ language, status: language === "it" ? "failed" : "done", routes: [], failure: language === "it" ? { reason_code: "pair_unsupported", message: "No route" } : null })) });
        }

        return send(404, { code: "not_found" });
    }
}
