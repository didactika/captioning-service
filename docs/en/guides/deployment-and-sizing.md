---
title: Deployment and sizing
summary: How many processes of each kind to run, the cores and memory they take, how the concurrency of the worker and the database connections relate, and what to know about Docker Compose, Kubernetes, network policies and updates.
order: 80
---

The captioning service does little work of its own: it stores captionings, sends a few orders or calls, joins results and writes WebVTT. The heavy work happens in the transcription and translation services. Sizing it is mostly about the worker and the database.

## How many processes

| Process | How many | Why |
|---|---|---|
| `api` | Two or more behind a load balancer | It keeps no state, so copies are interchangeable; two keep the API up during an update. The Kubernetes base runs two |
| `worker` | One, or more for more jobs at once | Jobs are claimed with a lock that skips rows another worker holds, so several workers never take the same job. The base runs one |
| `subscriber` | One | It reads the queue of the service; the inbox makes a repeated delivery harmless. The base runs one |
| `publisher` | One | It sends the outbox to the broker. The base runs one |
| Migration | Once per version, before the others | It applies the database changes |

Without a message bus (both transports `api`, `EVENTS_ENABLED=false`), run only `api` and `worker`.

## Resources

| Process | Kubernetes base: request | Kubernetes base: limit | Measured |
|---|---|---|---|
| `api` | 100m cores, 192 MiB | 512 MiB | 78 to 96 MiB per process |
| `worker` | 100m cores, 256 MiB | 768 MiB | |
| `subscriber` | 50m cores, 128 MiB | 512 MiB | |
| `publisher` | 50m cores, 128 MiB | 512 MiB | |
| Migration | 50m cores, 128 MiB | 512 MiB | |

The measured figure comes from a study in which the four services captioned ten audios of 192 seconds at once on one workstation with 32 cores, with models without weights in the engines: after the run, each process of the captioning service held 78 to 96 MiB. See [Performance](page:studies/performance). The processor is used only for short bursts: validating messages, joining results, writing WebVTT.

## How the settings relate

### Work sent to the other services

The service holds no captioning back: each one is sent to the transcription and translation services at once and waits in their queues, and its priority travels with the order.

By the bus, the medium is given to the transcription service when that service asks for it (`TRANSCRIPTION_MEDIA_ON_DEMAND`, `true` by default). Turn it off only while the transcription service does not have `provide_media`.

### The worker

| Setting | Default | Meaning |
|---|---|---|
| `WORKER_PLAN_CONCURRENCY` | 2 | Start jobs and media provision jobs run at once by one worker, for each of those two kinds |
| `WORKER_CONCURRENCY` | 8 | Polls, publications of tracks, retranslations and remote cancellations run at once by one worker, for each of those five kinds |
| Fixed | 2 | `TRANSCRIPT_READY` and `TRANSLATION_READY` at once |
| `WORKER_POLL_MIN_MS`, `WORKER_POLL_MAX_MS` | 500, 5000 | How often an idle worker looks for work: from 0.5 seconds, doubling to 5 seconds while it finds none |

A start job is short: with the file manager on the bus it writes one order; through its API it makes up to three calls. Raise `WORKER_CONCURRENCY` when many tracks wait in `TRACK_PUBLICATION` (see the queue in [Operations](page:guides/operations)), or when many captionings are polled with `SERVICES_TRANSPORT` `api` or `both`.

### The database

Each process opens up to `DB_CONNECTION_LIMIT` connections (10), or else the `connection_limit` of `DATABASE_URL`, and a query waits up to `DB_POOL_TIMEOUT` seconds (20) for a free one before it fails. A transaction never needs a second connection, so a pool smaller than the work at once makes work wait, never stall. With the defaults one worker may run up to 49 jobs at once (2 starts, 2 media provisions, 8 of each of the two polls, of the publications, of the retranslations and of the remote cancellations, 2 of each of the two result jobs, and 1 retention), and each of them uses the database. Raise the connection limit of the worker when you raise `WORKER_CONCURRENCY`, and check that the server accepts the connections of every process together.

### Grants and polling

