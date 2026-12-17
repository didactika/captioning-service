import { z } from "zod";
import { PageQuerySchema } from "../../shared/http/page-query.schema";
import StorableText from "../../shared/utils/storable-text.utils";

/** A language code as the catalogues write it: ISO 639-1 or 639-3, with an optional region. */
export const LanguageCodeSchema = z.string().trim().toLowerCase().regex(/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/, "must be a language code such as es or pt-br");

/**
 * Free text, at most `max` characters, that can be stored as it came:
 * without NUL characters nor broken UTF-16.
 *
 * @param max - The most characters.
 * @returns The schema.
 */
export const textSchema = (max: number): z.ZodString => z.string().max(max).refine((value) => StorableText.is(value), "must be text without NUL characters or broken UTF-16");

/** `request.reference`: opaque text of the requester, given back unchanged. */
export const ReferenceSchema = textSchema(200);

/**
 * The uuid of a file of the file manager. The nil uuid is refused: it names no
 * file, and this service keeps it for the cancellations that arrived before
 * their captioning.
 */
export const FileUuidSchema = z.uuid().refine((value) => value !== "00000000-0000-0000-0000-000000000000", "must not be the nil uuid");

/**
 * A language as another service tells it: at most 16 characters, the size
 * this service stores. Its own catalogue decides which ones exist.
 */
export const ReceivedLanguageSchema = z.string().min(1).max(16);

const RequestObjectSchema = z.object({
    uuid: z.uuid().optional(),
    reference: ReferenceSchema.optional(),
    priority: z.enum(["high", "normal", "low"]).default("normal"),
}).strict();

/** The body of `POST /v1/captionings`, the same as the order without its envelope. */
export const CaptioningBodySchema = z.object({
    request: RequestObjectSchema.default({ priority: "normal" }),
    file: z.object({ uuid: FileUuidSchema }).strict(),
    source_language: LanguageCodeSchema.optional(),
    target_languages: z.array(LanguageCodeSchema).transform((languages) => [...new Set(languages)]).optional(),
    force: z.boolean().default(false),
}).strict();

const EnvelopeSchema = z.object({ uuid: z.uuid(), fired_at: z.iso.datetime({ offset: true }) });

/** The order `caption_file`, read tolerantly: a field this version does not know, at any level, is dropped. */
export const CaptionFileOrderSchema = EnvelopeSchema.extend({
    request: z.object({ uuid: z.uuid(), reference: ReferenceSchema.optional(), priority: z.enum(["high", "normal", "low"]).default("normal") }),
    file: z.object({ uuid: FileUuidSchema }),
    source_language: LanguageCodeSchema.optional(),
    target_languages: z.array(LanguageCodeSchema).transform((languages) => [...new Set(languages)]).optional(),
    force: z.boolean().optional(),
});

/** The order `cancel_captioning`. */
export const CancelCaptioningOrderSchema = EnvelopeSchema.extend({ request: z.object({ uuid: z.uuid() }) });

const FileManagerReplySchema = EnvelopeSchema.extend({
    request: z.object({ uuid: z.uuid(), reference: z.string().nullable().optional() }),
    requester: z.string(),
    file: z.object({ uuid: z.uuid() }),
});

const FileManagerFailureSchema = z.object({ reason_code: z.string(), message: z.string(), retryable: z.boolean() });

/** `read_grant_issued` of the file manager, in answer to `issue_read_grant`. */
export const ReadGrantIssuedSchema = FileManagerReplySchema.extend({
    grant: z.object({ uuid: z.uuid(), rendition: z.string(), url: z.url({ protocol: /^https?$/ }), expires_at: z.iso.datetime({ offset: true }) }),
});

/** `read_grant_refused` of the file manager, in answer to `issue_read_grant`. */
export const ReadGrantRefusedSchema = FileManagerReplySchema.extend({ failure: FileManagerFailureSchema });

/** `attachment_read` of the file manager, in answer to `read_attachment`. */
export const AttachmentReadSchema = FileManagerReplySchema.extend({
    attachment: z.object({ kind: z.string(), key: z.string(), language: z.string().nullable().optional() }),
    content: z.string(),
});

/** `attachment_read_refused` of the file manager, in answer to `read_attachment`. */
export const AttachmentReadRefusedSchema = FileManagerReplySchema.extend({ failure: FileManagerFailureSchema });

