---
id: DOM
status: draft
origin: code
sourceOfTruth: code
---

# Domain model

## Purpose

Captioning a library of videos joins three jobs that belong to three domains: storing files, turning speech into text and translating text. Done inside any one of those services, the joining ties it to the other two; done by hand, it does not scale to a library; done without care, it overwrites the captions a person wrote, or floods the engines with more work than they can take. The service makes caption tracks for every audio and video of a file manager, in the languages chosen, without ever replacing a caption written by a person. This model names the concepts behind that work.

## Hierarchy of entities

The vertical position of an entity expresses its importance to the project objective. It is not UML inheritance or composition.

| Level | Meaning | Entities | Why they are here |
| --- | --- | --- | --- |
| 1 | Core: the project cannot exist without them | Captioning | The service exists to carry the captioning of one file from its start to its tracks. |
| 2 | Structural: depend directly on the core | File, Language (track), Remote request | A captioning captions one file, produces one language record (its track) per language and asks the other services for work. |
| 3 | Detail: qualify or specialise level 2 | Rendition, Result part, Job, Review entry | The audio is read from one rendition; the answers of the other services arrive in parts; each step is a job; what the other services could not do well is kept for a person to check. |
| 4 | Support: catalogues, audit, configuration | Read grant, Credential, Message keys, Message | They decide how the audio is reached, who may ask and how the services talk. |

## Diagrams

![Domain model](./domain-model.svg)

![Simplified domain model](./domain-model-simple.svg)

## Entity dictionary

| Entity | Level | Definition | Key attributes | Omitted attributes and why |
| --- | --- | --- | --- | --- |
| Captioning | 1 | The work of making the caption tracks of one file, from the API, an order or an announcement of the file manager. | `uuid`, `reference`, `priority`, `source`, `status`, `history`, `targets`, `failure`, `review`, the transcription options a review asked for (`transcript_mode`, `region_max_seconds`) | The requests sent and the counters are in the [data model](../design/data-model/data-model.svg). |
| File | 2 | An audio or video of the file manager. The service only names it; it never reads it. | `uuid`, `media_type`, library, name | Kept by the file manager; the captioning copies only what it needs. |
| Language (track) | 2 | One language of a captioning, a record with a life of its own: `original` for the language of the speech, sharing the one transcription of the captioning, `translated` for the others, translated from the original. A language whose text a review must check is `held` and is not stored until it is approved; a `failed` one may be retried on its own. | `uuid` (derived from the captioning and the language), `language`, `kind`, `status`, `history`, `failure`, `attempts`, `translation_uuid`, `key`, `sha256`, `model` | The WebVTT text of a translation is emptied once it is stored or failed; the text of the original is kept while a language is failed (RN-029). |
| Remote request | 2 | The transcription or translation the captioning asked for, named by the `request.uuid` it sent. | service, `request.uuid` | Kept as two columns of the captioning; the translation of a language asked for again is named on its language record. |
| Rendition | 3 | One version of the file; the lightest one with audio is transcribed. | `key`, `has_audio`, size | |
| Result part | 3 | One part of a transcript or of one language of a translation, kept until all have arrived. | `origin`, `index`, `count`, segments, fingerprint | Deleted once the parts are joined. |
| Job | 3 | One unit of work in the queue: start, poll, ready, publication, retranslation, remote cancellation or retention. | `type`, `status`, `attempts`, `available_at` | |
| Review entry | 3 | One stretch of the medium that the transcription service left out of the transcript (`repetition`) or that the translation service left without translation (`broken`), kept for a person to check. | `stage` (`transcription` or `translation`), `language`, `start_ms`, `end_ms`, `reason` | Kept as the `review` list of the captioning, sorted by stage, language and start; a translation is mapped to the times of the segment it names. |
| Read grant | 4 | A short-lived address of one rendition, given by the file manager to the transcription service. | url, expiry | Never stored; it can travel sealed. |
| Credential | 4 | A service key or a token that names a requester and carries scopes. | id, scopes, expiry | Only the hash of a service key is kept, in a file. |
| Message keys | 4 | The Ed25519 key a service signs its messages with and the X25519 key it opens sealed fields with. | namespace, types, public key | Kept in files; the `keys` command creates them and stores nothing. |
| Message | 4 | An order or an event received or sent on the bus. | type, `uuid`, `fired_at` | Kept by the messaging library. |

## Business rules

