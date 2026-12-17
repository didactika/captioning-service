---
id: RQ
status: draft
origin: code
sourceOfTruth: code
---

# Requirements catalogue

## Functional

| ID | Requirement | Priority | Origin | Use cases |
| --- | --- | --- | --- | --- |
| RF-001 | The service captions on its own every new audio or video the file manager announces, into `DEFAULT_TARGET_LANGUAGES`, when `AUTO_CAPTION` is on. | Must | `CaptioningsService.fromFileAvailable` | UC-001 |
| RF-002 | A requester can ask for the captioning of one file, with its own `request.uuid`, a `reference`, a priority, the language of the speech, the target languages and `force`. | Must | `CaptioningsController.create` | UC-002 |
| RF-003 | Another service can ask for a captioning and cancel it with the orders `caption_file` and `cancel_captioning` on the message bus. | Must | `OrderSubscriberService` | UC-003, UC-006 |
| RF-004 | The service gets a read grant of the audio, has it transcribed, writes the original track, has it translated and stores every track in the file manager as WebVTT. | Must | `StartRunner`, `TranscriptReadyRunner`, `TranslationReadyRunner`, `TrackPublicationRunner` | UC-004 |
| RF-005 | The service never replaces a caption written by a person, and keeps the automatic captions it stored unless asked with `force`, as `EXISTING_AUTO_CAPTIONS` says. | Must | `TrackPublicationRunner`, `CaptioningsService.keeps` | UC-001, UC-004 |
| RF-006 | The service sends every captioning at once and follows its stage (`transcription_requested`, `transcribing`, `transcribed`, `translation_requested`, `translating`); the queues are those of the transcription and translation services. | Must | `TRANSCRIPTION_MEDIA_ON_DEMAND` | UC-004 |
| RF-007 | A requester can read a captioning with its languages, history and requests sent, and list its captionings by status, `reference`, the prefix of the reference, file, target language or status of a language, page by page, each filter served by an index. | Must | `CaptioningsService.get`, `list` | UC-005 |
| RF-008 | A captioning can be canceled over HTTP, by order or by deleting its file; the work asked of the other services is canceled too. | Must | `CaptioningLedger.cancel`, `RemoteCancellationRunner` | UC-006 |
| RF-009 | The service publishes `captioning_started`, `caption_published`, `caption_failed`, `caption_canceled`, `captioning_review_required`, `captioning_completed`, `captioning_failed`, `captioning_canceled` and `notification_generated`; every event about a language names it by its uuid. | Must | `EventOutbox`, `EventPublisherService` | UC-003, UC-006, UC-007, UC-009, UC-010 |
| RF-010 | The operator chooses how the service reaches the others: transcription and translation by the bus, their API or both (`SERVICES_TRANSPORT`), the file manager by the bus or its API (`FILE_MANAGER_TRANSPORT`). | Must | `Dispatcher`, `FileManagerOrders` | UC-004 |
| RF-011 | The operator can read health, the queue and metrics as JSON or Prometheus text. | Must | `OperationsController` | UC-007 |
| RF-012 | The service deletes captionings, jobs, call logs, audit entries, messages and metrics past their retention. | Must | `RetentionRunner` | UC-007 |
| RF-013 | The operator can create service keys and the keys that sign and seal messages with the `keys` command. | Must | `main.keys` | UC-008 |
| RF-014 | When the transcription or a translation reports stretches it could not do well, the service keeps them with their times and holds the tracks concerned instead of storing them, until a person decides. | Must | `TranscriptReadyRunner`, `TranslationReadyRunner`, `CaptioningLedger.trackReady`, `reviewRequired` | UC-004, UC-009 |
| RF-015 | A reviewer can list the captionings that wait for a review, see what to check, read the held text, and approve them (the held tracks are stored), send them back to the transcription, with a transcript mode and a longest region when it asks for them, or reject them. | Must | `CaptioningsController.approve`, `retranscribe`, `reject`, `content`; `GET /v1/captionings?status=needs_review` | UC-005, UC-009 |
| RF-016 | Every language of a captioning is a record with its own uuid, status, history, failure and attempts; a captioning ends `completed` when at least one language was stored or kept and `failed` when none was, each language keeping its own outcome. | Must | `CaptioningLedger.close`, `CaptioningViews.language` | UC-004, UC-005 |
| RF-017 | A requester can ask again for a failed language of its captioning: a translation is translated again from the text of the speech, the original is stored again, and a captioning that had ended is reopened and ends again. | Must | `CaptioningsController.retry`, `CaptioningLedger.languageRetried`, `RetranslationRunner` | UC-010 |

## Non-functional

| ID | Quality attribute | Requirement | Measure | Priority |
| --- | --- | --- | --- | --- |
| RNF-001 | Safety of people's work | No path of the service replaces a caption whose origin is `manual`. | Every track is written with a condition; tested by the API and by the bus | Must |
| RNF-002 | Reliability | Every step is a job in a PostgreSQL queue, tried again with growing waits; messages are applied once, in any order. | Jobs claimed with `FOR UPDATE SKIP LOCKED` under a lease; tested with the events of the translation in every order | Must |
| RNF-003 | Restraint | Only a few read grants are ever open. | By the bus the medium is given only when the transcription service asks for it, with a grant of `MEDIA_GRANT_SECONDS` (one hour); that service asks for as many at once as its engine has slots. | Must |
| RNF-004 | Least exposure of media | The service never reads the media. | It hands the transcription service a short read grant of one rendition, which can travel sealed | Must |
| RNF-005 | Flexibility of deployment | The other services can be reached by the bus, their APIs, or both. | `SERVICES_TRANSPORT`, `FILE_MANAGER_TRANSPORT`; tested without a single message on the bus | Should |
| RNF-006 | Security | Every route but health needs a service key or a token with its scope; messages can be signed, checked and have fields sealed. | `AuthGuard`, `@RequireScope`, `EVENT_SIGNATURE_CHECK`, `EVENT_ENCRYPTION_CHECK` | Must |
| RNF-007 | Traceability | Each captioning keeps its history and the identifiers of the requests it sent. | `captioning.history`, `transcription_uuid`, `translation_uuid` | Must |
| RNF-008 | Operability | Each process validates only the variables it reads and stops at start with every problem listed. | `src/config/environment.validator.ts` | Must |
| RNF-009 | Interoperability | The HTTP API follows OpenAPI 3.1 and the messages AsyncAPI 3.0, and the tests check the service against both. | `docs/api/openapi.yaml`, `docs/api/asyncapi.yaml`, `tests/contract/` | Must |
| RNF-010 | Safety of published captions | No caption with a stretch the transcription or a translation reported is stored without the decision of a person, and a captioning waiting for that decision never expires. | Held tracks are queued for their store only by `approve`; `needs_review` has no deadline; tested in `tests/integration/review.spec.ts` | Must |
