---
title: Data
summary: The database of the service, its three schemas, every table, what each one keeps and for how long.
order: 20
---

# Data

The service uses one PostgreSQL database with three schemas: `captioning` for the captionings and their tracks, `operations` for the work of the service, and `resilientmq` for the messages. Only `_prisma_migrations`, the record of the migrations applied, lives in `public`. The migration image applies the migrations with Prisma before a new version starts. The service keeps no media and no captions once they are stored.

## `captioning`

![The tables of the captioning schema and how they relate](./data-model.svg)

| Table | Keeps | Until |
|---|---|---|
| `captioning` | Each captioning: who started it (`owner`), how (`source`: `api`, `order` or `event`), its `reference` and `priority`; the file (`file_uuid`, and `library`, `file_name` and `rendition` when known); the language asked for (`source_language`) and found (`language`); the target languages; the status, its history and its failure; the `request.uuid` sent to transcription and translation; whether the translation has ended (`translation_done`); how many read grants were asked again (`grant_renewals`) | `RETENTION_REQUEST_DAYS` after it ended |
| `track` | Each track of a captioning, one per language: its kind, status, the WebVTT content while it waits to be stored, the fingerprint of its segments, the model named by the other service, its key in the file manager, its failure and when it was stored | With its captioning. Its content is emptied once it is stored, kept, failed or canceled |
| `result_part` | Each part of a result received from another service (`origin` is `transcription` or `translation:<language>`), with its index, the number of parts and its segments, language, fingerprint and model | Until the parts are joined, or the captioning ends |

Tracks and parts go with their captioning (`ON DELETE CASCADE`).

| Status column | Values |
|---|---|
| `captioning.status` | `WAITING`, `TRANSCRIBING`, `TRANSLATING`, `COMPLETED`, `FAILED`, `CANCELED` |
| `track.status` | `PENDING`, `READY`, `STORED`, `KEPT`, `FAILED`, `CANCELED` |

`captioning.history` is a JSON list of every status the captioning went through, each with its moment by the clock of the database and, when there is one, its reason. Every move of status is a conditional `UPDATE` that appends to the history in the same statement; it does nothing when the captioning is not in a status the move expects.

| Index | Serves |
|---|---|
| `file_uuid, status` | Captionings in progress of a file, for `file_available` and `file_deleted` |
| `transcription_uuid`, `translation_uuid` | Matching the answers of the other services |
| `owner, created_at, uuid`; `created_at, uuid` | Listing, by requester or for everyone, with the cursor |
| `status, finished_at` | Counting captionings in flight, and retention |
| `reference` | The filter by reference |

## `operations`

| Table | Keeps | Until |
|---|---|---|
| `process_queue` | Every job: type, status, details (the captioning, the language for a job of one track, the grant for a start that received one, the identifiers of the requests to cancel for a remote cancellation, the reason of its last failure), priority, attempts, the moment it is due, the lease and the last error. A unique `dedupe_key` (type, captioning, language for a job of one track, and for a start whether it carries a grant) refuses a second copy of an unfinished job | `RETENTION_FINISHED_JOB_DAYS` once completed, canceled or skipped; `RETENTION_FAILED_JOB_DAYS` once failed |
| `webservice_log` | Every call to the API of another service: its name (`file-manager.grant`, `transcription.submit`…), status, path without identifiers, result and duration | `RETENTION_OUTBOUND_CALL_DAYS` |
| `audit_log` | Who asked for or canceled which captioning through the API, and every refused call | `RETENTION_AUDIT_DAYS` |
| `deleted_record` | Marks of deleted records. This version writes none; the table is swept by retention | `RETENTION_DELETED_RECORD_DAYS` |

| Column | Values |
|---|---|
| `process_queue.type` | `CAPTIONING_START`, `TRANSCRIPTION_POLL`, `TRANSCRIPT_READY`, `TRANSLATION_POLL`, `TRANSLATION_READY`, `TRACK_PUBLICATION`, `REMOTE_CANCELLATION`, `RETENTION_CLEANUP` |
| `process_queue.status` | `PENDING`, `PROCESSING`, `COMPLETED`, `FAILED`, `RETRYING`, `CANCELED`, `SKIPPED`, `MISSING_INFORMATION` |
| `process_queue.priority` | 50 for `high`, 100 for `normal`, 150 for `low`; lower is claimed first |

## `resilientmq`

The tables of the messaging library.

| Table | Keeps | Until |
|---|---|---|
| `outbox_events` | Every event and order written by the service, with its routing key, properties (signature headers included) and body, until the publisher sends it | Once sent, `RETENTION_MESSAGE_DAYS` after it was written |
| `inbox_events` | Every message received, by its message id, so that a repeated delivery is handled once | `RETENTION_MESSAGE_DAYS` once handled |
| `metric_events` | The messaging figures of the publisher and the subscriber, read by `GET /v1/operations/metrics` | `RETENTION_METRIC_DAYS` |

## Retention

The worker queues one `RETENTION_CLEANUP` job per kind of record every `RETENTION_INTERVAL_MS`. Each job deletes in batches of 5 000 rows until a batch comes back smaller, so that no statement holds a large lock. Captionings are deleted only once ended (`COMPLETED`, `FAILED`, `CANCELED`), by `finished_at`.
