---
title: Performance
summary: What the whole chain of four services was measured to take around the models, how it was measured, the figures, what they say and do not say, and how to repeat the measurement.
order: 10
---

The captioning service adds little work of its own: it asks for a read grant, sends two orders and stores the tracks. What was measured is therefore the whole chain: the time the four services together add around the models of transcription and translation, and the memory the captioning service holds while doing it.

## What was measured, and how

| Aspect | Setting |
|---|---|
| Machine | One workstation with 32 cores, running every container |
| Services | Real containers of the file manager, the transcription service, the translation service and the captioning service, with PostgreSQL and RabbitMQ |
| Engines | The engines of transcription and translation ran *models without weights*, set up as their own documentation describes: stand-ins that answer at once with made-up text instead of running a neural network |
| Media | Audios of 192 seconds |
| Languages | English and French as target languages; in the run of ten audios the speech was Spanish |
| Measures | The time from asking until every track was stored, and the memory of each process of the captioning service after the run |

Because the models did no real work, the figures are what the four services add around the models: queues, messages, read grants, joining results and storing tracks. They do not include the time of transcribing or translating.

## The figures

| Run | Result |
|---|---|
| One audio of 192 seconds asked for through `POST /v1/captionings`, into English and French | Completed in 3.9 seconds: transcription, translation and the English and French tracks stored |
| Ten audios of 192 seconds uploaded at once to the file manager, captioned on their own from `file_available` | All ten completed in 12.7 seconds, with 30 tracks stored: the original in Spanish, English and French for each |
| Memory of each process of the captioning service after the run | 78 to 96 MiB |

## What the figures say

- Around the models, the chain takes a few seconds per captioning: 3.9 seconds for one audio, and 12.7 seconds for ten at once. With real models, the time of a captioning is that of the transcription and the translation of its audio; the services add little to it.
- Ten captionings started at once by new files completed together, every track stored, on the same machine as everything else.
- Each process of the captioning service stayed under 100 MiB after the run, which fits the requests and limits of the Kubernetes base (128 to 256 MiB requested, 256 to 768 MiB allowed).

## What they do not say

- They do not measure the transcription or translation engines with real models, whose time and memory are measured in the studies of those services.
- They come from one machine with every service on it, so they include no network latency between machines.
- They cover at most ten captionings at once; the sources do not say which in-flight limits were set for the run.

## Recommended configuration

With real models, the time is that of the models: the transcription and translation services keep the queues and use their engines as fully as their slots allow.

## How to repeat it

The repository does not hold a script for this measurement. To repeat it:

1. Run the four services and their engines on one machine, with the engines of transcription and translation running models without weights (see their own documentation), PostgreSQL and RabbitMQ, and the captioning service connected as in [Connect the three services](page:guides/connect-the-three-services).
2. For the single run, set `DEFAULT_TARGET_LANGUAGES` as you wish and ask for one audio with `"target_languages": ["en", "fr"]` and `"source_language": "es"`.
3. For the parallel run, set `AUTO_CAPTION=true` and `DEFAULT_TARGET_LANGUAGES=en,fr`, and upload ten audios to the file manager at once.
4. Take the times from the captionings themselves: `created_at` and `finished_at` of each one in `GET /v1/captionings`, or the `fired_at` of `captioning_started` and `captioning_completed` on the bus.
5. Read the memory of each container of the captioning service once the run is over, for example with `docker stats --no-stream`.

## A bulk of captionings, without the models

Measured on 16 December 2026, to know what the service costs when thousands of captionings are asked for at once, as a bulk script does (about 2 000 captionings plus 1 050 for files whose speech already has a caption written by a person).

| Aspect | Setting |
|---|---|
| Machine | One workstation; PostgreSQL 17, RabbitMQ 4, the three processes of the service (`worker`, `publisher`, `subscriber`) and the stand-ins, all on the same four cores |
| Stand-ins | `tools/bench-flow.mjs` answers every order on the bus as the file manager, the transcription service and the translation service would, at once, with 20 ms between the events of one answer |
| Work | Every captioning with three target languages; those with a caption written by a person translate it instead of transcribing |
| Database | A commit costs 12 ms on this machine (measured), far more than on a managed database, so the figures show where commits are spent |

| Run | Before | After |
|---|---|---|
| 450 captionings (150 with a caption written by a person) | 174 s (and, without the fix of the pool, no progress at all: see below) | 110 s |
| Commits per captioning | 209 | 84 |
| Reconnections to the broker (heartbeat errors) | 136 | 0 |
| Messages received twice | 4 300 | 0 |
| 3 050 captionings (1 050 with a caption written by a person) | Did not drain: 121 completed in five minutes | 809 s, every one completed, 11 150 tracks stored |
| Peak resident memory, 3 050 captionings | | `subscriber` 396 MiB, `worker` 348 MiB, `publisher` 283 MiB |
| CPU, 3 050 captionings | | `subscriber` 237 s, `worker` 202 s, `publisher` 25 s |
| Mean time to complete, by priority (3 050) | | `high` 96 s, `normal` 448 s, `low` 752 s |

