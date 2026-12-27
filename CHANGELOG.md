# Changelog

Every change that matters to whoever deploys or calls the service. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed (languages and endings: read before upgrading)

- **Breaking.** A captioning no longer ends `completed_with_failures`. It ends `completed` once
  every language ended and at least one was stored or kept (or the medium had no speech), with
  the number that failed in the last step of its history (`1 of 3 languages failed`), and
  `failed` when none was, with the strongest reason, as before. Each language keeps its own
  outcome. The status filter of `GET /v1/captionings` no longer takes `completed_with_failures`
  (`400`), and `captioning_completed` always says `status: completed`. A consumer that waited
  for `completed_with_failures` as an end must take `completed` and read the outcome of each
  language.
- **Breaking.** `tracks` is renamed `languages` in the captioning of the API and in
  `captioning_completed`. Each language gains `uuid` (a UUID version 5 of the captioning and the
  language, the same on every retry and in every event about it), `history` (`{status, at,
  reason?}`, written on every move), `attempts`, `translation.uuid` (the request of the
  translation that produced it) and `content_kept`; an outcome in `captioning_completed` gains
  `uuid` and may be `canceled`.
- A review that rejects a captioning fails only its held languages, each with `review_rejected`,
  and the captioning ends by the rules above: `completed` when a language had already been
  stored, `failed` with `review_rejected` when none was. Before, it failed the whole captioning.
- The text of the original language is kept, after it is stored, while any language of the
  captioning is failed, so that a retry can translate from it; it is forgotten once every language
  ended without a failure, or with the captioning by the retention. The text of a caption a person
  wrote, when it is what the languages are translated from, is kept on the original the same way.
  A translation forgets its text once stored or failed, as before.
- `caption_published` names the language by its `uuid` (`track.uuid`), and comes `after_end` also
  when the store answers after the captioning completed.

### Added

- Every language of a captioning is a record of its own, and can be retried on its own.
  `GET /v1/captionings/{uuid}/languages/{language}` (`captionings:read`) reads one;
  `POST /v1/captionings/{uuid}/languages/{language}/retry` (`captionings:write`, the requester of
  the captioning only) asks again for a failed one: a translation is translated again from the text
  of the original by the new job `RETRANSLATION`, with a `request.uuid` of its own that counts the
  attempts (a retry sent twice translates once); the original is stored again. A captioning that
  had ended, or waits for a review, is reopened (`translation_requested` or `publishing`, with
  the reason in its history) and ends again, with a new `captioning_completed` or
  `captioning_failed`. It answers `202` with the captioning, `404` for an unknown language,
  `409 language_not_failed`, `409 language_not_retryable` (a review rejected it, its text is no
  longer kept, or the transcription failed and there is no text) or `409 captioning_in_progress`
  (the file has another captioning in progress).
- `GET /v1/captionings/{uuid}/languages/{language}/content` answers the WebVTT of a language while
  its text is kept (`held`, `ready`, `storing`, or the original while a retry may need it), and
  `404 content_not_kept` once it is not; a reviewer reads the held text before deciding. It takes
  `captionings:read` (the own captionings, all with `captionings:read_all`) or
  `captionings:review` (any requester). A route may now name several scopes, any of which opens it.
- New events `caption_failed` (one language failed, with its failure and `cause`) and
  `caption_canceled` (one language canceled with its captioning).
- `POST /v1/captionings/{uuid}/retranscribe` takes an optional body `{"transcript_mode": "verbatim" | "clean",
  "region_max_seconds": n}` (`n` above 0 and up to 600), to transcribe again in clean mode, or in
  shorter regions, when a loop of repeated words comes back. The options are kept on the captioning
  (`transcription.mode` and `transcription.region_max_seconds` in the API, and in the history) and
  sent in `options` of every later transcription of it, in `transcribe_media` and through the API
  of the transcription service, which needs the version that takes them. A model that cannot honour
  one fails the captioning with `transcription_option_unsupported`. No body keeps today's behaviour.
- `GET /v1/captionings` filters by `language` (a target language), `language_status` (at least one
  language in that status; with `language`, that language) and `reference_prefix` (the references
  of a campaign, such as `campaign:2026-spring:`), combinable with the others. Each is served by an
  index: a GIN index on the target languages, an index of the languages by status and code, and a
  B-tree index with `varchar_pattern_ops` on the reference; on 10 000 captionings each list takes
  well under a millisecond in `tools/bench-database.mjs`.
