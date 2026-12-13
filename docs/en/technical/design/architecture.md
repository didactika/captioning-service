---
title: Architecture
summary: The processes of the service and how they talk, its dependencies on the file manager, transcription and translation services, the modules of the code, the life of a captioning and what happens when a part fails.
order: 10
---

# Architecture

The captioning service is an orchestrator written in TypeScript with NestJS. It has no engine of its own: it joins a file manager, a transcription service and a translation service, keeps the state of every captioning in PostgreSQL, and talks to the others by orders and events on RabbitMQ, through their HTTP APIs, or both.

## Processes

The service is one image that runs as four processes, plus a migration image that prepares the database. Each process loads only the modules it uses and validates only the variables it reads.

![The processes of the service, the other services and what each one talks to](./architecture-processes.svg)

| Process | Entry point | What it does | Talks to |
|---|---|---|---|
| `api` | `dist/main.api.js` | Serves the HTTP API: asks for, lists, reads and cancels captionings; queue, metrics and health | The database |
| `worker` | `dist/main.worker.js` | Takes jobs from the queue: starts, polls, results, publications of tracks and retention. The only process that calls the other services | The database; the APIs of the other services, when a transport uses them |
| `subscriber` | `dist/main.subscriber.js` | Consumes its orders and the events of the other three services; keeps what arrives and queues jobs, without calling the network | The message bus; the database |
| `publisher` | `dist/main.publisher.js` | Sends the events of the service and its orders to the other services, from the outbox | The database; the message bus |

The same image also holds `keys` (`dist/main.keys.js`), a command that creates service keys or the keys of the messages, prints them and exits.

Two terms:

- The *outbox* is a table where an event or an order is saved in the same transaction as the change it comes from. The publisher sends it afterwards, so a message exists if and only if its change was saved.
- The *inbox* is a table where each message is recorded when it arrives, so that a message delivered twice is handled once.

Every entry point names its runtime in `RUNTIME_NAME` before it loads the module tree: `app.module.ts` reads that name to decide which modules to load, and the environment validator to decide which variables to require.

| Runtime | Groups of variables validated |
|---|---|
| `api` | Service, database, API, access, events, message security, captioning, transports and namespaces |
| `worker` | Service, database, events, message security, worker, captioning, transports and namespaces, other services (with the checks of the transports) |
| `subscriber` | Service, database, events, message security, bus, subscriber, captioning, transports and namespaces |
| `publisher` | Service, database, events, bus |
| `keys` | Service |

## Dependencies

| Service | What the captioning needs from it | By the bus | Through its API |
|---|---|---|---|
| File manager | `file_available` and `file_deleted`; a read grant of the audio; the storage of each caption | Always for its events; with `FILE_MANAGER_TRANSPORT=bus`, the orders `issue_read_grant` and `store_attachment` and their answers `read_grant_issued`, `read_grant_refused`, `attachment_stored`, `attachment_refused` | With `FILE_MANAGER_TRANSPORT=api`: `GET /v1/files/{uuid}`, `POST /v1/files/{uuid}/grants`, `GET` and `PUT /v1/files/{uuid}/attachments/caption/{key}` |
| Transcription | The transcript of the audio | `transcribe_media`, `cancel_transcription`; `language_detected`, `transcription_completed`, `transcription_failed` | `POST` and `GET /v1/transcriptions`, `GET /v1/transcriptions/{uuid}/result`, `DELETE /v1/transcriptions/{uuid}` |
| Translation | The translation of the segments | `translate_content`, `cancel_translation`; `translation_completed`, `translation_failed`, `translation_request_completed` | `POST` and `GET /v1/translations`, `GET /v1/translations/{uuid}/targets/{language}/result`, `DELETE /v1/translations/{uuid}` |

`SERVICES_TRANSPORT` (`bus`, `api`, `both`) applies to transcription and translation together; `FILE_MANAGER_TRANSPORT` (`bus`, `api`) to the file manager.

## Modules

| Module | Responsibility |
|---|---|
| `auth`, `audit` | Service keys and JWTs with scopes; who did what through the API, and every refusal |
| `captionings` | `CaptioningsService` starts, cancels and reads captionings, from the API, orders and `file_available`. `CaptioningLedger` is the only place that changes the status of a captioning, closes it, fails it and tells the other services, by cancel orders or by queuing `REMOTE_CANCELLATION`. `CaptioningsService` also refuses a second captioning of a file in progress and too many languages. `InboundService` takes what the other services tell, from events or polls, without calling the network. `TrackLedger` ends the publication of a track |
| `clients` | `FileManagerClient`, `TranscriptionClient`, `TranslationClient` over `HttpJsonClient`: every call logged to `operations.webservice_log`, every answer that is not a success turned into a `ServiceError` with a kind (busy, missing, conflict, rejected, unavailable) |
| `work` | `Dispatcher` sends work to transcription and translation by the bus, the API or both; `FileManagerOrders` writes the orders to the file manager; the runners of each job; `ServiceOutcomes` decides wait, retry or fail from a `ServiceError` |
| `tracks` | `SubtitleFormats` writes WebVTT; `TrackNaming` fills the key and label templates; `SegmentFingerprint` computes the fingerprint of a list of segments |
| `orders` | The subscriber, bound with one exact routing key per message |
| `events` | The outbox, the publisher, and the security of messages: signing, checking, sealing and opening fields |
| `queue`, `worker` | The PostgreSQL job queue, its worker, and retention |
| `operations` | Queue, metrics and health |
| `extensions` | Extra API modules named in `EXTENSION_MODULES`; the repository ships none |

