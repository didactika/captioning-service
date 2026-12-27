---
title: Operations
summary: How to tell that the service is healthy, the queue and the metrics, the logs of each process, what is deleted and when, what to watch and which alerts to raise.
order: 90
---

This guide is for whoever keeps the service running. It covers the health routes, the queue, the metrics, the logs, retention and the signs that something is wrong. [Troubleshooting](page:guides/troubleshooting) goes from a symptom to its cause.

## Health

| Route | Answer | Use it for |
|---|---|---|
| `GET /health/live` | `200 {"status": "ok"}` while the process is up | Liveness: restart the API when it stops answering |
| `GET /health/ready` | `200 {"status": "ok", "checks": {"database": "ok"}}`, or `503` with `"database": "unavailable"` | Readiness: send traffic only to an API that reaches its database |

Neither needs a credential. Only the `api` serves HTTP. The image checks `/health/live` every 30 seconds; the Compose file switches that check off for the worker, the subscriber and the publisher, which have no HTTP server. Watch those three through their logs and the queue.

## The queue

```bash
curl -H "authorization: Bearer svk_monitor.…" $CP/v1/operations/queue
```

It needs `operations:read`.

```json
{
  "types": [
    { "type": "CAPTIONING_START", "pending": 1, "processing": 2, "retrying": 0, "failed": 0, "oldest_pending_seconds": 4 },
    { "type": "TRACK_PUBLICATION", "pending": 18, "processing": 4, "retrying": 1, "failed": 0, "oldest_pending_seconds": 95 }
  ]
}
```

| Field | Meaning |
|---|---|
| `type` | The job type: `CAPTIONING_START`, `MEDIA_PROVISION`, `TRANSCRIPTION_POLL`, `TRANSCRIPT_READY`, `TRANSLATION_POLL`, `TRANSLATION_READY`, `TRACK_PUBLICATION`, `RETRANSLATION`, `REMOTE_CANCELLATION`, `RETENTION_CLEANUP` |
| `pending` | Waiting for a worker, including jobs that wait for the next poll or for another service |
| `processing` | Being run now |
| `retrying` | Failed at least once and waiting for their next attempt |
| `failed` | Ran out of attempts, still within `RETENTION_FAILED_JOB_DAYS` |
| `oldest_pending_seconds` | How long ago the oldest pending job became due |

How to read it:

- Many captionings in `transcription_requested` or `translation_requested`: they are in the queue of the transcription or translation service, which works at the pace of its engine. Their `/v1/operations/queue` and engine capacity tell how fast.
- Many `TRANSCRIPT_READY` or `TRANSLATION_READY` pending: results arrive faster than the worker takes them; check that it runs and that its database answers.
- Many `TRANSCRIPTION_POLL` or `TRANSLATION_POLL` pending: normal with `api` or `both`; each captioning in flight has one, due at its next interval.
- `retrying` growing: another service fails or does not answer. The metrics say which.
- `REMOTE_CANCELLATION` retrying or failed: with `SERVICES_TRANSPORT=api`, the transcription or translation service could not be told that a canceled captioning no longer needs its work. The captioning is canceled anyway; the other service finishes that work for nothing.
- `failed` not zero: a job ran out of attempts; a `notification_generated` was published for each.

The captionings themselves are listed with `GET /v1/captionings?status=waiting` (or `transcribing`, `translating`, `failed`) and a key with `captionings:read_all`.

## Metrics

```bash
curl -H "authorization: Bearer svk_monitor.…" $CP/v1/operations/metrics
curl -H "authorization: Bearer svk_monitor.…" -H "accept: text/plain" $CP/v1/operations/metrics
```

The figures cover the last hour:

```json
{
  "messaging": { "window_seconds": 3600, "published": 120, "consumed": 40, "retried": 0, "dead_lettered": 0, "reconnections": 0 },
  "queue": { "pending": 18, "processing": 6, "failed": 0 },
  "service_calls": [
    { "service": "file-manager", "total": 64, "failed": 2, "average_ms": 120 }
  ]
}
```

| Group | Field | Meaning |
|---|---|---|
| `messaging` | `published` | Messages the publisher sent: events and orders |
| | `consumed` | Messages the subscriber took |
| | `retried`, `dead_lettered` | Messages sent to `ORDER_RETRY_QUEUE`, and to `ORDER_DEAD_LETTER_QUEUE` after `ORDER_MAX_ATTEMPTS` |
| | `reconnections` | Times a connection to the broker was opened again |
| `queue` | `pending`, `processing`, `failed` | Jobs of every type |
| `service_calls` | `service` | `file-manager`, `transcription` or `translation` |
| | `total`, `failed`, `average_ms` | Calls made to that service through its API, those that failed, and their average duration |