- Reviews. `transcription_completed` and the result API of the transcription service may list in
  `transcript.review` stretches left out of the transcript (`repetition`), and
  `translation_completed` and its result API in `target.review` segments left without
  translation (`broken`); a message without them has nothing to review. They are kept in the new
  `review` of a captioning (`{stage, language, start_ms, end_ms, reason}`, a translation at the
  times of the segment it names) and the tracks concerned are held (new track status `held`)
  instead of stored: every track when the transcription reported something, the one translation
  otherwise. Once every text is ready and every other track ended, the captioning moves to the new
  status `needs_review` (`waiting_on: captioning.review`), publishes
  `captioning_review_required`, has its read grants revoked and has no deadline: no sweep, resend
  or undelivered order fails it. `POST /v1/captionings/{uuid}/approve` (`202`) stores the held
  tracks, `/retranscribe` (`202`) starts the same captioning again with new requests to the
  transcription and translation services, and `/reject` (`200`) fails it with `review_rejected`;
  each needs the new scope `captionings:review`, acts on the captioning of any requester and
  answers `409 not_in_review` outside `needs_review`. `GET /v1/captionings?status=needs_review`
  lists them. A file keeps a captioning in `needs_review` as its captioning in progress.
  Migrations `20261217120000_captioning_needs_review` (enum values and the columns `review` and
  `retranscriptions`, nothing dropped) and `20261217120100_one_active_captioning_per_file_in_review`
  (the partial unique index of one captioning in progress per file, rebuilt with `NEEDS_REVIEW`).
- The life of a file in the file manager: `file_created`, `file_imported`, `file_failed` and
  `file_expired` are taken besides `file_available` and `file_deleted`, and the status of every
  file is mirrored in `mirror_file_manager.file`, ordered by `fired_at` (an older event changes
  nothing). A captioning is never sent anywhere while its file is `pending_upload` or
  `processing`: it waits (`waiting_on: file_manager.file`, a new value), looking again every
  thirty seconds, until the file is available or its deadline passes. A file that fails or
  expires fails every captioning of it in progress with `file_manager_file_failed` or
  `file_manager_file_expired` (not retryable); one asked for later fails at its start, and a
  file deleted before the start fails it with `file_manager_file_deleted`. A file imported is
  never captioned on its own. Through the API, the start reads the status of the file once, and a
  grant refused with `409 file_not_available` waits instead of spending an attempt.
- `FILE_MANAGER_REVOKES_BY_BUS` (default `false`): with `FILE_MANAGER_TRANSPORT=bus`, the read grants
  of a captioning that ended are revoked with the order `revoke_read_grant`, in the transaction
  that ends it. Turn it on once the file manager takes that order. A grant issued after its
  captioning ended is now revoked at once, by the bus or through the API. The order follows the
  contract of the file manager: one per captioning, with its grant in `grant` or its grants in
  `grants` (up to 100), and no `file`.
- `transcription.finished_at` in the API: when the whole transcript arrived.
- `operations.deleted_record` and `DELETED_RECORD_RETENTION_MS` (default a day): `file_deleted`
  removes the file from `mirror_file_manager.file` and leaves the mark of its deletion until it
  expires, so that an older event of the file that arrives after it does not write it back; a
  captioning of the file asked for meanwhile fails at its start with `file_manager_file_deleted`,
  and the retention of the worker sweeps the marks that expired (target `deleted_record`). A newer
  event than the deletion writes the file again and forgets the mark.

### Changed

- The technical documentation (`docs/en|es/technical`) follows the code again. The lifecycles of a
  captioning and of a track show `needs_review` and `held`; the domain has the review entry and
  the rules RN-020 to RN-025; there are RF-014, RF-015, RNF-010 and the actor Reviewer; and the new
  use case UC-009 "Review a captioning" extends "Caption a file" with its analysis, design and
  implementation. Every use-case card now carries the RUP sections that were missing: secondary
  actors, trigger, stakeholders, exception flows, special requirements, extension points and
  scenarios mapped to their tests. The data model gains `language_detected_at`, `review` and
  `retranscriptions`, and the design lists the `replay` process and `captioning_tombstone`.
  The `file:line` references of the implementation cards point at the code again. The guides
  list `captioning_review_required`, the review requests of the Postman collection, the job
  `MEDIA_PROVISION`, the failure stage `review` and the admin key with `captionings:review`.

- The worker, the pool and the queue tables work as in the transcription and translation
  services: every connection opens with `jit=off` (not behind PgBouncer, where it is set for the
  role); the claim of every kind updates the rows it picked by an array of ids, so the planner
  never reads the whole queue to join them; a kind the queue had none of is not asked for again
  for a second unless a job that feeds it ends (`feeds` of each route); a single result is written
  in one statement without a transaction around it; the queue counts of the operations read only
  the open jobs, and the bus figures only those of the namespace of the service. The process queue, the captionings, their tracks and result parts, and the outbox and inbox are analyzed after 2 % of their rows change and vacuumed after 5 % (migration `20261217100000_autovacuum_for_queues`, storage settings only). Measured with 20 000 captionings: the queue counts 27 ms → 1.6 ms, the bus figures 4.1 ms → 0.5 ms; a bulk of 450 drains in the same time as before (95 s on average of three runs each).
