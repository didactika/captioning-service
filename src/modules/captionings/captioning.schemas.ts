import { z } from "zod";
import { PageQuerySchema } from "../../types/api/api.schemas";

/** A language code as the catalogues write it: ISO 639-1 or 639-3, with an optional region. */
export const LanguageCodeSchema = z.string().trim().toLowerCase().regex(/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/, "must be a language code such as es or pt-br");

const RequestObjectSchema = z.object({
    uuid: z.uuid().optional(),
    reference: z.string().max(200).optional(),
    priority: z.enum(["high", "normal", "low"]).default("normal"),
}).strict();

/** The body of `POST /v1/captionings`, the same as the order without its envelope. */
export const CaptioningBodySchema = z.object({
    request: RequestObjectSchema.default({ priority: "normal" }),
    file: z.object({ uuid: z.uuid() }).strict(),
    source_language: LanguageCodeSchema.optional(),
    target_languages: z.array(LanguageCodeSchema).transform((languages) => [...new Set(languages)]).optional(),
}).strict();

const EnvelopeSchema = z.object({ uuid: z.uuid(), fired_at: z.iso.datetime({ offset: true }) });

/** The order `caption_file`. */
export const CaptionFileOrderSchema = EnvelopeSchema.extend({
    request: RequestObjectSchema.extend({ uuid: z.uuid() }),
    file: z.object({ uuid: z.uuid() }),
    source_language: LanguageCodeSchema.optional(),
    target_languages: z.array(LanguageCodeSchema).transform((languages) => [...new Set(languages)]).optional(),
});

/** The order `cancel_captioning`. */
export const CancelCaptioningOrderSchema = EnvelopeSchema.extend({ request: z.object({ uuid: z.uuid() }) });

/** `file_available` of the file manager: only what the captioning reads of it. */
export const FileAvailableSchema = EnvelopeSchema.extend({
    file: z.object({
        uuid: z.uuid(),
        library: z.object({ provider: z.string(), external_id: z.string() }),
        name: z.string(),
        media_type: z.string(),
        languages: z.array(z.string()).default([]),
    }),
    renditions: z.array(z.object({ key: z.string(), kind: z.string(), has_audio: z.boolean(), has_video: z.boolean(), size_bytes: z.number().nullable().optional() })).default([]),
});

/** `file_deleted` of the file manager. */
export const FileDeletedSchema = EnvelopeSchema.extend({ file: z.object({ uuid: z.uuid() }) });

const RequestReferenceSchema = z.object({ uuid: z.uuid(), reference: z.string().optional() });

const SegmentSchema = z.object({ start_ms: z.number().int(), end_ms: z.number().int(), text: z.string(), language: z.string().optional() });

/** `transcription_completed`, or one of its parts. */
export const TranscriptionCompletedSchema = EnvelopeSchema.extend({
    request: RequestReferenceSchema,
    transcript: z.object({
        language: z.string().nullable(),
        segment_count: z.number().int(),
        sha256: z.string(),
        part: z.object({ index: z.number().int().min(0), count: z.number().int().min(1) }),
        segments: z.array(SegmentSchema),
    }),
    metrics: z.object({ model: z.string().nullable().optional() }).optional(),
});

/** `transcription_failed`. */
export const TranscriptionFailedSchema = EnvelopeSchema.extend({
    request: RequestReferenceSchema,
    failure: z.object({ reason_code: z.string(), message: z.string(), retryable: z.boolean() }),
});

/** `language_detected`. */
export const LanguageDetectedSchema = EnvelopeSchema.extend({ request: RequestReferenceSchema, language: z.string() });

/** `translation_completed`, or one of its parts. */
export const TranslationCompletedSchema = EnvelopeSchema.extend({
    request: RequestReferenceSchema,
    target: z.object({
        language: z.string(),
        routes: z.array(z.object({ model: z.string() })).default([]),
        item_count: z.number().int(),
        sha256: z.string(),
        part: z.object({ index: z.number().int().min(0), count: z.number().int().min(1) }),
        content: z.object({ type: z.literal("segments"), items: z.array(SegmentSchema) }),
    }),
});

/** `translation_failed`, for one target language or for the whole request. */
export const TranslationFailedSchema = EnvelopeSchema.extend({
    request: RequestReferenceSchema,
    target_language: z.string().optional(),
    failure: z.object({ reason_code: z.string(), message: z.string(), retryable: z.boolean() }),
});

/** `translation_request_completed`. */
export const TranslationRequestCompletedSchema = EnvelopeSchema.extend({
    request: RequestReferenceSchema,
    targets: z.array(z.object({ language: z.string(), status: z.enum(["done", "failed"]), reason_code: z.string().optional() })),
});

/** The filters of `GET /v1/captionings`. */
export const CaptioningListQuerySchema = PageQuerySchema.extend({
    status: z.enum(["waiting", "transcribing", "translating", "completed", "failed", "canceled"]).optional(),
    reference: z.string().max(200).optional(),
    file_uuid: z.uuid().optional(),
}).strict();

export type CaptioningBody = z.infer<typeof CaptioningBodySchema>;

export type CaptionFileOrder = z.infer<typeof CaptionFileOrderSchema>;

export type FileAvailable = z.infer<typeof FileAvailableSchema>;

export type TranscriptionCompleted = z.infer<typeof TranscriptionCompletedSchema>;

export type TranslationCompleted = z.infer<typeof TranslationCompletedSchema>;

export type CaptioningListQuery = z.infer<typeof CaptioningListQuerySchema>;
