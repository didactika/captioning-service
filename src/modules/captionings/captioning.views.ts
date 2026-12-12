import type { Captioning, Track } from "@prisma/client";
import type { HistoryEntry } from "./captioning-ledger";
import type { FailureBody } from "../../types/events/event.types";

/** A track of a captioning, as the API shows it. */
export interface TrackView {
    language: string;
    kind: string;
    status: string;
    key: string | null;
    model: string | null;
    sha256: string | null;
    failure: FailureBody | null;
    stored_at: string | null;
}

/** A captioning as the API shows it. */
export interface CaptioningView {
    uuid: string;
    reference: string | null;
    priority: string;
    source: string;
    status: string;
    file: { uuid: string; library: string | null; name: string | null };
    source_language: string | null;
    language: string | null;
    target_languages: string[];
    transcription: { uuid: string | null };
    translation: { uuid: string | null };
    tracks: TrackView[];
    failure: FailureBody | null;
    history: HistoryEntry[];
    created_at: string;
    started_at: string | null;
    finished_at: string | null;
}

/** Turns rows into what the API answers. */
export default class CaptioningViews {
    /**
     * A captioning as the API shows it, with the identifiers of the requests it
     * sent to the other services, so that its whole path can be followed.
     *
     * @param captioning - The row.
     * @param tracks - Its tracks.
     * @returns The view.
     */
    public static captioning(captioning: Captioning, tracks: readonly Track[]): CaptioningView {
        return {
            uuid: captioning.uuid,
            reference: captioning.reference,
            priority: captioning.priority,
            source: captioning.source,
            status: captioning.status.toLowerCase(),
            file: { uuid: captioning.fileUuid, library: captioning.library, name: captioning.fileName },
            source_language: captioning.sourceLanguage,
            language: captioning.language,
            target_languages: captioning.targets as unknown as string[],
            transcription: { uuid: captioning.transcriptionUuid },
            translation: { uuid: captioning.translationUuid },
            tracks: tracks.map((track) => ({
                language: track.language,
                kind: track.kind,
                status: track.status.toLowerCase(),
                key: track.key,
                model: track.model,
                sha256: track.sha256,
                failure: (track.failure ?? null) as unknown as FailureBody | null,
                stored_at: track.storedAt?.toISOString() ?? null,
            })),
            failure: (captioning.failure ?? null) as unknown as FailureBody | null,
            history: captioning.history as unknown as HistoryEntry[],
            created_at: captioning.createdAt.toISOString(),
            started_at: captioning.startedAt?.toISOString() ?? null,
            finished_at: captioning.finishedAt?.toISOString() ?? null,
        };
    }
}
