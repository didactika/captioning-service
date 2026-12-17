import { Injectable } from "@nestjs/common";
import { ProcessType } from "@prisma/client";
import type { ProcessDetailsByType } from "../../types/queue/process-details.types";
import type {
    ProcessIdentity,
    ProcessIdentityReader,
    ProcessIdentityReaders,
    ProcessIdentityResolver,
} from "../../types/queue/process-identity.types";

/**
 * What makes two jobs the same job, per type: a second job with the same
 * identity is not queued while the first one is unfinished.
 */
@Injectable()
export class ProcessIdentityRegistry implements ProcessIdentityResolver {
    private static readonly READERS: ProcessIdentityReaders = {
        [ProcessType.CAPTIONING_START]: ({ captioningUuid, grant }) => [captioningUuid, grant ? "granted" : "start"],
        [ProcessType.MEDIA_PROVISION]: ({ captioningUuid, grant }) => [captioningUuid, grant ? "granted" : "ask"],
        [ProcessType.REMOTE_CANCELLATION]: ({ captioningUuid, grantUuids }) => [captioningUuid, ...(grantUuids ?? [])],
        [ProcessType.TRANSCRIPTION_POLL]: ({ captioningUuid }) => [captioningUuid],
        [ProcessType.TRANSCRIPT_READY]: ({ captioningUuid }) => [captioningUuid],
        [ProcessType.TRANSLATION_POLL]: ({ captioningUuid }) => [captioningUuid],
        [ProcessType.TRANSLATION_READY]: ({ captioningUuid, language }) => [captioningUuid, language],
        [ProcessType.TRACK_PUBLICATION]: ({ captioningUuid, language }) => [captioningUuid, language],
        [ProcessType.RETRANSLATION]: ({ captioningUuid, language }) => [captioningUuid, language],
        [ProcessType.RETENTION_CLEANUP]: ({ target }) => [target],
    };

    /**
     * The identity of a job.
     *
     * @param type - The type of the job.
     * @param details - Its details.
     * @returns The identity.
     */
    public identityOf<T extends ProcessType>(type: T, details: ProcessDetailsByType[T]): ProcessIdentity {
        const reader = ProcessIdentityRegistry.READERS[type] as ProcessIdentityReader<T>;

        return reader(details);
    }
}
