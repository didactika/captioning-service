/**
 * What a captioning waits for now, besides its status:
 *
 * - `none`: nothing outside the status itself (it is being transcribed or translated, or it ended).
 * - `file_manager.file`: the file, whose content has not arrived yet or which its provider still prepares.
 * - `file_manager.read_grant`: the read grant asked of the file manager.
 * - `file_manager.attachment`: the answer of the file manager about the caption a person wrote.
 * - `transcription.queue`: its turn in the queue of the transcription service.
 * - `transcription.media`: the transcription service asked for the medium, which is being handed over.
 * - `translation.queue`: its turn in the queue of the translation service.
 * - `file_manager.store`: the answer of the file manager to the stores of its tracks.
 * - `captioning.job`: a job of this service, queued or running.
 * - `captioning.review`: the decision of a person about what the transcription or a translation reported.
 */
export type WaitingOn =
    | "none"
    | "file_manager.file"
    | "file_manager.read_grant"
    | "file_manager.attachment"
    | "transcription.queue"
    | "transcription.media"
    | "translation.queue"
    | "file_manager.store"
    | "captioning.job"
    | "captioning.review";
