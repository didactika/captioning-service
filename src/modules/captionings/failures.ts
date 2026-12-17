import type { FailureStage, TrackFailureCause } from "../../types/captionings/failure.types";
import type { ReceivedFailure } from "../../types/captionings/inbound.types";
import type { FailureBody, TrackFailureBody } from "../../types/events/event.types";

/**
 * The one taxonomy of failures: every `reason_code` is `<stage>_<cause>`, its
 * stage travels next to it, and `retryable` follows one rule.
 *
 * `retryable` says whether asking again for the captioning of the file, with
 * a new `request.uuid`, may succeed; nothing retries by itself because of it.
 * It is true for the causes that pass (a service unavailable or busy, a
 * deadline, attempts spent, a cancellation nobody here asked for, a captioning
 * of the file in progress) and for the failures another service declares
 * retryable; false for the rest. The failure of a language always says
 * `retryable: false`, since it speaks of asking again for the whole
 * captioning: a failed language is asked for again on its own with
 * `POST /v1/captionings/{uuid}/languages/{language}/retry`, whatever it says.
 */
export default class Failures {
    /** The causes that a new request may not meet again. */
    private static readonly TRANSIENT: ReadonlySet<string> = new Set([
        "unavailable",
        "busy",
        "timeout",
        "retries_exhausted",
        "canceled",
        "order_undelivered",
        "captioning_in_progress",
        "result_mismatch",
        "not_reported",
        "internal_error",
        "media_access_denied",
    ]);

    /** The longest `reason_code` written. */
    private static readonly MAX_CODE = 80;

    /**
     * A failure of a stage.
     *
     * @param stage - The stage.
     * @param cause - The cause, without the stage.
     * @param message - What happened.
     * @param retryable - Whether a new request may succeed; by the rule of the class when left out.
     * @returns The failure.
     */
    public static of(stage: FailureStage, cause: string, message: string, retryable?: boolean): FailureBody {
        const clean = Failures.cause(stage, cause);

        return { stage, reason_code: `${stage}_${clean}`.slice(0, Failures.MAX_CODE), message, retryable: retryable ?? Failures.TRANSIENT.has(clean) };
    }

    /**
     * A failure another service told: its code under the stage, and whether
     * asking again can work. When it says the request was rejected
     * (`side: requester`: the medium, its address or its languages were not
     * acceptable), its own word stands, since a new request sends the same
     * file; when it could not finish (`side: service`) or does not say, a
     * cause that passes is retryable too.
     *
     * @param stage - The stage of that service.
     * @param failure - What it told.
     * @returns The failure.
     */
    public static remote(stage: FailureStage, failure: ReceivedFailure): FailureBody {
        const passes = failure.side !== "requester" && Failures.TRANSIENT.has(Failures.cause(stage, failure.reason_code));

        return Failures.of(stage, failure.reason_code, failure.message, failure.retryable || passes);
    }

    /**
     * The failure of a captioning whose file will never be available: the
     * file manager gave it up (`file_failed`), its content did not arrive
     * before its upload closed (`file_expired`), or it was deleted before the
     * captioning started (`file_deleted`). Not retryable: a new request for
     * the same file meets the same file.
     *
     * @param status - What became of the file.
     * @param reason - Why it failed, as the file manager tells it, when it does.
     * @returns The failure.
     */
    public static ofFile(status: "failed" | "expired" | "deleted", reason: string | null): FailureBody {
        if (status === "failed") return Failures.of("file_manager", "file_failed", `The file manager gave the file up${reason ? ` (${reason})` : ""}: its content will never be available.`, false);
        if (status === "expired") return Failures.of("file_manager", "file_expired", "The content of the file did not arrive before the file manager closed its upload.", false);

        return Failures.of("file_manager", "file_deleted", "The file was deleted before the captioning started.", false);
    }

    /**
     * The failure of a track.
     *
     * @param failure - Why.
     * @param cause - Whether the track failed by itself or with its captioning.
     * @returns The failure of the track, never retryable.
     */
    public static ofTrack(failure: FailureBody, cause: TrackFailureCause): TrackFailureBody {
        return { ...failure, retryable: false, cause };
    }

    /**
     * The failure a captioning ends with when none of its languages could be
     * stored: the failure of its original when it failed by itself,
     * otherwise the first failed translation, by language.
     *
     * @param tracks - The tracks, with their kind, language and failure.
     * @returns The failure, or a failure of the captioning when no track says why.
     */
    public static strongest(tracks: readonly { kind: string; language: string; failure: unknown }[]): FailureBody {
        const failed = tracks
            .map((track) => ({ track, failure: track.failure as TrackFailureBody | null }))
            .filter((one): one is { track: typeof one.track; failure: TrackFailureBody } => one.failure !== null && typeof one.failure.reason_code === "string")
            .sort((one, other) => Number(one.track.kind !== "original") - Number(other.track.kind !== "original") || one.track.language.localeCompare(other.track.language));
        const chosen = failed.find((one) => one.failure.cause !== "captioning") ?? failed[0];

        if (!chosen) return Failures.of("captioning", "no_track_stored", "No language could be stored.", false);

        const stage = chosen.failure.stage ?? "captioning";
        const cause = chosen.failure.reason_code.startsWith(`${stage}_`) ? chosen.failure.reason_code.slice(stage.length + 1) : chosen.failure.reason_code;

        return Failures.of(stage, cause, `No language could be stored. The ${chosen.track.kind} language (${chosen.track.language}) failed: ${chosen.failure.message}`);
    }

    /**
     * A failure from a `reason_code` alone, its stage read from its first part.
     *
     * @param code - The `reason_code`, `<stage>_<cause>`.
     * @param message - What happened.
     * @returns The failure; of the stage `captioning` when the code names no stage.
     */
    public static fromCode(code: string, message: string): FailureBody {
        const stage = Failures.STAGES.find((one) => code.startsWith(`${one}_`)) ?? "captioning";

        return Failures.of(stage, code, message);
    }

    /** Every stage, the longest names first so that `file_manager` is not read as another. */
    private static readonly STAGES: readonly FailureStage[] = ["file_manager", "transcription", "translation", "publication", "captioning", "request", "review"];

    /**
     * The stage of a service, as it is named in failures.
     *
     * @param service - The name of the service: `file-manager`, `transcription` or `translation`.
     * @returns The stage.
     */
    public static stageOf(service: string): FailureStage {
        if (service === "transcription" || service === "translation") return service;

        return "file_manager";
    }

    /**
     * A cause written as the taxonomy wants it: lowercase letters, digits and
     * underscores, without the stage repeated in front.
     *
     * @param stage - The stage.
     * @param cause - The cause as given.
     * @returns The cause.
     */
    private static cause(stage: FailureStage, cause: string): string {
        const clean = cause.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || "failed";

        return clean.startsWith(`${stage}_`) ? clean.slice(stage.length + 1) : clean;
    }
}
