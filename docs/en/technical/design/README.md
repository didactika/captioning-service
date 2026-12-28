---
id: DES
status: draft
origin: code
sourceOfTruth: code
---

# Design

## Architecture

The captioning service is an orchestrator in TypeScript with NestJS and Fastify. It has no engine of its own: it joins a file manager, a transcription service and a translation service, keeps the state of every captioning in PostgreSQL, and talks to the others by orders and events on RabbitMQ, through their HTTP APIs, or both.

The service is one image that runs as separate processes. Each one loads only the modules it uses and validates only the variables it reads:

| Process | Entry point | What it does |
| --- | --- | --- |
| `api` | `src/main.api.ts` | Serves the HTTP API: asks for, lists, reads and cancels captionings, and takes the decisions of a review; queue, metrics and health. |
| `subscriber` | `src/main.subscriber.ts` | Consumes its orders and the events of the other three services; keeps what arrives and queues jobs, without calling the network. |
| `worker` | `src/main.worker.ts` | Runs the jobs of the queue: starts, polls, results, publications of tracks, retranslations of retried languages, remote cancellations and retention. The only process that calls the other services. |
| `publisher` | `src/main.publisher.ts` | Sends the events of the service and its orders to the other services, from the outbox. |
| `keys` | `src/main.keys.ts` | Creates keys, prints them and exits. |
| `replay` | `src/main.replay.ts` | Sends the messages of the dead-letter queue back to the subscriber's queue and exits; run by hand, never by a deployment. |

Three traits shape the design. First, **every step is a job** kept in the database, so a crash repeats one step, each track is stored by its own job, and limits of work in flight hold back what the other services cannot take. Second, **every message is applied once and sent with its change**: an inbox takes each message once, every change is conditional on the status so any order of arrival reaches the same state, and an outbox sends what was saved. Third, **the transport is configuration**: the same steps reach the other services by orders and events, through their APIs, or both.

The code is organised by feature under `src/modules`, and every `interface` and `type` lives in a declaration file `src/types/<feature>/<name>.types.d.ts` (tests: `tests/support/types/`); runtime values such as zod schemas and constants stay in their module, and the types refer to them with `import type`.

| Module | Responsibility |
| --- | --- |
| `auth`, `audit` | Service keys and tokens with scopes; who did what through the API, and every refusal. |
| `captionings` | `CaptioningsService` starts, cancels, reads, reviews and retries the languages of captionings; `CaptioningLedger` changes their status and the status of each language with its history and its event, holds the languages a review must check, reopens a captioning for a retry and tells the other services; `InboundService` takes what the others tell; `AdmissionPolicy` decides whether a request may start; `CaptioningSweeper`, in the worker, keeps every captioning moving past its deadline, except one in `needs_review`, which waits for a person. |
| `clients` | `FileManagerClient`, `TranscriptionClient`, `TranslationClient` over `HttpJsonClient`: every call logged, every answer that is not a success turned into a `ServiceError` with a kind. |
| `work` | `Dispatcher`, `FileManagerOrders`, the runners of each job, and `ServiceOutcomes`, which decides wait, retry or fail. |
| `tracks` | `SubtitleFormats` writes WebVTT; `TrackNaming` fills the key and label templates; `SegmentFingerprint` computes the fingerprint of a list of segments. |
| `orders` | The subscriber, bound with one exact routing key per message. |
| `events` | Outbox, publisher, signatures and sealed fields. |
| `queue`, `worker` | The job queue in PostgreSQL, its worker and retention. |
| `operations` | Health, queue and metrics. |
| `extensions` | API modules a deployment adds and names in `EXTENSION_MODULES`. The service ships none. |

| Job | What it does |
| --- | --- |
| `CAPTIONING_START` | Asks for the transcription at once: without the address of the medium by the bus (`TRANSCRIPTION_MEDIA_ON_DEMAND`), or with a read grant got first. |
| `MEDIA_PROVISION` | On `media_requested`, gets a read grant of `MEDIA_GRANT_SECONDS` (or asks for it by order) and gives its address with `provide_media`. |
| `TRANSCRIPTION_POLL`, `TRANSLATION_POLL` | Read the transcription or the translation through the API and hand it to `InboundService`. |
| `TRANSCRIPT_READY` | Joins the transcript, writes the original track and asks for the translation. |
| `TRANSLATION_READY` | Joins one language and writes its track. |
| `TRACK_PUBLICATION` | Stores one track, through the API with a condition or by the order `store_attachment`. |
| `RETRANSLATION` | Sends one failed language asked for again to the translation service, from the text of the original, with a request of its own. |
| `REMOTE_CANCELLATION` | Cancels through their API the transcription or translation a canceled captioning had asked for. |
| `RETENTION_CLEANUP` | Deletes one kind of record past its retention, in batches. |

## Design classes

![Design classes](./class-diagram.svg)

### Captionings

![Design classes: captionings](./class-diagram-captionings.svg)

### Messaging

![Design classes: messaging](./class-diagram-messaging.svg)

### Jobs and operations

![Design classes: jobs and operations](./class-diagram-jobs.svg)

