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
| 2 | Structural: depend directly on the core | File, Track, Remote request | A captioning captions one file, produces one track per language and asks the other services for work. |
| 3 | Detail: qualify or specialise level 2 | Rendition, Result part, Job | The audio is read from one rendition; the answers of the other services arrive in parts; each step is a job. |
| 4 | Support: catalogues, audit, configuration | Read grant, Credential, Message | They decide how the audio is reached, who may ask and how the services talk. |

## Diagrams

![Domain model](./domain-model.svg)

![Simplified domain model](./domain-model-simple.svg)

## Entity dictionary

| Entity | Level | Definition | Key attributes | Omitted attributes and why |
| --- | --- | --- | --- | --- |
| Captioning | 1 | The work of making the caption tracks of one file, from the API, an order or an announcement of the file manager. | `uuid`, `reference`, `priority`, `source`, `status`, `history`, `targets`, `failure` | The requests sent and the counters are in the [data model](../design/data-model/data-model.svg). |
| File | 2 | An audio or video of the file manager. The service only names it; it never reads it. | `uuid`, `media_type`, library, name | Kept by the file manager; the captioning copies only what it needs. |
| Track | 2 | The captions of one language: `original` for the language of the speech, `translated` for the others. | `language`, `kind`, `status`, `key`, `sha256`, `model` | Its WebVTT content is emptied once the track ends. |
| Remote request | 2 | The transcription or translation the captioning asked for, named by the `request.uuid` it sent. | service, `request.uuid` | Kept as two columns of the captioning. |
| Rendition | 3 | One version of the file; the lightest one with audio is transcribed. | `key`, `has_audio`, size | |
| Result part | 3 | One part of a transcript or of one language of a translation, kept until all have arrived. | `origin`, `index`, `count`, segments, fingerprint | Deleted once the parts are joined. |
| Job | 3 | One unit of work in the queue: start, poll, ready, publication, remote cancellation or retention. | `type`, `status`, `attempts`, `available_at` | |
| Read grant | 4 | A short-lived address of one rendition, given by the file manager to the transcription service. | url, expiry | Never stored; it can travel sealed. |
| Credential | 4 | A service key or a token that names a requester and carries scopes. | id, scopes, expiry | Only the hash of a service key is kept, in a file. |
| Message | 4 | An order or an event received or sent on the bus. | type, `uuid`, `fired_at` | Kept by the messaging library. |

## Business rules

| ID | Rule | Entities | Source |
| --- | --- | --- | --- |
| RN-001 | A new medium is captioned only when `AUTO_CAPTION` is on, its media type begins with one of `CAPTION_MEDIA_TYPES`, one of its renditions has audio and it has no captioning in progress; the lightest rendition with audio is used, and the language of the speech is detected. | Captioning, File, Rendition | `CaptioningsService.fromFileAvailable` |
| RN-002 | A repeated `request.uuid` creates no new work; one used by another requester is refused, unless the caller sees every captioning. | Captioning | `CaptioningsService.create`, `repeated` |
| RN-003 | A file never has two captionings in progress: the API refuses with `409 captioning_in_progress`, an order fails with `request_captioning_in_progress`, a new announcement is left alone. | Captioning, File | `AdmissionPolicy.refusal`, unique index `captioning_one_active_per_file` |
| RN-004 | The target languages are those asked for, or `DEFAULT_TARGET_LANGUAGES`, counted once each and at most `MAX_TARGETS`: the API refuses more, an order fails with `request_too_many_languages`, automatic captioning takes the first `MAX_TARGETS`. | Captioning | `CaptioningsService.submit`, `refusalOf` |
| RN-005 | With `EXISTING_AUTO_CAPTIONS=keep`, a file whose automatic captions the service stored is captioned again only with `force`. | Captioning, Track | `CaptioningsService.keeps` |
| RN-006 | The read grant is made just before the transcription is asked for, for `MEDIA_GRANT_SECONDS`, and renewed when the transcription service cannot read it, up to `MEDIA_GRANT_RENEWALS` times. | Read grant | `StartRunner`, `InboundService.transcriptionFailed` |
| RN-007 | Every captioning is sent at once; the transcription and translation services keep the queues. By the bus the medium is given only when the transcription service asks for it, with a grant of `MEDIA_GRANT_SECONDS`. | Captioning, Job | `StartRunner`, `MediaProvisionRunner` |
| RN-008 | A result that arrives in parts is joined in order and checked against its fingerprint before it is used. | Result part | `TranscriptReadyRunner`, `TranslationReadyRunner`, `SegmentFingerprint` |
| RN-009 | The language of the speech gets the original track; every other target language gets a translated track; a medium without speech completes with no tracks. | Track | `TranscriptReadyRunner`, `CaptioningLedger.completeWithoutSpeech` |
| RN-010 | Each track is stored by its own job, named by `CAPTION_KEY_TEMPLATE` and `CAPTION_LABEL_TEMPLATE`, as WebVTT; a language that cannot be translated fails only its own track. | Track, Job | `TrackPublicationRunner`, `TrackNaming` |
| RN-011 | A track is written only if no caption has its key, or if the caption there was generated and has not changed; a caption of a person is never replaced, and the track ends `kept`. | Track | `TrackPublicationRunner` |
| RN-012 | A captioning ends `completed` when every track is stored or kept, or the medium had no speech; `completed_with_failures` when at least one is and at least one failed; `failed` otherwise, with the reason of its strongest track. Its row is locked before every change, so two tracks ending at once close it once. | Captioning, Track | `CaptioningLedger.settle` |
| RN-013 | A requester sees only its own captionings unless it holds `captionings:read_all`; a captioning of another answers `404`. It cancels only its own and never takes the `request.uuid` of another, whatever its scopes. | Captioning, Credential | `CaptioningsService.visible` |
| RN-014 | A captioning in progress is canceled with its open tracks and the transcription or translation it asked for; a cancellation that arrives before its order leaves the captioning canceled; a captioning that has ended stays as it is. | Captioning, Remote request | `CaptioningLedger.cancel`, `RemoteCancellationRunner` |
| RN-015 | Every message taken is applied once through an inbox and the same state is reached in any order; the subscriber never calls the network; every message sent is written to an outbox in the transaction of its change. | Message | `OrderSubscriberService`, `EventOutbox` |
| RN-016 | A job that runs out of attempts fails its track, for a job of one track, or its captioning, and raises `notification_generated` in the same transaction. | Job, Track, Captioning | `ServiceWorker` |
| RN-017 | With signature checks on, an unsigned, altered or foreign message is rejected; with encryption required, a field expected sealed in clear is rejected. | Message, Read grant | `MessageGuard` |
| RN-018 | A service key removed from `AUTH_KEYS_FILE` stops being accepted without restarting. | Credential | `ServiceKeyStore` |
| RN-019 | Another service that is busy makes a job wait without spending an attempt; a missing resource fails with `<service>_not_found` and another refusal with `<service>_rejected`. | Job, Remote request | `ServiceOutcomes` |

## Lifecycles

State diagram of a captioning. `completed`, `failed` and `canceled` are final.

![Lifecycle of a captioning](./entity-states/entity-states.svg)

State diagram of a track. Each language moves on its own.

![Lifecycle of a track](./entity-states/track-states.svg)

State diagram of a job of the queue.

![Lifecycle of a job](./entity-states/job-states.svg)