| ID | Rule | Entities | Source |
| --- | --- | --- | --- |
| RN-001 | A new medium is captioned only when `AUTO_CAPTION` is on, its media type begins with one of `CAPTION_MEDIA_TYPES`, one of its renditions has audio and it has no captioning in progress; the lightest rendition with audio is used, and the language of the speech is detected. | Captioning, File, Rendition | `CaptioningsService.fromFileAvailable` |
| RN-002 | A repeated `request.uuid` creates no new work; one used by another requester is refused, unless the caller sees every captioning. | Captioning | `CaptioningsService.create`, `repeated` |
| RN-003 | A file never has two captionings in progress, `needs_review` included: the API refuses with `409 captioning_in_progress`, an order fails with `request_captioning_in_progress`, a new announcement is left alone. | Captioning, File | `AdmissionPolicy.refusal`, unique index `captioning_one_active_per_file` |
| RN-004 | The target languages are those asked for, or `DEFAULT_TARGET_LANGUAGES`, counted once each and at most `MAX_TARGETS`: the API refuses more, an order fails with `request_too_many_languages`, automatic captioning takes the first `MAX_TARGETS`. | Captioning | `CaptioningsService.submit`, `refusalOf` |
| RN-005 | With `EXISTING_AUTO_CAPTIONS=keep`, a file whose automatic captions the service stored is captioned again only with `force`. | Captioning, Track | `CaptioningsService.keeps` |
| RN-006 | The read grant is made just before the transcription is asked for, for `MEDIA_GRANT_SECONDS`, and renewed when the transcription service cannot read it, up to `MEDIA_GRANT_RENEWALS` times. | Read grant | `StartRunner`, `InboundService.transcriptionFailed` |
| RN-007 | Every captioning is sent at once; the transcription and translation services keep the queues. By the bus the medium is given only when the transcription service asks for it, with a grant of `MEDIA_GRANT_SECONDS`. | Captioning, Job | `StartRunner`, `MediaProvisionRunner` |
| RN-008 | A result that arrives in parts is joined in order and checked against its fingerprint before it is used. | Result part | `TranscriptReadyRunner`, `TranslationReadyRunner`, `SegmentFingerprint` |
| RN-009 | The language of the speech gets the original track; every other target language gets a translated track; a medium without speech completes with no tracks. | Track | `TranscriptReadyRunner`, `CaptioningLedger.completeWithoutSpeech` |
| RN-010 | Each track is stored by its own job, named by `CAPTION_KEY_TEMPLATE` and `CAPTION_LABEL_TEMPLATE`, as WebVTT; a language that cannot be translated fails only its own track. | Track, Job | `TrackPublicationRunner`, `TrackNaming` |
| RN-011 | A track is written only if no caption has its key, or if the caption there was generated and has not changed; a caption of a person is never replaced, and the track ends `kept`. | Track | `TrackPublicationRunner` |
| RN-012 | A captioning ends `completed` once every language ended and at least one is stored or kept, or the medium had no speech, with the number that failed in its history; `failed` when none is, with the reason of its strongest language. `completed_with_failures` is no longer produced; each language keeps its own outcome. It never ends while a language is `held`: with every other language ended it waits in `needs_review` (RN-021). Its row is locked before every change, so two languages ending at once close it once. | Captioning, Language | `CaptioningLedger.settle`, `close` |
| RN-013 | A requester sees only its own captionings unless it holds `captionings:read_all`; a captioning of another answers `404`. It cancels only its own and never takes the `request.uuid` of another, whatever its scopes. | Captioning, Credential | `CaptioningsService.visible` |
| RN-014 | A captioning in progress, `needs_review` included, is canceled with its open and held tracks and the transcription or translation it asked for; a cancellation that arrives before its order leaves the captioning canceled; a captioning that has ended stays as it is. | Captioning, Remote request | `CaptioningLedger.cancel`, `RemoteCancellationRunner` |
| RN-015 | Every message taken is applied once through an inbox and the same state is reached in any order; the subscriber never calls the network; every message sent is written to an outbox in the transaction of its change. | Message | `OrderSubscriberService`, `EventOutbox` |
| RN-016 | A job that runs out of attempts fails its track, for a job of one track, or its captioning, and raises `notification_generated` in the same transaction. | Job, Track, Captioning | `ServiceWorker` |
| RN-017 | With signature checks on, an unsigned, altered or foreign message is rejected; with encryption required, a field expected sealed in clear is rejected. | Message, Read grant | `MessageGuard` |
| RN-018 | A service key removed from `AUTH_KEYS_FILE` stops being accepted without restarting. | Credential | `ServiceKeyStore` |
| RN-019 | Another service that is busy makes a job wait without spending an attempt; a missing resource fails with `<service>_not_found` and another refusal with `<service>_rejected`. | Job, Remote request | `ServiceOutcomes` |
| RN-020 | What the transcription (`transcript.review`) or a translation (`target.review`) reports is kept in the `review` of the captioning, and the tracks it concerns are `held` instead of stored: every track when the transcription reported something, since every translation comes from that text; only its own track when a translation did. The other tracks are stored as usual. | Captioning, Track, Review entry | `TranscriptReadyRunner`, `TranslationReadyRunner`, `CaptioningLedger.trackReady` |
| RN-021 | Once every text is ready, some tracks are `held` and every other track ended, the captioning waits in `needs_review` (`waiting_on` `captioning.review`): it has no deadline, the sweeper and the resend of undelivered orders leave it alone, its read grants are revoked, the parts of its results are deleted, and `captioning_review_required` tells what to check. | Captioning, Read grant, Message | `CaptioningLedger.reviewRequired`, `CaptioningSweeper` |
| RN-022 | Only a captioning in `needs_review` can be decided, checked on its locked row so two decisions at once are taken once; any other status answers `409 not_in_review`. `approve` moves it to `publishing` and stores the held tracks; `retranscribe` discards its tracks, result parts and review and starts it again in `waiting` with the same uuid, targets and priority and new request names; `reject` fails each held language with `review_rejected` and the captioning then ends by RN-012. A retranscription may carry a transcript mode and a longest region, kept on the captioning and sent with every later transcription (RN-031). | Captioning, Track, Remote request | `CaptioningLedger.approved`, `retranscribed`, `rejected` |
| RN-023 | A decision needs the scope `captionings:review` and acts on the captioning of any requester; it is recorded in the audit log as `approve_captioning`, `retranscribe_captioning` or `reject_captioning`. | Captioning, Credential | `CaptioningsController`, `CaptioningsService.review` |
| RN-024 | The name of every request to the other services counts the retranscriptions, so a captioning sent back to the transcription gets new work, while a retry of the same step never pays twice. | Remote request | `RequestUuids.of` |
| RN-025 | A result or message without `review` means there is nothing to check, so older versions of the transcription and translation services keep working. A transcript whose every word was left out for review is not taken for a medium without speech: its empty original track is held and nothing is translated. | Review entry, Track | `OrderSubscriberService`, `TranscriptReadyRunner` |
| RN-026 | Every language of a captioning has a `uuid` derived from the captioning and the language (a UUID version 5), the same on every retry and in every event about it; the migration gave the languages that existed before the same uuid. | Language | `RequestUuids.language` |
| RN-027 | Every move of a language is written by the ledger in its own `history` (`{status, at, reason?}`, by the clock of the database); it publishes `caption_published` when stored or kept, `caption_failed` when failed and `caption_canceled` when canceled, each naming the language by its uuid. | Language, Message | `CaptioningLedger.moveTracks`, `failTracks`, `closeTracks` |
| RN-028 | Only a `failed` language can be retried, by the requester of the captioning, on its locked row, so two retries at once translate once (`409 language_not_failed` for the second). A translation is translated again from the text of the original, with a request uuid that counts its attempts; the original is stored again. A captioning that ended or waits for a review is reopened (`translation_requested` or `publishing`) and ends again by RN-012; one whose file has another captioning in progress is not (`409 captioning_in_progress`). A language a review rejected, a captioning without the text of its speech, or one whose transcription failed, cannot be retried (`409 language_not_retryable`). | Language, Captioning, Remote request | `CaptioningLedger.languageRetried`, `RetranslationRunner` |
| RN-029 | The text of a translation is forgotten once it is stored or failed. The text of the original, also the caption of a person it was translated from, is kept while any language of the captioning is failed, and forgotten once every language ended without a failure, or with the captioning by the retention. It can be read, as WebVTT, while it is kept. | Language | `CaptioningLedger.releaseText`, `forgetTranslations`, `CaptioningsService.content` |
| RN-030 | The text of a language is read by the requester of its captioning, by whoever holds `captionings:read_all`, or by a reviewer (`captionings:review`) for any requester; once it is not kept the answer is `404 content_not_kept`. | Language, Credential | `CaptioningsController.content` |
| RN-031 | The transcription options a review asked for (`transcript_mode` `verbatim` or `clean`, `region_max_seconds` above 0 and up to 600) are sent with every later transcription of the captioning; a model that cannot honour one fails it with `transcription_option_unsupported`. | Captioning, Remote request | `CaptioningLedger.retranscribed`, `StartRunner` |