### Start, results and publication

![Design classes: start, results and publication](./class-diagram-results.svg)

### Other services

![Design classes: other services](./class-diagram-clients.svg)

## Components

![Components](./components/components.svg)

## Deployment

![Deployment](./deployment/deployment.svg)

The same image runs with Docker Compose (`etc/compose/docker-compose.yaml`) and with Kubernetes (`etc/kubernetes/base`). In Kubernetes each process has its deployment and a job applies the migrations. The worker needs the addresses and keys of the other services only for the transports that use their APIs.

## Data model

![Data model](./data-model/data-model.svg)

### Captionings

![Data model: captionings](./data-model/data-model-captioning.svg)

### File mirror, operations and messaging

![Data model: file mirror, operations and messaging](./data-model/data-model-supporting.svg)


| Schema | Table | Keeps | Until |
| --- | --- | --- | --- |
| `captioning` | `captioning` | Each captioning: who started it and how, its `reference` and priority, the file and rendition, the languages asked for and found, the targets, the status and history, the failure, the requests sent, how many read grants were renewed, what a review must check (`review`) and how many times a review sent it back to the transcription (`retranscriptions`). | `RETENTION_REQUEST_DAYS` after it ended |
| `captioning` | `track` | Each language, a record of its own: uuid derived from the captioning and the language, kind, status (`held` while a review decides), history, failure, attempts, the request of its translation, the WebVTT content while it is needed, fingerprint, model, key. | With its captioning; the content of a translation is emptied once it ends, that of the original once no language is failed |
| `captioning` | `captioning_tombstone` | The uuid of each captioning the retention removed, so that an order delivered again does not start it anew. | `RETENTION_TOMBSTONE_DAYS` after its removal |
| `captioning` | `result_part` | Each part of a result received from another service, with its index and count. | Until the parts are joined, or the captioning ends |
| `mirror_file_manager` | `file` | The status of each file of the file manager, by its `file.uuid` (`external_id`), fed by its events alone and ordered by `fired_at`, with `last_event_fired_at`, `last_event_uuid` and `last_synced_at`. | Until `file_deleted` removes it |
| `operations` | `deleted_record` | The mark a `file_deleted` leaves, so that an older event of the file that arrives after it does not write it back. | `DELETED_RECORD_RETENTION_MS` after the deletion |
| `operations` | `process_queue` | The jobs above with their status, attempts, priority, availability and lease; a unique `dedupe_key` refuses a second copy of an unfinished job. | `RETENTION_FINISHED_JOB_DAYS` or `RETENTION_FAILED_JOB_DAYS` |
| `operations` | `service_call` | Every call to the API of another service: name, status, path without identifiers, result and `durationMs`. | `RETENTION_SERVICE_CALL_DAYS` |
| `operations` | `audit_log` | Who asked for, canceled, approved, sent back or rejected which captioning through the API, and every refused call. | `RETENTION_AUDIT_DAYS` |
| `resilientmq` | `inbox_events`, `outbox_events`, `metric_events` | Messages received, events and orders to send, and metrics of the messaging library. | `RETENTION_MESSAGE_DAYS`, `RETENTION_METRIC_DAYS` |

Only the table of applied migrations, `_prisma_migrations`, lives in `public`. Tracks and parts reference their captioning with `ON DELETE CASCADE`. Every move of status is a conditional `UPDATE` that appends to the history in the same statement. The service keeps no media, and no caption once it is stored except the text of the original while a failed language may need it for a retry.

## Use-case realizations

| ID | Use case | Sequence |
| --- | --- | --- |
| UC-001 | [Caption a new medium on its own](./use-cases/captionNewMedium/README.md) | [sequence](./use-cases/captionNewMedium/sequence.svg) |
| UC-002 | [Ask for a captioning](./use-cases/requestCaptioning/README.md) | [sequence](./use-cases/requestCaptioning/sequence.svg) |
| UC-003 | [Order a captioning on the bus](./use-cases/orderCaptioning/README.md) | [sequence](./use-cases/orderCaptioning/sequence.svg) |
| UC-004 | [Caption a file](./use-cases/captionFile/README.md) | [sequence](./use-cases/captionFile/sequence.svg) |
| UC-005 | [Follow captionings](./use-cases/followCaptioning/README.md) | [sequence](./use-cases/followCaptioning/sequence.svg) |
| UC-006 | [Cancel a captioning](./use-cases/cancelCaptioning/README.md) | [sequence](./use-cases/cancelCaptioning/sequence.svg) |
| UC-007 | [Operate the service](./use-cases/operateService/README.md) | [sequence](./use-cases/operateService/sequence.svg) |
| UC-008 | [Create keys](./use-cases/createKeys/README.md) | [sequence](./use-cases/createKeys/sequence.svg) |
| UC-009 | [Review a captioning](./use-cases/reviewCaptioning/README.md) | [sequence](./use-cases/reviewCaptioning/sequence.svg) |
| UC-010 | [Retry a language](./use-cases/retryLanguage/README.md) | [sequence](./use-cases/retryLanguage/sequence.svg) |