### What the measurement found and what changed

- **The subscriber stalled under a burst of orders.** The order handler checked whether the order was known through the shared client inside its own transaction: each order held one connection and waited for a second. With 16 orders at once (`ORDER_PREFETCH`) and 10 connections, all of them waited until their transactions timed out after 300 s. Reads inside a transaction now go through it; `tests/integration/connection-pool.spec.ts` sends 12 orders at once to a pool of 2.
- **The pool ignored its settings.** `DB_CONNECTION_LIMIT` and `DB_POOL_TIMEOUT` were documented and never reached the pool, which kept 10 connections and waited for one without limit. They are applied now.
- **Every message nobody listened to reconnected the publisher.** The messaging library answers any failed publication by closing its connection, and the broker returns a message whose routing key has no queue. The publisher reconnects now only when its connection is down (`SteadyEventPublisher`).
- **Two commits per message in the outbox.** The connector claimed each message with its own statement and wrote each confirmed publication with another. A batch is now claimed in one statement and the publications confirmed together are written together (`BatchedOutbox`).
- **A commit per metric event.** The metric events of the bus are written in batches of up to 500, at most a second late (`BatchedMetricsSink`).
- **A claim per kind of work.** The worker claimed each of its nine kinds of work with its own statement, every time a job ended; it claims them in one statement now, and writes back the jobs that ended together in one more.
- **Captionings that wait for a caption written by a person looked every two seconds.** A thousand of them filled the lane of the starts. The answer of the file manager wakes the job now, and it looks again only every 15 seconds.

The time of one captioning in this run is that of the queue it waits in, not of its own work: the priorities are kept (`high` first), and every captioning moved forward; the longest wait without any captioning ending, 61 s, was at the start, before the first ones reached their tracks.

### The statements of the database

`tools/bench-database.mjs` seeds 2 000 or 20 000 captionings with their tracks, history and grants, 146 000 jobs, 120 000 messages in the outbox, 160 000 in the inbox and 400 000 metric events, and times every hot statement with `EXPLAIN (ANALYZE, BUFFERS)`. With 20 000 captionings every read of the API, the sweeper, the claims and the mirror takes under 2 ms through an index. The retention reads whole tables (process queue 16 ms, outbox 21 ms, inbox 25 ms, metrics 47 ms, captionings 234 ms for a batch of 5 000 with their tracks), once an hour; an index for each would cost a write on every message to save that, so none was added.

### Recommended configuration

- `DB_CONNECTION_LIMIT`: 10 is enough for the `subscriber` and the `publisher`; give the `worker` 20 when `WORKER_CONCURRENCY` stays at 8.
- Memory: under a bulk the `subscriber` and the `publisher` reached 300 to 400 MiB on this machine, above the 256 MiB limit of the Kubernetes base; give them 512 MiB.
- `WORKER_PLAN_CONCURRENCY` 8 instead of 2 shortened the run of 450 by 8 % only: the queues of the other services and the commits are what bound it, so the default stays.

### How to repeat it

1. `npm run build`, and a PostgreSQL database and a RabbitMQ of your own, never those of a deployment.
2. `DATABASE_URL=<database> npx prisma migrate deploy`.
3. `BENCH_DATABASE_URL=<database> BENCH_RABBITMQ_URL=<broker> BENCH_CAPTIONINGS=2000 BENCH_MANUAL=1050 node tools/bench-flow.mjs`. The database is emptied, so its name must contain `bench`. `BENCH_LATENCY_MS` delays every answer of the stand-ins, `BENCH_STAGGER_MS` spaces the events of one answer, and with `pg_stat_statements` installed the busiest statements are printed too.
4. `BENCH_DATABASE_URL=<database> BENCH_CAPTIONINGS=20000 node tools/bench-database.mjs` for the statements.

## The worker, the pool and the queue tables, as in the other services

Measured on 16 December 2026 in the same way, after the transcription and translation services found these in their own queues: `jit=off` on every connection, the claim of every kind updating its rows by an array of ids, kinds found empty skipped for a second unless a job that feeds them ends, a single result written without a transaction, the operations counting only open jobs and the bus figures of the namespace, and autovacuum thresholds for the busiest tables.

| Statement, 20 000 captionings and 3 050 starts waiting | Before (ms) | After (ms) |
|---|---|---|
| Claim of every kind | 3.9 (joined to the picked set) | 4.6 (by an array of ids) |
| Queue counts of the operations | 26.9 | 1.5 |
| Bus figures of the last hour | 4.1 | 0.5 |

The claims of this service are cheap enough that PostgreSQL never compiled them (with JIT on or off they take the same) and the planner joined the picked rows through the primary key, so neither change moves them here; they are kept so that a larger queue or a worse estimate cannot turn them into the slow plans the other services met. A bulk of 450 captionings drained in 95 s on average both before and after (84, 92 and 110 s before; 97, 91 and 98 s after), with the same statements and commits: almost every job of this service is queued by the subscriber, not by another job, so a kind found empty is asked for again at most a second later, which this run did not show.