- Fewer commits for the same work, measured with 450 captionings through stand-ins of the other
  services (`tools/bench-flow.mjs`): 209 commits per captioning before, 84 now, and the run
  drained in 110 s instead of 174 s. The outbox claims a batch in one statement and writes the
  confirmed publications together; the metric events of the bus are written in batches; a worker
  claims every kind of work in one statement and writes back the jobs that ended together. See
  the study of performance.
- The mirror of the files of the file manager follows the rules of every mirror and knows the
  file manager only through its contract. Its row is named by `external_id` (the `file.uuid` of
  the events; the column `uuid` is renamed, no value changes). It is fed by the events alone:
  a read of the file through the API of the file manager (`FILE_MANAGER_TRANSPORT=api`) serves its
  captioning and is no longer written there, and `fired_at` against `last_event_fired_at` is the
  only key that orders the writes. Rows already written as `deleted` keep their meaning. Stop the
  subscriber and the worker while the migration runs.
- Every read grant asks the file manager for the rendition `audio`, the lightest one with audio,
  which it chooses: a renewal no longer asks for the key of the rendition a former grant read,
  which names something of its provider. Through the API, `GET /v1/files/{uuid}` no longer asks
  for the renditions of the file.
- A store refused by the file manager on the bus is sent again only when its refusal is marked
  retryable (`retries_exhausted`), as its contract defines it; a refusal it marks not retryable
  (`superseded`, `exists`, `invalid_order`, `invalid_attachment`) fails the track at once with
  `publication_<reason_code>`.
- `file_imported` is read with the statuses its contract lists (`pending_upload`, `processing`,
  `available`, `failed`); one with any other is set aside as not following its schema.
- The examples name invented models of the translation service (`from_romance`, `to_romance`)
  instead of the models of an engine, and the documentation describes the other services only
  through their contracts: their own settings are no longer named.

### Fixed

- `keys --event-keys` refuses a `--types` that names no type (`""` or `" , "`). `" , "` printed a
  trusted key with `types: []`, which may sign every message: look for that in
  `EVENT_TRUSTED_KEYS_FILE` and replace it with the types of its service.
- `keys --expires` takes only an ISO 8601 date, or a date and time with `Z` or an offset. An empty
  value issued a key that never expired, a time without an offset was read as the local time of
  the machine, and a day that does not exist, such as `2030-02-31`, was moved into the next month.
- The subscriber no longer stalls under a burst of orders. The check of whether an order was
  already taken read through the shared client inside the transaction of the order, so every
  order held one connection and waited for a second: with more orders at once than the pool had
  connections (`ORDER_PREFETCH` 16 against 10), every one of them waited until its transaction
  timed out (300 s). Reads inside a transaction now go through it.
- `DB_CONNECTION_LIMIT` and `DB_POOL_TIMEOUT` (and `connection_limit` and `pool_timeout` of
  `DATABASE_URL`) size the pool of every process, as the documentation said: the pool kept the
  defaults of `pg` (10 connections, waiting for one for ever) whatever they said.
- The publisher no longer reconnects to the broker for a message the broker returns because no
  queue is bound to its routing key. It closed its connection, failing every publication in
  flight with it, and left a socket behind whose heartbeat then reported a timeout: 136 errors and
  4 300 messages delivered twice in a run of 450 captionings; none now.
- A captioning that waits for the caption a person wrote goes on as soon as the file manager
  answers, instead of looking again every two seconds; a thousand such captionings filled the lane
  of the starts with looks that found nothing.
- The test of the replay of the dead-letter queue waits for the line of the message in the inbox
  to be marked done, which the subscriber writes after the captioning, instead of reading it the
  moment the captioning appears.
- API: a request that carries a body has its credential checked before the body is read. An
  anonymous one, or one with an unknown key, is answered `401` at once, so nobody makes the
  service read and parse up to `BODY_LIMIT_BYTES` without being known; it used to be answered
  `400` for a body that was not JSON, and only then `401`.
- API: a `request.reference` (in the body or as the `reference` filter) with the NUL character
  is answered `400`; it used to reach the database and answer `500`. The order `caption_file`
  with one is set aside as invalid instead of being retried until the dead-letter queue.
- API: a `cursor` the service did not write (a position whose time is not a date, or whose uuid
  is not a uuid) is answered `400 invalid_request`; it used to answer `500`.
- API and orders: the nil uuid is refused as `file.uuid`; a captioning of it was hidden from every
  list, since that uuid marks the cancellations that arrived before their captioning.
