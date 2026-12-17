import type { Captioning, Track } from "@prisma/client";
import { CaptioningLedger } from "./captioning-ledger";
import type { HistoryEntry } from "../../types/captionings/captioning-ledger.types";
import type { WaitingOn } from "../../types/captionings/waiting.types";
import type { FailureBody, TrackFailureBody } from "../../types/events/event.types";
import type { CaptioningView, LanguageView } from "../../types/captionings/captionings.types";
import type { LibraryReference } from "../../types/clients/file-manager.types";
import type { TranscriptMode } from "../../types/captionings/review.types";

/** Turns rows into what the API answers. */
export default class CaptioningViews {
    /**
     * A captioning as the API shows it, with the identifiers of the requests it
     * sent to the other services, what it waits for and until when, so that
     * its whole path can be followed, and what the transcription and the
     * translations reported for someone to check.
     *
     * @param captioning - The row.
     * @param tracks - Its languages.
     * @returns The view.
     */
    public static captioning(captioning: Captioning, tracks: readonly Track[]): CaptioningView {
        return {
            uuid: captioning.uuid,
            reference: captioning.reference,
            priority: captioning.priority,
            source: captioning.source,
            status: captioning.status.toLowerCase(),
            file: { uuid: captioning.fileUuid, library: CaptioningViews.library(captioning), name: captioning.fileName },
            source_language: captioning.sourceLanguage,
            language: captioning.language,
            target_languages: captioning.targets as unknown as string[],
            transcription: { uuid: captioning.transcriptionUuid, finished_at: captioning.transcribedAt?.toISOString() ?? null, mode: (captioning.transcriptMode ?? null) as TranscriptMode | null, region_max_seconds: captioning.regionMaxSeconds },
            translation: { uuid: captioning.translationUuid },
            languages: tracks.map((track) => CaptioningViews.language(track)),
            review: CaptioningLedger.reviewOf(captioning),
            failure: (captioning.failure ?? null) as unknown as FailureBody | null,
            waiting_on: captioning.waitingOn as WaitingOn,
            deadline_at: captioning.deadlineAt?.toISOString() ?? null,
            last_progress_at: captioning.lastProgressAt?.toISOString() ?? null,
            history: captioning.history as unknown as HistoryEntry[],
            created_at: captioning.createdAt.toISOString(),
            started_at: captioning.startedAt?.toISOString() ?? null,
            finished_at: captioning.finishedAt?.toISOString() ?? null,
        };
    }

    /**
     * A language of a captioning as the API shows it: a record with its own
     * uuid, status, history, failure and attempts.
     *
     * @param track - The row.
     * @returns The view.
     */
    public static language(track: Track): LanguageView {
        return {
            uuid: track.uuid,
            language: track.language,
            kind: track.kind,
            status: track.status.toLowerCase(),
            key: track.key,
            model: track.model,
            sha256: track.sha256,
            failure: (track.failure ?? null) as unknown as TrackFailureBody | null,
            attempts: track.attempts,
            translation: { uuid: track.translationUuid },
            content_kept: track.content !== null,
            history: (Array.isArray(track.history) ? track.history : []) as unknown as HistoryEntry[],
            stored_at: track.storedAt?.toISOString() ?? null,
        };
    }

    /**
     * The library of the file of a captioning, as the file manager names it;
     * null while the captioning has not been told it.
     *
     * @param captioning - The row.
     * @returns The library, or null.
     */
    private static library(captioning: Pick<Captioning, "libraryProvider" | "libraryExternalId">): LibraryReference | null {
        return captioning.libraryProvider !== null && captioning.libraryExternalId !== null
            ? { provider: captioning.libraryProvider, external_id: captioning.libraryExternalId }
            : null;
    }
}