## Lifecycles

State diagram of a captioning. `completed`, `failed` and `canceled` end it, until a retry of a failed language reopens it (RN-028). `needs_review` is the only status without a deadline: it waits for a person (RN-021, RN-022).

![Lifecycle of a captioning](./entity-states/entity-states.svg)

### Up to the transcript

![Lifecycle of a captioning: up to the transcript](./entity-states/entity-states-transcription.svg)

### From the transcript to the end

![Lifecycle of a captioning: from the transcript to the end](./entity-states/entity-states-translation.svg)

### Review

![Lifecycle of a captioning: review](./entity-states/entity-states-review.svg)

### Cancellation

![Lifecycle of a captioning: cancellation](./entity-states/entity-states-cancellation.svg)

### Retries

![Lifecycle of a captioning: retries](./entity-states/entity-states-retry.svg)

State diagram of a language. Each language moves on its own, with every move in its history (RN-027); a `held` one waits for the decision of a review (RN-020), and a `failed` one may be retried (RN-028).

![Lifecycle of a language](./entity-states/track-states.svg)

### Storing

![Lifecycle of a language: storing](./entity-states/track-states-store.svg)

### Failures, retries and cancellation

![Lifecycle of a language: failures, retries and cancellation](./entity-states/track-states-end.svg)

State diagram of a job of the queue.

![Lifecycle of a job](./entity-states/job-states.svg)