- API: `page` and `limit` are read as decimal digits only (`0x10` or `1e1` are `400`).
- API: a body of another type than JSON, such as `text/plain`, is answered `415` instead of being
  read as a string; an empty body with `Content-Type: application/json`, as some clients send with
  `DELETE`, is no body instead of `400`. `405` and `415` have their own titles, and `413` and
  `415` are in the contract of `POST /v1/captionings`.
- A service key stops working at its expiry date even while it is remembered; it used to work up
  to a minute longer.
- File manager answers (`read_grant_issued`, `read_grant_refused`, `attachment_read`,
  `attachment_read_refused`, `attachment_stored`, `attachment_refused`) whose
  `request.reference` names no captioning are ignored; they used to fail in the database and be
  retried until the dead-letter queue.
- `file_available` of a file whose name is longer than 500 characters (the file manager allows
  1024) used to fail in the database and never caption the file: `captioning.file_name` grows to
  1024 characters (migration `20261216230000_file_name_as_long_as_the_file_manager`, which only
  widens the column). A name over 1024, a library provider over 40 or an `external_id` over 255,
  or the NUL character in the name, make the event invalid instead of retried.
- `file_failed` with a `failure.reason_code` longer than 80 characters used to fail in the
  database and leave the captionings of the file waiting; the reason is kept cut to 80.
- A part of a transcription or a translation whose `index` is not lower than its `count` is
  invalid; it used to be kept, completed the parts and failed the captioning with
  `transcription_result_mismatch`. Negative segment times are invalid too, and a language longer
  than 16 characters in `language_detected` or `transcription_completed` is invalid instead of
  failing in the database.
- An order larger than `EVENT_MAX_BYTES` is no longer retried until the job runs out of attempts
  and the captioning times out: `translate_content` fails the translated tracks with
  `translation_content_too_large` and the original track is still stored, and `store_attachment`
  fails its track with `publication_caption_too_large`.
- OpenAPI: `MEDIA_PROVISION` is one of the job types of `GET /v1/operations/queue`; language codes
  are documented as read case-insensitively; an empty `target_languages` asks only for the track
  in the language of the speech.
