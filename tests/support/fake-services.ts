import { createHash, randomUUID } from "node:crypto";
import SegmentFingerprint from "../../src/modules/tracks/segment-fingerprint";
import http from "node:http";
import type { FakeAttachment, FakeCall, FakeFile, FakeSegment } from "./types/fake-services.types";

/** The port the tests reach the stand-in services on. */
export const FAKE_SERVICES_PORT = 58590;

/**
 * Stand-ins for the file manager (`/fm`), the transcription service (`/tr`)
 * and the translation service (`/tl`), with the same routes the captioning
 * calls. Transcriptions complete on the first read with the segments a test
 * sets; translations write the target language before each text. A file
 * answers its status (`available` unless a test sets another); a read grant of
 * a file that is not available is refused with `409 file_not_available`, and
 * a file deleted answers `410 file_deleted` with its reason.
 */
export class FakeServices {
    public readonly files = new Map<string, FakeFile>();

    public readonly attachments = new Map<string, FakeAttachment>();

    public readonly calls: FakeCall[] = [];

    /** What the transcription of any medium gives. */
    public transcript: { language: string | null; segments: FakeSegment[] } = { language: "es", segments: [] };

    /** How many of the next calls to the file manager answer 503. */
    public busy = 0;

    /** The status every next call of a service (`fm`), or of one method of it (`fm PUT`), answers instead, such as 401, while it is set. */
    public failing: Partial<Record<string, number>> = {};

    /** What the next reads of a transcription answer while it is not done, instead of completing it. */
    public transcriptionStatus: string | null = null;

    /** A fingerprint the results give instead of theirs, to break them. */
    public wrongSha256 = false;

    /** Runs before a call is answered, so that a test can act while the call is on its way. */
    public beforeAnswer: ((call: FakeCall) => Promise<void>) | null = null;

    /** The read grants issued, by uuid, and whether each was revoked. */
    public readonly grants = new Map<string, { revoked: boolean }>();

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

                const call: FakeCall = { service: service as FakeCall["service"], method: request.method ?? "", path, headers: request.headers, body };

                this.calls.push(call);
                void (this.beforeAnswer ? this.beforeAnswer(call) : Promise.resolve()).then(() => this.answer(service, request.method ?? "", path, request.headers, body, response));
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
        this.failing = {};
        this.transcriptionStatus = null;
        this.wrongSha256 = false;
        this.grants.clear();
        this.beforeAnswer = null;
        this.transcript = { language: "es", segments: [] };
    }

    private answer(service: string, method: string, path: string, headers: http.IncomingHttpHeaders, body: Record<string, unknown> | null, response: http.ServerResponse): void {
        const send = (status: number, payload: unknown, extra: Record<string, string> = {}): void => {
            const data = payload === null ? "" : JSON.stringify(payload);

            response.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(data), ...extra });
            response.end(data);
        };

        if (headers.authorization !== "Bearer svk_captioning.test-key-of-the-captioning-service") return send(401, { code: "unauthorized" });

        const failing = this.failing[`${service} ${method}`] ?? this.failing[service];

        if (failing) return send(failing, { code: `http_${failing}`, detail: "Failing on purpose." });

        if (service === "fm" && method === "DELETE") {
            const revoked = /^\/v1\/grants\/([0-9a-f-]{36})$/.exec(path);
            const grant = revoked ? this.grants.get(revoked[1]!) : undefined;

            if (!grant) return send(404, { code: "not_found" });

            grant.revoked = true;

            return send(204, null);
        }

        if (service === "fm") {
            if (this.busy > 0) {
                this.busy -= 1;

                return send(503, { code: "busy" });
            }

            const file = /^\/v1\/files\/([0-9a-f-]{36})(\/.*)?$/.exec(path.replace(/\?.*$/, ""));
            const known = file ? this.files.get(file[1]!) : undefined;

            if (!file || !known) return send(404, { code: "not_found", detail: "File not found." });

            const status = known.status ?? "available";

            if (status === "deleted") return send(410, { type: "https://files.example.org/problems/file-deleted", title: "Gone", status: 410, detail: "The file was deleted.", code: "file_deleted", reason: "deleted" });
            if (method === "GET" && !file[2]) return send(200, { uuid: known.uuid, library: { provider: "local", external_id: "media" }, name: "Lesson 01", media_type: known.media_type, status, failure_reason: status === "failed" ? known.failure_reason ?? "provider_processing_failed" : null, ...(/[?&]include=[^&]*renditions/.test(path) && status === "available" ? { renditions: known.renditions } : {}) });
            if (method === "POST" && file[2] === "/grants" && status !== "available") return send(409, { type: "https://files.example.org/problems/file-not-available", title: "Conflict", status: 409, detail: "The content of the file is not available.", code: "file_not_available" });
            if (method === "POST" && file[2] === "/grants") {
                const asked = String(body?.rendition);
                const withAudio = known.renditions.filter((one) => one.has_audio);
                const read = asked === "audio" ? (withAudio.find((one) => one.kind === "audio") ?? withAudio[0])?.key : asked;

                if (!read) return send(422, { code: "no_audio", detail: "No rendition of the file has audio." });

                const uuid = randomUUID();

                this.grants.set(uuid, { revoked: false });

                return send(201, { uuid, rendition: read, url: `https://files.example.org/v1/content/${known.uuid}-${read}` });
            }

            if (method === "GET" && file[2] === "/attachments") {
                const prefix = FakeServices.attachmentKey(known.uuid, "");

                return send(200, { data: [...this.attachments.entries()].filter(([id]) => id.startsWith(prefix)).map(([id, one]) => ({ kind: "caption", key: id.slice(prefix.length), language: one.language ?? null, origin: one.origin })) });
            }

            const attachment = /^\/attachments\/caption\/(.+)$/.exec(file[2] ?? "");

            if (attachment) {
                const id = FakeServices.attachmentKey(known.uuid, decodeURIComponent(attachment[1]!));
                const existing = this.attachments.get(id);

                if (method === "GET" && existing && !String(headers.accept ?? "").includes("application/json")) {
                    response.writeHead(200, { "content-type": "text/vtt", "content-length": Buffer.byteLength(existing.content) });
                    response.end(existing.content);

                    return;
                }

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
            if (match[2]) return send(200, { transcript: { ...this.transcript, sha256: this.wrongSha256 ? "0".repeat(64) : SegmentFingerprint.of(this.transcript.segments) } });

            return send(200, { uuid: match[1], status: this.transcriptionStatus ?? "completed", language: this.transcript.language, failure: null, created_at: new Date(Date.now() - 1000).toISOString() });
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

                return send(200, { target: { language: match[3], routes: [{ source: asked.source_language, model: "example-model" }], sha256: this.wrongSha256 ? "0".repeat(64) : SegmentFingerprint.of(items), content: { type: "segments", items } } });
            }

            return send(200, { uuid: match[1], status: "completed", failure: null, created_at: new Date(Date.now() - 1000).toISOString(), targets: targets.map((language) => ({ language, status: language === "it" ? "failed" : "done", routes: [], failure: language === "it" ? { reason_code: "pair_unsupported", message: "No route" } : null })) });
        }

        return send(404, { code: "not_found" });
    }
}