| Setting | Default | Relation |
|---|---|---|
| `MEDIA_GRANT_SECONDS` | 3600 (1 hour) | With the medium given on demand, long enough for the transcription service to read the audio; otherwise longer than the time a transcription may wait in the queue of the transcription service |
| `MEDIA_GRANT_RENEWALS` | 2 | How many times a grant that stopped working, or a retryable refusal of the file manager, is tried again |
| `POLL_INTERVAL_MS` | 15000 | With `api` or `both`: how often a transcription or translation is read. Each captioning in flight makes one call per interval |
| `POLL_FALLBACK_MS` | 600000 (10 minutes) | With `both`: how long the events have before the API is polled |
| `SERVICE_TIMEOUT_MS` | 60000 | The longest a call to another service may take before it counts as failed |

With `api`, the calls per minute to each service are about the captionings in flight times 60 000 divided by `POLL_INTERVAL_MS`: 8 captionings every 15 seconds make about 32 calls a minute.

### Messages

| Setting | Default | Relation |
|---|---|---|
| `EVENT_MAX_BYTES` | 1 MiB | The largest message the service writes. The order `translate_content` carries every segment of the transcript, and `store_attachment` the whole WebVTT of a track; a message over the limit cannot be written. A transcript too large fails the languages to translate (`translation_content_too_large`) and a WebVTT too large fails its track (`publication_caption_too_large`), without further attempts. Raise it for very long media, together with the limits of the broker |
| `ORDER_PREFETCH` | 16 | Messages the subscriber holds at once |
| `PUBLISH_INTERVAL_MS`, `PUBLISH_BATCH_SIZE` | 2000, 100 | How often the publisher reads the outbox and how many messages it sends each time |

## Docker Compose

The Compose file runs one copy of each process on one machine, with the root file system read-only, `/tmp` in memory, no Linux capabilities and no way to gain privileges. It starts its own PostgreSQL and, with the `events` profile, its own RabbitMQ. To work by the bus with the other services, the captioning service must use their broker: point `RABBITMQ_URL` at it. More workers can be started with `docker compose --profile events up -d --scale worker=2`.

## Kubernetes

The base in `etc/kubernetes/base` runs two API pods behind a service on port 80, one worker, one subscriber and one publisher, with a pod disruption budget that keeps one API pod during voluntary disruptions. Every pod runs as the user 1000, with a read-only root file system, no capabilities, the default seccomp profile and no service account token. The worker has 60 seconds to stop; the others 30.

### Network policies

| Policy | Effect |
|---|---|
| `captioning-service` | The API pods take traffic on port 3000 only from pods of their namespace and from the namespace `ingress` |
| `captioning-service-no-ingress` | The worker, subscriber and publisher take no traffic at all |

Outgoing traffic is not restricted. If your cluster restricts it, allow: every process to PostgreSQL; the subscriber and publisher to RabbitMQ; the worker to the APIs of the services it calls through their API.

### Secrets

| Secret | Mounted in | Path |
|---|---|---|
| `captioning-service-env` | Every process and the migration, as variables | `DATABASE_URL`, `RABBITMQ_URL` |
| `captioning-service-keys` | `api` | `/run/secrets/captioning-service/keys.json` |
| `captioning-service-services` | `worker` | `/run/secrets/captioning-service-services/{file-manager,transcription,translation}-key` |

The base sets the three `*_KEY_FILE` variables to these paths in the config map and mounts the secret `captioning-service-services` in the worker, so the secret must exist; the worker reads each key only when the transport of its service uses the API, and the example overlay builds the secret from three files. The files of message keys (`EVENT_*_FILE`) are not mounted by the base: add a secret and mount it in `api`, `worker` and `subscriber` when you turn signatures or sealed fields on.

## Updating

1. Read `CHANGELOG.md`.
2. Apply the migration of the new version first.
3. Roll the processes. The API is updated one pod at a time with no pod unavailable. The worker finishes the jobs in flight within ten seconds of `SIGTERM` and hands the others back to the queue; the subscriber and the publisher finish the messages they hold. Jobs and messages live in the database and the broker, so nothing queued is lost.
4. A captioning in progress goes on with the new version where the old one left it.