- AsyncAPI: the limits above, and that the transcription service takes only https grant addresses.
- The tests build the HTTP application with the same adapter and request handling as the API.
- API: `captionings:read_all` let a caller cancel the captionings of others (also those started by
  orders or new files) and take their `request.uuid` (`200` with someone else's captioning). Cancel
  now needs ownership (`404` otherwise; others are canceled with the order `cancel_captioning`),
  and a `request.uuid` of another owner is `409 request_uuid_taken` whatever the scopes.
- API: the rate limit ran as a separate guard counting by address, so callers behind one address
  shared one budget and a valid key could get `429` for the failures of others. The limit now
  lives in the authentication (`RequestLimiter`, the same as the transcription service): per
  identity once its credential is checked, failed authentications per address, an address past
  that refused before any credential is checked, the health routes not limited.
  `@nestjs/throttler` is no longer a dependency.
- API: broken UTF-16 (a lone surrogate) in a `request.reference` is refused with `400` like the
  NUL character; it used to be stored changed to U+FFFD.
- Bus: a message with a NUL character or broken UTF-16 anywhere could not be recorded in the
  inbox (`jsonb`), and the library put it back in the queue for ever. The inbox now records a
  copy with those characters written as U+FFFD (`StorableInbox`), and the handler sets the
  message aside as off its schema, so nothing derived from it is ever sent on.
- Bus: `caption_file` with an unknown field inside `request` was set aside; orders are read
  tolerantly at every level, as the AsyncAPI allows.
- Bus: of several `language_detected` for one transcription the first to arrive stayed; the
  newest by `fired_at` counts now (`captioning.language_detected_at`, migration
  `20261216233000_captioning_language_detected_at`, a new nullable column).

- Worker: a kind of work may have a maximum runtime (`maxRuntimeMsFor`); a run past it has its
  signal aborted, so work that can stop does, and counts as a failed attempt, so a stuck call never
  holds a slot for ever. Runners receive the signal. Queueing takes a delay measured by the database
  clock (`delayMs`). A kind with no runner fails instead of being reported as canceled.
- Every instant the service writes is read from the clock of the database: `finished_at`,
  `started_at`, `stored_at`, `transcribed_at`, the history of a new captioning, the `fired_at` of
  every event and order, and the delays of the jobs it queues (a refused grant, a refused store,
  the first poll).
- The outbox refuses to write an event outside the transaction of the change it tells about; an
  alert that tells of no change is written on its own.
- `transcription_failed` reads `failure.side`: with `requester` its `retryable` stands; with
  `service` a cause that passes is retryable too. `translation_request_completed` with
  `status: failed` fails the languages it does not name with the failure of the whole request
  rather than `translation_not_reported`.
- A caption written by a person that arrives after the captioning went on without it is noted in
  its history instead of being dropped without a trace.
- A file manager that answers `410 file_deleted` is no longer taken as a missing file
  (`file_manager_not_found`) but as `file_manager_file_deleted`.

- `created_at` and `updated_at` are stamped by the database clock: triggers set `created_at` on
  every insert and `updated_at` on every insert and update, for every table of the service (the
  tables of the bus library excepted), with `clock_timestamp()` so rows of one transaction keep
  their order. Prisma stamped them with the clock of the host that wrote, which drifts between
  replicas.
- Polling through the APIs follows the statuses of the other services: a transcription `rejected`
  fails the captioning like `failed`, `preparing` and `prepared` are still waits (only `transcribing`
  and `assembling` move the captioning to `transcribing`), and a translation `partially_completed`
  ends it like `completed`, with the failed languages failing their tracks.

### Changed (statuses, failures and events: read before upgrading)

- New captioning statuses: `publishing` (every text is ready, or failed, and the stores of the
  tracks are awaited) and `completed_with_failures` (at least one track stored or kept and at
  least one failed). `completed` now means every track was stored or kept (or the medium had no
  speech); before, it also covered a captioning with failed tracks, even its original. The
  captioning now also passes through `transcription_requested` and `translation_requested`
  through the API transport, and reaches `transcribing` and `translating` when polling finds the
  work running. `transcribed` is only the step between the transcript and the translation order;
  a captioning with nothing to translate goes to `publishing`, no longer stays `transcribing`.
  The statuses that have not ended are `waiting`, `transcription_requested`, `transcribing`,
  `transcribed`, `translation_requested`, `translating` and `publishing`.
- New track status `storing`: sent to the file manager by the bus, its answer awaited (it stayed
  `ready` before).
- A captioning shows `waiting_on` (what it waits for besides its status), `deadline_at` and
  `last_progress_at`, written only by the ledger, in the API and the OpenAPI contract.
- One taxonomy of failures: every `reason_code` is `<stage>_<cause>` and `failure.stage` names the
  stage (`request`, `file_manager`, `transcription`, `translation`, `publication`, `captioning`).
  Renamed: `no_audio` → `file_manager_no_audio`; `too_many_languages`, `captioning_in_progress`,
  `auto_captions_exist` (as a failure of an order) → `request_*` (the API problem codes are
  unchanged); `result_mismatch` → `transcription_result_mismatch` or
  `translation_result_mismatch`; `retries_exhausted` → `<stage>_retries_exhausted`;
  `service_unavailable` → `captioning_internal_error`; a store refused by the file manager →
  `publication_<code>`. `no_track_stored` is gone: a captioning without any stored track fails
  with the reason of its strongest track. `retryable` follows one rule (a new request may
  succeed) and is never true for a track; a track failure has `cause`: `track` or `captioning`.
- `captioning_completed` carries `status` (`completed` or `completed_with_failures`);
  `caption_published` may carry `after_end`; `notification_generated` has the new kinds
  `remote_cancel_undelivered` and `service_access_denied`. An order refused before it starts
  publishes only `captioning_failed`, no longer `captioning_started` first.
- 401 and 403 from another service make the job wait and alert instead of failing the
  captioning at once; 408 and 425 count as busy.
- Polls back off with the age of the remote work, up to `POLL_MAX_INTERVAL_MS` (new).
- The operations counters are kept `OPERATIONS_CACHE_SECONDS` (new, 15) per process.

### Added

- Deadlines: every stage may go `TIMEOUT_<STATUS>_SECONDS` without progress (three days in the
  queues of transcription and translation, twelve hours while they run, six hours otherwise),
  started again by every sign of progress. Past it the worker (`SWEEP_INTERVAL_MS`) sends the
  order of the stage again once, the same `request.uuid`; past the next, the stage fails with
  `<stage>_timeout`. The sweep also moves captionings whose result parts are complete and whose
  status did not move.
- An order nobody takes is given up after `OUTBOX_ORDER_MAX_ATTEMPTS` (new, 60) and its stage
  fails with `<stage>_order_undelivered`.
- `node dist/main.replay.js [--limit N] [--type <routing key>]` sends the dead-letter queue of the
  subscriber back to its queue, reopening the inbox line of each message; Kubernetes Job in
  `etc/kubernetes/jobs/replay-dead-letters.yaml`.
- `transcription_canceled` and `translation_canceled` are consumed: a cancellation this service
  did not ask for fails the captioning, or its open translations, with `<stage>_canceled`.
- A captioning removed by the retention leaves a tombstone, kept `RETENTION_TOMBSTONE_DAYS`
  (new, 365), so that its order delivered again starts nothing.

### Fixed

- Result parts delivered at the same instant could each see one part missing and never move the
  captioning: the row of the captioning is locked while a part is kept and the parts counted.
- Two requests for the same file at the same instant could both start: a partial unique index
  (migration `20261216100100_one_active_captioning_per_file`) allows one captioning in progress
  per file, and the refusal of an order is decided before anything is created, in one transaction.
- Through the API transport, a retried call could pay for a second transcription: the
  `request.uuid` of the transcription and the translation is derived from the captioning (UUID
  version 5) and written before the call, and a call that returns after its captioning was
  canceled is canceled in turn.
- A target language the translation never names fails with `translation_not_reported` instead of
  waiting for ever.
- A store refused by the file manager on the bus is sent again (up to five times) instead of
  failing the captioning; only a file gone fails it, and a caption not accepted fails the track.
- A cancellation no longer lets a job write an order afterwards, and a caption stored while the
  cancellation was on its way is recorded `stored` instead of being hidden.
- A remote cancellation that cannot be delivered waits longer each round (up to twelve hours)
  and then raises `remote_cancel_undelivered` instead of a misleading `captioning_job_failed`.
- The address of a read grant no longer stays in clear on the jobs: it is sealed for the service
  while the job may run and removed when it is done; the uuid of every grant is kept and the
  grants are revoked through the API of the file manager when the captioning ends
  (`FILE_MANAGER_URL` set; its key is now read with `FILE_MANAGER_TRANSPORT=bus` too).
- The caption a person wrote is looked for before deciding that a medium without speech has
  nothing to caption.
- Polls check the fingerprint the remote service gave, not one computed from the same segments.
- A cancellation that arrived before its captioning no longer shows in the lists.
- The parts of a long result are read a page at a time.
- The AsyncAPI examples of `transcription_started` and `translation_started` carried fields the
  schema does not have.

### Migrations

- `20261217180000_language_records`: the columns `uuid`, `history`, `attempts` and
  `translation_uuid` of `captioning.track`, filled for the existing rows (the uuid the service
  computes, one step of history with the status of the row, and the translation of its captioning
  for a translated language); the rows `COMPLETED_WITH_FAILURES` move to `COMPLETED`, with the
  reason in their history, and the enum keeps the value; the job type `RETRANSLATION`; and the
  indexes of the new filters. Nothing is dropped. The uuids are computed in SQL by two helper
  functions (SHA-1 without the `pgcrypto` extension) that the migration removes once done.
- `20261217190000_captioning_transcription_options`: the nullable columns `transcript_mode` and
  `region_max_seconds` of `captioning.captioning`. Nothing is dropped.
- `20261216100000_captioning_deadlines_and_publishing`: new enum values, columns `waiting_on`,
  `deadline_at`, `last_progress_at`, `resent_at`, `grants`, `track.store_attempts`, the table
  `captioning_tombstone`; the captionings in progress get a deadline three days away. Nothing is
  dropped.
- `20261216100100_one_active_captioning_per_file`: the partial unique index. It stops, naming the
  query that lists them, when some files already have two captionings in progress: cancel the
  extra ones and deploy again.
- `20261216235000_mirror_deleted_record`: renames `mirror_file_manager.file.uuid` to
  `external_id` and creates `operations.deleted_record`, with the triggers that stamp its
  instants by the clock of the database. Nothing is dropped; stop the subscriber and the worker
  while it runs, since a process of the previous version writes the column by its old name.

### Fixed

- Worker: the result of a job is written only while its worker still holds the lease, in the
  same statement that checks it; a worker whose lease expired, or that handed its work back on
  shutdown, has its result and everything written with it discarded (`LeaseLostError`). Recovering
  an expired lease counts the lost run as an attempt, so a job that keeps stopping its worker fails
  at `WORKER_MAX_ATTEMPTS` instead of running for ever. A job that keeps waiting fails after six
  hours of waits (or `maxWaits` waits without a time given) with what it was waiting for. Skipped jobs
  release their dedupe key. Leases, retries and waits use the database clock. The pass no longer
  waits for every job in flight when a claim or a write fails, counts the queue at most once a
  minute for its log line, and stops at the end of the shutdown grace. New indexes for the claim
  (type, status, priority, available_at, id) and for retention (status, updated_at).
- The worker looks at the queue every second or so while work runs, not only when a process
  finishes: a long process (a medium being downloaded, a library being synchronised) no longer
  keeps other kinds of work from starting, and the periodic sweeps and the recovery of expired
  leases go on during long passes too. In production a stuck call left the transcription worker
  idle with thousands of plans waiting.
- The captioning no longer chooses a rendition, and so no longer needs to know the provider: it
  asks the file manager for `audio`, through the API (`POST /v1/files/{uuid}/grants`) as through the
  bus, and keeps the rendition named in the answer for its later grants. The file manager picks the
  lightest rendition with audio; before, this service picked it itself and took the original of a
  video of a streaming provider, its heaviest rendition, because the lighter ones have no known size.
  Needs the file manager that takes `audio` through its API.

### Changed

- Code layout: every `interface` and `type` lives in a declaration file
  (`src/types/<feature>/<name>.types.d.ts`, tests: `tests/support/types/<name>.types.d.ts`); zod schemas
  and constants that types derive from stay in their module (`src/shared/http/page-query.schema.ts`,
  `src/modules/auth/scopes.ts`). `npm run typecheck` also checks the declaration files without
  `skipLibCheck`. Nothing changes for callers.
- Every captioning is sent at once: the queues of the work are those of the transcription and
  translation services, which put the requests of their own API first. `TRANSCRIPTION_MAX_IN_FLIGHT`
  and `TRANSLATION_MAX_IN_FLIGHT` are gone.
- New statuses follow each stage: `transcription_requested` (in the queue of the transcription
  service), `transcribing` (on `transcription_started`), `transcribed` (transcript whole),
  `translation_requested` (in the queue of the translation service) and `translating` (on
  `translation_started`); `history` keeps each one with its time. A migration adds them and the job
  `MEDIA_PROVISION`.
- By the bus, with `TRANSCRIPTION_MEDIA_ON_DEMAND` (default), `transcribe_media` goes without the
  address of the medium; when the transcription service reaches its turn it publishes
  `media_requested`, and the read grant is made then and given with the new order `provide_media`
  (sealed like `transcribe_media`). Only as many grants are open at once as the transcription engine
  has slots. `MEDIA_GRANT_SECONDS` is one hour by default. Needs the transcription service with
  `provide_media`; set `TRANSCRIPTION_MEDIA_ON_DEMAND=false` until it is deployed.

### Fixed

- A captioning whose transcript arrived whole no longer holds a transcription slot while it
  waits for a translation slot (`TRANSLATION_MAX_IN_FLIGHT`). When translation was the slower
  side, transcribed captionings filled `TRANSCRIPTION_MAX_IN_FLIGHT` and nothing new was sent
  to transcription, leaving the speech engine idle. A migration adds `transcribed_at` and fills
  it for the captionings already transcribed.

### Added

- `EXISTING_MANUAL_CAPTIONS` (`use` by default, or `ignore`). With `use`, when a file has a
  caption a person wrote in the language of the speech, the other languages are translated
  from that caption instead of from the transcription, and no automatic track is written in
  that language: the original track ends `kept` under the key of the person's caption. When
  the request tells the language (`source_language`), nothing is transcribed at all;
  otherwise the caption is looked for once the transcription told the language. Through the
  API of the file manager the caption is read from its attachments; by the bus the service
  sends the new order `read_attachment` and takes `attachment_read` and
  `attachment_read_refused`, which **needs the file manager with that order**. An answer
  that does not arrive in `MANUAL_CAPTION_WAIT_SECONDS` (300) is not waited for: the
  captioning goes on from the transcription. A migration adds the column
  `manual_caption_asked_at` to the captionings. With `ignore` nothing changes.

- `GET /v1/openapi.json`, `/v1/openapi.yaml`, `/v1/asyncapi.json` and `/v1/asyncapi.yaml` serve the
  contracts of the service, the files kept in `docs/api`, to whoever has the scope `captionings:read`.
  The OpenAPI document comes with the address of the deployment as its server. The image now
  carries `docs/api`; `CONTRACTS_DIR` says where the documents are read from.
- `ORDER_RETRY_QUEUE` and `ORDER_DEAD_LETTER_QUEUE` name the two helper queues of the
  subscriber; unset, they stay `<ORDER_QUEUE>.retry` and `<ORDER_QUEUE>.dead`. The dead-letter
  queue can be one queue shared with other services.

### Changed

- **Breaking:** follows the file manager, which now names a library by its provider and by
  what identifies it there, as two pieces, and keeps no languages of a file. `file_available`
  and `GET /v1/files/{uuid}` are read with `library: {provider, external_id}`, and
  `file.library` of a captioning is that same object (it was the text
  `<provider>:<external_id>`). A migration replaces the column `library` with
  `library_provider` and `library_external_id`; the captionings already kept lose their
  library, which nothing but their own sheet read. A captioning started by `file_available` no longer takes the
  language of the speech from the file: it is detected, as when no `source_language` is asked
  for. Needs the file manager with the same change.
- **Breaking:** `GET /v1/captionings` answers HAL as @didactika/prisma-autoread writes it, `{ data,
  pagination, _links }`, instead of `{ items, next_cursor }`. A page is asked by number with
  `page` and `limit`, or by `cursor` with the `pagination.nextCursor` of the previous page;
  `pagination` adds `total` and `totalPages`, and the links are absolute under `PUBLIC_BASE_URL`.
- The log of the calls to the other services is the table `operations.service_call` (it was
  `operations.webservice_log`), with the columns `service` and `operation` (they were one
  column, `webservice_name`, `<service>.<operation>`) and the status type `ServiceCallStatus`.
  A migration renames them and keeps every row.
- `RETENTION_OUTBOUND_CALL_DAYS` is now `RETENTION_SERVICE_CALL_DAYS`.
- `GET /v1/operations/metrics` gives `service_calls`, one entry per `service`, instead of
  `outbound_calls` by `target`; the Prometheus lines are `service_calls_last_hour`,
  `service_calls_failed_last_hour` and `service_call_average_ms`, labelled by `service`.

### Removed

- The table `operations.deleted_record` and `RETENTION_DELETED_RECORD_DAYS`. The service never
  wrote a mark there: it mirrors nothing, so no late message can bring back something deleted.
  The migration refuses to run if the table holds a row. Take the variable out of your
  configuration; left there, it is ignored.

### Fixed

- A fact nobody listens to no longer holds the outbox back. The broker returns such a message
  and the publisher tried it again every five seconds, for ever and ahead of the messages never
  sent, so with enough of them nothing else left the service. It now counts as published. An
  order whose receiver has no queue yet still waits in the outbox and is sent again every
  `OUTBOX_ORDER_RETRY_MS` (one minute).

## [1.0.0] - 2026-12-12

First version.

### Added

- Captionings started on their own from `file_available` of the file manager
  (`AUTO_CAPTION`, `CAPTION_MEDIA_TYPES`), by the order `caption_file` or by
  `POST /v1/captionings`, into `DEFAULT_TARGET_LANGUAGES` or the languages asked for.
- Transcription and translation reached by orders and events on the bus, through their API
  with polling, or both (`SERVICES_TRANSPORT`); the file manager through its API for files,
  read grants and attachments.
- WebVTT tracks stored as `<language>-auto` captions of the file, labelled in their own
  language, written only if absent or generated and unchanged: a caption put there by a person
  is never replaced. One job per track.
- Read grants made just before they are used, renewed when the address stops working, up to
  `MEDIA_GRANT_RENEWALS` times; at most `TRANSCRIPTION_MAX_IN_FLIGHT` and
  `TRANSLATION_MAX_IN_FLIGHT` captionings sent at once.
- Results received in ordered parts, joined and checked against their fingerprint; messages
  applied through an inbox, once, in any order; cancellation by request or when the file is
  deleted, telling the other services.
- Events `captioning_started`, `caption_published`, `captioning_completed`,
  `captioning_failed`, `captioning_canceled` and `notification_generated`.
- HTTP API v1 to ask for, list, read and cancel captionings, with their tracks, history and
  the requests sent to the other services; queue, metrics and health.
- Docker image with a read-only root file system, Docker Compose and Kubernetes manifests,
  OpenAPI and AsyncAPI contracts checked by the tests.
- Optional security of the messages, each part on its own: Ed25519 signatures of what the service publishes (`EVENT_SIGNING_KEY_FILE`), checks of what it takes (`EVENT_SIGNATURE_CHECK` `off`, `verify` or `require`, `EVENT_TRUSTED_KEYS_FILE`), sensitive fields sealed for their receiver with X25519 and AES-256-GCM (`EVENT_RECIPIENT_KEYS_FILE`, `EVENT_ENCRYPTION_KEY_FILE`, `EVENT_ENCRYPTION_CHECK`), and `keys --event-keys` to create the keys; TLS with `amqps://`.
- The file manager reached by orders on the bus (`FILE_MANAGER_TRANSPORT=bus`, the default): `issue_read_grant` and `store_attachment`, with their answers, so that neither its address nor a key is needed; the address of a grant travels sealed both ways when the keys are known.
- Automatic captions named by `CAPTION_KEY_TEMPLATE` and `CAPTION_LABEL_TEMPLATE` (`{language}`, `{language_name}`; `es-auto` and `Español (auto)` by default); captions put there by people are never replaced; `EXISTING_AUTO_CAPTIONS` (`replace` or `keep`) and `force` in the API and the order decide whether a file is captioned again; `AUTO_CAPTION=false` captions only what is asked for.
- A second captioning of a file in progress is refused (`409 captioning_in_progress`, or `captioning_failed` for an order), an order with more than `MAX_TARGETS` languages ends in `captioning_failed` with `too_many_languages`, and a canceled captioning tells transcription and translation through their API when `SERVICES_TRANSPORT=api` (job `REMOTE_CANCELLATION`, new migration). The transports are checked at start: an API transport needs its address, and orders on the bus need `EVENTS_ENABLED`; keys of a service are read only when its transport uses them.
