---
title: Use cases
summary: Who uses the service and for what, as seven use cases, with the business rules that govern each one.
order: 20
---

# Use cases

This document lists who uses the service, the seven use cases and the rules that govern them. The rules are numbered `BR-1` to `BR-14`; [Traceability](../implementation/traceability.md) points each one to the code and the tests.

| Actor | Who |
|---|---|
| Requester | An application or a person with a service key or a token |
| Ordering service | A service that sends orders on the message bus and listens to the events |
| File manager | The service that keeps the files, announces them, gives read grants and stores captions |
| Transcription service, translation service | The services that do the work of each step |
| Operator | Whoever runs the service |

## UC-1 Caption a new medium on its own

The file manager announces a new file with `file_available`. When automatic captioning is on and the file qualifies, the service starts its captioning into the default languages.

- **BR-1** A new medium is captioned only when `AUTO_CAPTION` is on, its media type begins with one of `CAPTION_MEDIA_TYPES`, one of its renditions has audio and it has no captioning in progress. The lightest rendition with audio is used; a file with exactly one language takes it as the language of the speech.

## UC-2 Ask for a captioning

The requester, through the API, or the ordering service, through the order `caption_file`, names a file and optionally the language of the speech, the target languages and a priority. The service stores the captioning and queues its start.

- **BR-2** A repeated `request.uuid` creates no new work; one used by another requester is refused, unless the caller sees every captioning. A file never has two captionings in progress: the API refuses with `409 captioning_in_progress`, an order fails with `captioning_in_progress`, a new announcement is left alone.
- **BR-3** The target languages are those asked for, or `DEFAULT_TARGET_LANGUAGES`, counted once each and at most `MAX_TARGETS`: the API refuses more, an order fails with `too_many_languages`, automatic captioning takes the first `MAX_TARGETS` of the defaults.
- **BR-4** With `EXISTING_AUTO_CAPTIONS=keep`, a file whose automatic captions the service stored is captioned again only with `force`: the API refuses, the order fails with `auto_captions_exist`, a new announcement is left alone.

## UC-3 Caption

The worker gets a read grant of the audio, has the transcription service transcribe it, writes the original track, has the translation service translate it, and stores every track in the file manager.

- **BR-5** The read grant is made just before the transcription is asked for, for `MEDIA_GRANT_SECONDS`, and renewed when the transcription service cannot read it, up to `MEDIA_GRANT_RENEWALS` times.
- **BR-6** At most `TRANSCRIPTION_MAX_IN_FLIGHT` captionings are transcribing and `TRANSLATION_MAX_IN_FLIGHT` translating; the others wait without spending attempts.
- **BR-7** A result that arrives in parts is joined in order and checked against its fingerprint before it is used.
- **BR-8** The language of the speech gets the original track; every other target language gets a translated track. A medium without speech completes with no tracks.
- **BR-9** Each track is stored by its own job, named by `CAPTION_KEY_TEMPLATE` and `CAPTION_LABEL_TEMPLATE`, as WebVTT. A language that cannot be translated fails only its own track.
- **BR-10** A track is written only if no caption has its key, or if the caption there was generated and has not changed. A caption of a person is never replaced; the track ends `kept`.
- **BR-11** A captioning ends `completed` when at least one track is stored or kept, or the medium had no speech; `failed` otherwise.

## UC-4 Follow

The requester reads a captioning, with its status, tracks, history and the identifiers of the requests sent to the other services, or lists its captionings by status, reference or file.

- **BR-12** A requester sees only its own captionings unless it has `captionings:read_all`; a captioning of another answers `404`.

## UC-5 Cancel

The requester cancels a captioning through the API or the order `cancel_captioning`; the file manager deletes the file.

- **BR-13** A captioning in progress is canceled with its open tracks; the transcription or translation in progress is canceled too, by orders on the bus or, with `SERVICES_TRANSPORT=api`, through their API. A cancellation that arrives before its order leaves the captioning canceled. A captioning that has ended stays as it is.

## UC-6 Integrate through the bus

The ordering service sends orders and listens to the events; the service talks to the other three by orders and events, through their APIs, or both.

- **BR-14** Every message taken is applied once through an inbox, and the same state is reached in any order; the subscriber never calls the network. Every message sent is written to an outbox in the same transaction as its change.

## UC-7 Operate

The operator watches health, the queue, the metrics and the alerts, and the service deletes what passed its retention.

This use case has no rule of its own. The service behaves as follows: a job that runs out of attempts fails its track or its captioning and raises `notification_generated` in the same transaction; another service that is busy makes a job wait without spending an attempt; every kind of record is deleted after its `RETENTION_*` period.