/** `attachment_stored` of the file manager, read only when it answers a `store_attachment` of this service. */
export const AttachmentStoredSchema = EnvelopeSchema.extend({
    request: z.object({ uuid: z.uuid(), reference: z.string().nullable().optional() }).optional(),
    requester: z.string().optional(),
    file: z.object({ uuid: z.uuid() }),
    attachment: z.object({ kind: z.string(), key: z.string() }),
});

/** `attachment_refused` of the file manager, in answer to `store_attachment`. */
export const AttachmentRefusedSchema = FileManagerReplySchema.extend({
    attachment: z.object({ kind: z.string(), key: z.string() }),
    failure: FileManagerFailureSchema,
});

/** `file_available` of the file manager: only what the captioning reads of it. */
export const FileAvailableSchema = EnvelopeSchema.extend({
    file: z.object({
        uuid: FileUuidSchema,
        library: z.object({ provider: z.string().max(40), external_id: z.string().max(255) }),
        name: textSchema(1024),
        media_type: z.string(),
    }),
    renditions: z.array(z.object({ key: z.string(), kind: z.string(), has_audio: z.boolean(), has_video: z.boolean(), size_bytes: z.number().nullable().optional() })).default([]),
    attachments: z.array(z.object({ kind: z.string(), key: z.string(), language: z.string().nullable().optional(), origin: z.string() })).optional(),
});

/** `file_deleted` of the file manager. */
export const FileDeletedSchema = EnvelopeSchema.extend({ file: z.object({ uuid: FileUuidSchema }) });

/** `file_created` of the file manager: the file exists and its content has not arrived. */
export const FileCreatedSchema = FileDeletedSchema;

/** `file_imported` of the file manager: only the status of the file is read, one of those its contract lists. */
export const FileImportedSchema = EnvelopeSchema.extend({
    file: z.object({ uuid: FileUuidSchema, status: z.enum(["pending_upload", "processing", "available", "failed"]) }),
});

/** `file_failed` of the file manager: the file will not become available. */
export const FileFailedSchema = EnvelopeSchema.extend({
    file: z.object({ uuid: FileUuidSchema }),
    failure: z.object({ reason_code: z.string(), message: z.string().optional() }),
});

/** `file_expired` of the file manager: the content did not arrive before its upload closed. */
export const FileExpiredSchema = EnvelopeSchema.extend({
    file: z.object({ uuid: FileUuidSchema }),
    expired_at: z.iso.datetime({ offset: true }).optional(),
});

const RequestReferenceSchema = z.object({ uuid: z.uuid(), reference: z.string().optional() });

const SegmentSchema = z.object({ start_ms: z.number().int().min(0), end_ms: z.number().int().min(0), text: z.string(), language: z.string().optional() });

/**
 * A stretch of the medium the transcription left out of the transcript, for
 * someone to check. The reason is read as any short code, so that one the
 * transcription service adds later is kept rather than refused.
 */
export const ReviewRangeSchema = z.object({ start_ms: z.number().int().min(0), end_ms: z.number().int().min(0), reason: z.string().min(1).max(40) });

/** A piece the translation left without translation, by its position in the content sent, for someone to check. */
export const ReviewItemSchema = z.object({ index: z.number().int().min(0), reason: z.string().min(1).max(40) });

/** `transcript.review`: a message or an answer that does not tell it has nothing to review. */
export const ReviewRangesSchema = z.array(ReviewRangeSchema).nullish().transform((ranges) => ranges ?? []);

/** `target.review`: a message or an answer that does not tell it has nothing to review. */
export const ReviewItemsSchema = z.array(ReviewItemSchema).nullish().transform((items) => items ?? []);

/** Which part of a result a message carries: its index, from 0, among `count`. */
const PartSchema = z.object({ index: z.number().int().min(0), count: z.number().int().min(1) }).refine((part) => part.index < part.count, { message: "index must be lower than count", path: ["index"] });

/** `transcription_completed`, or one of its parts. */
export const TranscriptionCompletedSchema = EnvelopeSchema.extend({
    request: RequestReferenceSchema,
    transcript: z.object({
        language: ReceivedLanguageSchema.nullable(),
        segment_count: z.number().int(),
        sha256: z.string(),
        part: PartSchema,
        segments: z.array(SegmentSchema),
        review: ReviewRangesSchema,
    }),
    metrics: z.object({ model: z.string().nullable().optional() }).optional(),
});