| Runtime | Modules |
|---|---|
| `api` | `auth`, `audit`, `captionings`, `operations`, rate limits, plus the extensions |
| `worker` | `work` (with `captionings` and `clients`), `events`, `queue`, retention |
| `subscriber` | `captionings`, `orders`, `events` |
| `publisher` | The outbox relay only |

## Jobs

| Job | Runner | What it does | At once per worker |
|---|---|---|---|
| `CAPTIONING_START` | `work/start.runner.ts` | Waits for room under `TRANSCRIPTION_MAX_IN_FLIGHT`; gets the read grant (or asks for it by order and ends); asks for the transcription; moves to `transcribing` | `WORKER_PLAN_CONCURRENCY` |
| `TRANSCRIPTION_POLL` | `work/transcription-poll.runner.ts` | Reads the transcription through the API and hands it to `InboundService` | `WORKER_CONCURRENCY` |
| `TRANSCRIPT_READY` | `work/transcript-ready.runner.ts` | Joins the transcript, writes the original track, waits for room under `TRANSLATION_MAX_IN_FLIGHT`, asks for the translation | 2 |
| `TRANSLATION_POLL` | `work/translation-poll.runner.ts` | Reads the translation through the API, language by language | `WORKER_CONCURRENCY` |
| `TRANSLATION_READY` | `work/translation-ready.runner.ts` | Joins one language and writes its track | 2 |
| `TRACK_PUBLICATION` | `work/track-publication.runner.ts` | Stores one track, through the API with a condition or by the order `store_attachment` | `WORKER_CONCURRENCY` |
| `REMOTE_CANCELLATION` | `work/remote-cancellation.runner.ts` | With `SERVICES_TRANSPORT=api`, queued by a cancellation: calls `DELETE` on the transcription or translation the captioning had asked for; a `404` counts as canceled | `WORKER_CONCURRENCY` |
| `RETENTION_CLEANUP` | `worker/runners/retention.runner.ts` | Deletes one kind of record past its retention, in batches | 1 |

A job is identified by its type and its captioning (and language, for the two jobs of one track; and, for a start, whether it carries a read grant, so that the start with a grant is never dropped behind the first one); the same job is never queued twice while one is unfinished.

## The life of a captioning

![The statuses of a captioning](./architecture-captioning-states.svg)

![The steps of a captioning between the processes, the database and the other services](./architecture-captioning-sequence.svg)

1. The `api` or the `subscriber` stores the captioning, `waiting`, with a `CAPTIONING_START` job and `captioning_started`, in one transaction. A file that already has a captioning in progress, or more target languages than `MAX_TARGETS`, is refused: by a problem through the API, by `captioning_failed` for an order.
2. The start waits for room under the transcription limit, gets a read grant of the lightest rendition with audio and asks for the transcription; the captioning moves to `transcribing`. With the file manager on the bus, the start first sends `issue_read_grant` and ends; `read_grant_issued` queues it again with the grant.
3. The parts of the transcript are kept as they arrive; the last one queues `TRANSCRIPT_READY`, which joins them, checks their fingerprint, writes the original track and its `TRACK_PUBLICATION`, and asks for the translation of the other languages; the captioning moves to `translating` with one `pending` track per language.
4. The parts of each language are kept as they arrive; the last one queues `TRANSLATION_READY`, which writes the track and its `TRACK_PUBLICATION`.
5. Each publication stores its track with a condition; the track ends `stored` or `kept`, `caption_published` is written, and the captioning is closed if it was the last track: its row is locked so that two tracks ending at once close it once.

## Robustness

| Failure | What happens |
|---|---|
| Worker dies | Its jobs stay reserved until their lease expires, five minutes after the last renewal, and another worker takes them |
| Another service busy | `429` or `503`: the job waits 5 to 7.5 seconds without spending an attempt |
| Another service failing | No answer, a timeout, a `5xx`, `409` or `412`: the attempt is spent and the job is tried again after a random wait of up to 2, 4, 8 seconds and so on, capped at 15 minutes |
| Another service refuses | `404` or `410`: the captioning fails with `<service>_not_found`; another `4xx`: with `<service>_rejected` |
| Attempts run out | The attempt that reaches `WORKER_MAX_ATTEMPTS` (10) ends the job `FAILED`, after waits that add up to about 8.5 minutes on average and at most about 17 minutes: a job of one track fails that track, any other job fails the captioning; `notification_generated` is raised in the same transaction |
| The read grant stops working | The captioning goes back to `waiting` and gets a new grant, up to `MEDIA_GRANT_RENEWALS` times |
| A result arrives in parts, twice or out of order | Parts are kept by index once; messages are applied once through the inbox; every change is conditional on the status, so the same state is reached in any order |
| A late answer | Matched by the `request.uuid` the captioning sent, or by its `request.reference` for the file manager, and ignored when the captioning moved on |
| Broker down | Events and orders stay in the outbox; messages for this service wait in the broker |
| Cancellation while working | Every runner checks the status in the same statement that changes it; late jobs are skipped |
| Several workers | Jobs are claimed with `FOR UPDATE SKIP LOCKED`, so a job is never taken by two |