The messaging figures are written by the publisher and the subscriber, when `RESILIENTMQ_METRICS_ENABLED` is `true` (the default). Calls to other services exist only for the transports that use their APIs; with the bus for everything, `service_calls` is empty.

With `Accept: text/plain`, the same figures in the text format of Prometheus:

```text
service_messages_published_last_hour 120
service_messages_consumed_last_hour 40
service_messages_retried_last_hour 0
service_messages_dead_lettered_last_hour 0
service_messages_reconnections_last_hour 0
service_queue_pending 18
service_queue_processing 6
service_queue_failed 0
service_calls_last_hour{service="file-manager"} 64
service_calls_failed_last_hour{service="file-manager"} 2
service_call_average_ms{service="file-manager"} 120
```

The route needs a key with `operations:read`; a scraper must send it.

## Logs

Every process writes to its standard output. `SERVICE_LOG_LEVEL` sets how much: `INFO` by default in production, `DEBUG` to investigate.

| Process | Lines worth knowing |
|---|---|
| `api` | `Listening on port 3000`; `Loaded N service keys`; `The keys file could not be read; the previous keys stay: …`; every `500` with its stack, so that it can be investigated |
| `worker` | `Started, polling from 500ms up to 5000ms`; one line per finished job: `TRACK_PUBLICATION #123 — succeeded in 0.4s · 3 running · 12 left`; an error for every job that failed or will be retried, with the reason; `Recovered N process(es) whose lease had expired` after a worker died; `Received SIGTERM, finishing the work in flight` and `Returned N unfinished process(es) to the queue` on shutdown. Jobs that were skipped say why at `DEBUG` |
| `subscriber` | `Taking orders and events from captioning.inbox on the exchange events`; `Ignored the order <type> <id>: <problem>` for a message that does not follow its schema; `Rejected the message <type> <id>: <reason>` for one that fails the signature or sealing checks |
| `publisher` | `Publishing to <host> on the exchange events` |

Every process that starts with a missing or wrong variable stops at once and logs `The <runtime> environment is not usable:` with every problem.

The calls to other services are also logged in the database (`operations.service_call`), with their name, their path stripped of identifiers and query, their result and their duration, never their body.

## Audit

The API writes an audit line for every new captioning asked for through it (`request_captioning`), every retry of a language (`retry_language`), every cancellation (`cancel_captioning`), every review decision (`approve_captioning`, `retranscribe_captioning`, `reject_captioning`) and every refused call (`unauthorized`, `forbidden`), with the identity, the route or captioning and the result. The lines are kept in `operations.audit_log` for `RETENTION_AUDIT_DAYS` (365).

## What is kept and for how long

The worker deletes what has passed its retention once every `RETENTION_INTERVAL_MS` (one hour), in batches of 5 000 rows so that no statement holds a large lock.

| Data | Table | Kept for | Variable |
|---|---|---|---|
| Ended captionings, with their languages and history (and the text of the original while a language is failed) | `captioning.captioning`, `captioning.track` | 30 days after they ended | `RETENTION_REQUEST_DAYS` |
| Jobs completed, canceled or skipped | `operations.process_queue` | 7 days | `RETENTION_FINISHED_JOB_DAYS` |
| Jobs failed | `operations.process_queue` | 30 days | `RETENTION_FAILED_JOB_DAYS` |
| Calls to other services | `operations.service_call` | 30 days | `RETENTION_SERVICE_CALL_DAYS` |
| Audit lines | `operations.audit_log` | 365 days | `RETENTION_AUDIT_DAYS` |
| Messages sent, and messages received and handled | `resilientmq.outbox_events`, `resilientmq.inbox_events` | 7 days | `RETENTION_MESSAGE_DAYS` |
| Messaging metrics | `resilientmq.metric_events` | 30 days | `RETENTION_METRIC_DAYS` |
| Identifiers of the captionings that retention removed, so that they are not accepted again | `captioning.captioning_tombstone` | 365 days | `RETENTION_TOMBSTONE_DAYS` |
| Marks of deleted files and media, for a deletion that arrives before what it deletes | `operations.deleted_record` | 24 hours | `DELETED_RECORD_RETENTION_MS` |

With `EXISTING_AUTO_CAPTIONS=keep`, the memory of which files were captioned lives in the captionings: once a captioning is deleted by retention, its file may be captioned again.