/** `transcription_failed`, with who has to act: `requester` when it rejected what was sent, `service` when it could not finish. */
export const TranscriptionFailedSchema = EnvelopeSchema.extend({
    request: RequestReferenceSchema,
    failure: z.object({ reason_code: z.string(), message: z.string(), retryable: z.boolean(), attempts: z.number().int().optional(), side: z.enum(["requester", "service"]).optional() }),
});

/** `transcription_started` or `translation_started`: only the request is read. */
export const WorkStartedSchema = EnvelopeSchema.extend({ request: RequestReferenceSchema });

/** `transcription_canceled` or `translation_canceled`: only the request is read. */
export const WorkCanceledSchema = WorkStartedSchema;

/** `media_requested`: the transcription service reached the turn of a request ordered without the address of its medium. */
export const MediaRequestedSchema = EnvelopeSchema.extend({ request: RequestReferenceSchema, attempt: z.number().int().min(1) });

/** `language_detected`. */
export const LanguageDetectedSchema = EnvelopeSchema.extend({ request: RequestReferenceSchema, language: ReceivedLanguageSchema });

/** `translation_completed`, or one of its parts. */
export const TranslationCompletedSchema = EnvelopeSchema.extend({
    request: RequestReferenceSchema,
    target: z.object({
        language: z.string(),
        routes: z.array(z.object({ model: z.string() })).default([]),
        item_count: z.number().int(),
        sha256: z.string(),
        part: PartSchema,
        content: z.object({ type: z.literal("segments"), items: z.array(SegmentSchema) }),
        review: ReviewItemsSchema,
    }),
});

/** `translation_failed`, for one target language or for the whole request. */
export const TranslationFailedSchema = EnvelopeSchema.extend({
    request: RequestReferenceSchema,
    target_language: z.string().optional(),
    failure: z.object({ reason_code: z.string(), message: z.string(), retryable: z.boolean() }),
});

/** `translation_request_completed`: `completed`, `partially_completed` or `failed`, with the failure of the whole request when none was done. */
export const TranslationRequestCompletedSchema = EnvelopeSchema.extend({
    request: RequestReferenceSchema,
    status: z.enum(["completed", "partially_completed", "failed"]).optional(),
    partial: z.boolean().optional(),
    failure: z.object({ reason_code: z.string(), message: z.string(), retryable: z.boolean() }).optional(),
    targets: z.array(z.object({ language: z.string(), status: z.enum(["done", "failed"]), reason_code: z.string().optional() })),
});

/** The position a cursor of `GET /v1/captionings` holds: the last captioning of the page before. */
export const CaptioningCursorSchema = z.object({ created_at: z.iso.datetime({ offset: true }), uuid: z.uuid() });

/** The statuses of a language, as the API names them. */
export const LanguageStatusSchema = z.enum(["pending", "ready", "storing", "held", "stored", "kept", "failed", "canceled"]);

/**
 * The filters of `GET /v1/captionings`, every one combinable with the
 * others: `language` alone finds the captionings that asked for that
 * target language; `language_status` the ones with at least one language in
 * that status; both together the ones whose language in that code is in that
 * status.
 */
export const CaptioningListQuerySchema = PageQuerySchema.extend({
    status: z.enum(["waiting", "transcription_requested", "transcribing", "transcribed", "translation_requested", "translating", "publishing", "needs_review", "completed", "failed", "canceled"]).optional(),
    reference: ReferenceSchema.optional(),
    reference_prefix: ReferenceSchema.optional(),
    file_uuid: z.uuid().optional(),
    language: LanguageCodeSchema.optional(),
    language_status: LanguageStatusSchema.optional(),
}).strict();

/** The optional body of `POST /v1/captionings/{uuid}/retranscribe`. */
export const RetranscribeBodySchema = z.object({
    transcript_mode: z.enum(["verbatim", "clean"]).optional(),
    region_max_seconds: z.number().gt(0).lte(600).optional(),
}).strict();

/** The language named in the path of `/v1/captionings/{uuid}/languages/{language}`. */
export const LanguagePathSchema = LanguageCodeSchema;