## What to watch

| Signal | Where | Means |
|---|---|---|
| `notification_generated` | The bus, routing key `captioning.notification_generated` | By `notification.kind`: `captioning_job_failed`, a job ran out of attempts and failed a track or a captioning (`details` says which job, which captioning, which language and why); `remote_cancel_undelivered`, the other services could not be told, through their API, that a captioning ended, after about a day of rounds (its transcription or translation may still run, its read grants may still work until they expire); `service_access_denied`, another service answers `401` or `403` to the key of this one, at most every fifteen minutes per process |
| Captionings `failed` | `GET /v1/captionings?status=failed` | Read `failure.reason_code` of each |
| Languages `failed` in captionings that completed | `GET /v1/captionings?language_status=failed`, or the event `caption_failed` | A captioning completes when one language was stored; read `failure` of each failed language and retry it once the cause is fixed |
| `oldest_pending_seconds` of `CAPTIONING_START` | The queue | How long captionings wait for a worker to start them; they are sent to the transcription service at once, which keeps its own queue |
| Captionings in `needs_review` | `GET /v1/captionings?status=needs_review` with `captionings:read_all`, or the event `captioning_review_required` | Captionings whose tracks are held until a person decides; they have no deadline and wait for ever. See [Review a captioning](page:guides/review-a-captioning) |
| `deadline_at` and `waiting_on` of the captionings in progress | `GET /v1/captionings/{uuid}`, or the list by status | What each one waits for and until when. Past its deadline the worker sends the order of the stage again once, and then fails it with `<stage>_timeout`; the log of the worker says `Swept:` with how many were sent again, timed out, reconciled and given up |
| Captionings failed with `<stage>_timeout` or `<stage>_order_undelivered` | The list by status | A service that stopped answering, a lost message, or a receiver with no queue bound |
| `service_calls[].failed` | The metrics | Another service fails through its API |
| `dead_lettered` | The metrics, and the queue `ORDER_DEAD_LETTER_QUEUE` (`captioning.inbox.dead` by default) | Messages that could not be stored after `ORDER_MAX_ATTEMPTS` |
| `Rejected the message` | The log of the subscriber | A message failed the signature or sealing checks; its captioning may stay where it was |
| The health of the API | `/health/ready` | The API reaches its database |

### Alerts to raise

| Alert | Condition |
|---|---|
| Captioning job failed | Any `notification_generated` |
| Captionings failing | More `captioning_failed` than usual in an hour |
| Work stuck | Captionings failing with `<stage>_timeout`, or a captioning in progress whose `deadline_at` passed more than `SWEEP_INTERVAL_MS` ago (the worker is not sweeping) |
| Key refused | Any `notification_generated` with `service_access_denied` |
| Reviews waiting | Captionings in `needs_review` for longer than your team agreed to review them in |
| Dead messages | `service_messages_dead_lettered_last_hour` above zero, or messages in `ORDER_DEAD_LETTER_QUEUE` (`captioning.inbox.dead` by default) |
| Another service failing | `service_calls_failed_last_hour` growing |
| API down | `/health/ready` not `200` |

## The dead queue

A message that could not be stored after `ORDER_MAX_ATTEMPTS` attempts (5) lands in `ORDER_DEAD_LETTER_QUEUE` (`captioning.inbox.dead` by default). It is usually a database that was down for longer than `ORDER_MAX_ATTEMPTS` × `ORDER_RETRY_DELAY_MS`. Once the cause is fixed, send them back to the subscriber with the `replay` command, which runs once and exits:

```bash
node dist/main.replay.js --limit 1000
node dist/main.replay.js --type transcription.transcription_completed
```

It reads the same variables as the subscriber (`RABBITMQ_URL`, `ORDER_QUEUE`, `ORDER_DEAD_LETTER_QUEUE`, `EVENT_NAMESPACE`, the database). Each message goes back to `ORDER_QUEUE` itself, not to the exchange, so no other service receives it again; it keeps its signature and loses the headers that counted its failures; its line in the inbox, left failed, is reopened, so that it is applied and not taken for a duplicate. A message is removed from the dead queue only once the broker confirmed it back. With `--type`, messages of other types are left in the dead queue, which is what to use when it is shared with other services. In Kubernetes, run it as a Job from `etc/kubernetes/jobs/replay-dead-letters.yaml`, which no deployment includes. Moving the messages by hand with the shovel does not work: their inbox lines would make them look already handled.
