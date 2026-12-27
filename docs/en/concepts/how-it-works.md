---
title: How it works
summary: The life of a captioning from the request to its end, every status of the captioning and of its tracks, the processes and jobs that move it, the events it publishes and what happens on failures and restarts.
order: 10
---

This page follows one captioning from the moment it is asked for until it ends, from the point of view of the service itself: its statuses, its jobs and its events. [The flow of a captioning](page:concepts/the-flow-of-a-captioning) tells the same story from the point of view of the three services it works with.

## The path of a captioning

```text
requester / file manager ──POST /v1/captionings, caption_file or file_available──► api / subscriber
        captioning waiting + CAPTIONING_START                                            ──► captioning_started
worker ──CAPTIONING_START──► transcribe_media ──► transcription_requested ──► transcribing
transcription service asks for the medium ──► MEDIA_PROVISION: read grant, provide_media
transcription result (events or polling) ──► subscriber / worker ──► TRANSCRIPT_READY
worker ──TRANSCRIPT_READY──► original track ready; translate_content ──► translating
translation results (per language) ──► subscriber / worker ──► TRANSLATION_READY per language
worker ──TRACK_PUBLICATION per track──► the file manager stores the caption   ──► caption_published
       the last track to end closes the captioning                            ──► captioning_completed
```

### 1. Arrival

A captioning starts in one of three ways:

| Way | Process | Requester recorded |
|---|---|---|
| `POST /v1/captionings` | `api` | The key (`key:<id>`) or token (`token:<sub>`) that asked; `source` is `api` |
| The order `caption_file` | `subscriber` | `order`; `source` is `order` |
| The event `file_available` of the file manager, with `AUTO_CAPTION=true` | `subscriber` | `file-manager`; `source` is `event` |

In one database transaction the service stores the captioning in the status `waiting`, queues a `CAPTIONING_START` job and writes the event `captioning_started` to its outbox. A `request.uuid` that already exists creates nothing new.

The target languages are those asked for or, when none are given, those of `DEFAULT_TARGET_LANGUAGES`, at most `MAX_TARGETS`. A file never has two captionings in progress, whichever way they are asked for:

| Refusal | API | Order `caption_file` | `file_available` |
|---|---|---|---|
| The file has a captioning in progress (`waiting` to `publishing`, or `needs_review`) | `409 captioning_in_progress` | Stored failed at once, without being started, with `captioning_failed` and `request_captioning_in_progress` | Ignored |
| More target languages than `MAX_TARGETS` | `422 too_many_languages` | Stored failed at once with `captioning_failed` and `request_too_many_languages` | Only the first `MAX_TARGETS` of `DEFAULT_TARGET_LANGUAGES` are used |
| `EXISTING_AUTO_CAPTIONS=keep`, automatic captions already stored, no `force` | `409 auto_captions_exist` | Stored failed at once with `captioning_failed` and `request_auto_captions_exist` | Ignored |

An order is stored before it fails because whoever sent it is waiting for an event. A file announced by `file_available` is also captioned only when its media type starts with one of `CAPTION_MEDIA_TYPES` and one of its renditions has audio. [Caption every new medium](page:guides/caption-every-new-medium) gives every condition.

### 2. Start

A `worker` takes `CAPTIONING_START` and sends the captioning to the transcription service at once: the queue of the work is that service's, never this one's. By the bus, with `TRANSCRIPTION_MEDIA_ON_DEMAND` (the default), the order `transcribe_media` goes without the address of the medium and the captioning moves to `transcription_requested`; when its turn comes the transcription service publishes `media_requested`, and `MEDIA_PROVISION` gets a read grant of `MEDIA_GRANT_SECONDS` (one hour) and gives its address with `provide_media`. Otherwise the grant is made first and sent with the order. `transcription_started` moves it to `transcribing`.

- With `FILE_MANAGER_TRANSPORT=api`, the worker asks the file manager for the grant through its API in the same job.
- With `FILE_MANAGER_TRANSPORT=bus`, the job sends the order `issue_read_grant` and ends. The answer `read_grant_issued` queues `CAPTIONING_START` again, now with the grant, and that run sends the transcription.

When the transcription has been asked for, the captioning moves to `transcription_requested` and `started_at` is stamped; it moves to `transcribing` when the transcription service starts it. A file without audio fails the captioning with `file_manager_no_audio`.

### 3. Transcript

The transcript arrives as the event `transcription_completed`, perhaps in several ordered parts, or is read by a `TRANSCRIPTION_POLL` job when the transcription service is reached through its API. Each part is kept in the table `result_part`. When every part is there, a `TRANSCRIPT_READY` job:

1. joins the parts in order and checks their fingerprint; a mismatch fails the captioning with `transcription_result_mismatch`;
2. completes the captioning with no tracks when the transcript has no segments, because the medium holds no speech;
3. otherwise takes the language of the speech, writes the original track as WebVTT in the status `ready` and queues its `TRACK_PUBLICATION`;
4. if there are target languages other than that of the speech, asks the translation service for them at once (`translation_requested`, then `translating` when it publishes `translation_started`) and creates one `pending` track per language.

A captioning with no other language to translate into moves to `publishing` until its original track is stored, and then completes.

### 4. Translations

Each target language arrives on its own, as the event `translation_completed`, perhaps in parts, or is read by a `TRANSLATION_POLL` job. When every part of one language is there, a `TRANSLATION_READY` job joins them, checks their fingerprint, writes the track as WebVTT in the status `ready` and queues its `TRACK_PUBLICATION`. A language whose parts do not match its fingerprint fails only its own track, with `translation_result_mismatch`. A language the translation service could not translate fails only its own track, with `translation_<code>`.

### 5. Publication of each track

Each track is stored by its own `TRACK_PUBLICATION` job, so a track never waits for another. The caption is written only if the file has no caption with that key, or if the one there was generated and has not changed; a caption put there by a person stays, and the track ends `kept`. A stored translation forgets its content; its fingerprint stays. The original keeps its text while a failed language may need it for a retry. `caption_published` is published for every track `stored` or `kept`, `caption_failed` for every one that fails, each with the uuid of the language. [Tracks and languages](page:concepts/tracks-and-languages) explains the names and the rule.

### 6. End

When every language has ended, the row of the captioning is locked and the captioning is closed once:

| Ending | When | Event |
|---|---|---|
| `completed` | Every language has ended and at least one is `stored` or `kept`; the number that failed is in the last step of its history | `captioning_completed` (`status: completed`), with the outcome of each language |
| `completed` | The medium had no speech | `captioning_completed` with `language: null` and no languages |
| `failed` | Every language has ended and none is `stored` or `kept` | `captioning_failed` with the reason of its strongest language |
| `failed` | A step that concerns the whole captioning failed: no audio, the file or the transcription failed, a result did not match, a job ran out of attempts, a deadline passed twice | `captioning_failed` with its `reason_code` |
| `canceled` | Somebody canceled it, or its file was deleted | `captioning_canceled` |
| `completed` or `failed` | A review rejected it: its held languages fail with `review_rejected`, and it ends by the rules above | `caption_failed` for each, then `captioning_completed` or `captioning_failed` |

A captioning ends with exactly one of these three events. A failed language may be asked for again ([Retry](#retry)), which reopens the captioning; it then ends again, with a new one.

### Retry

`POST /v1/captionings/{uuid}/languages/{language}/retry` asks again for a failed language: a translation is sent again to the translation service by a `RETRANSLATION` job, from the text of the original, with a `request.uuid` of its own that counts the attempts; the original is stored again by a `TRACK_PUBLICATION` job. The language moves back to `pending` or `ready`; a captioning that had ended (or waits for a review) moves back to `translation_requested` or `publishing`, and closes again by the same rules.

## Statuses

| Captioning | Meaning |
|---|---|
| `waiting` | Stored; its start waits for a worker (`waiting_on: captioning.job`), for its file while the content has not arrived or the provider prepares it (`file_manager.file`), for a read grant when the medium is not given on demand (`file_manager.read_grant`), or for the caption a person wrote (`file_manager.attachment`). It also comes back here when a read grant stopped working and is renewed |
| `transcription_requested` | Sent to the transcription service, in its queue (`transcription.queue`), or handing over the medium it asked for (`transcription.media`) |
| `transcribing` | The transcription service started it |
| `transcribed` | The transcript arrived whole; the translation is being asked for (`captioning.job`) |
| `translation_requested` | Sent to the translation service, in its queue (`translation.queue`) |
| `translating` | The translation service started it |
| `publishing` | Every text is ready or failed; the stores of the tracks are awaited (`file_manager.store` by the bus, `captioning.job` through the API) |
| `needs_review` | Every text is ready, and the transcription or a translation reported something to check (`review`): the tracks concerned are `held`, nothing more is stored, it has no deadline and waits for a person (`captioning.review`). See [Review a captioning](page:guides/review-a-captioning) |
| `completed` | Ended with at least one language stored or kept, or with no speech; each language tells its own outcome |
| `failed` | Ended without a language stored, or could not go on; `failure` says in which `stage` and why |
| `canceled` | Canceled; the tracks still open are canceled with it |

| Track | Meaning |
|---|---|
| `pending` | A translated track whose result has not arrived |
| `ready` | Its WebVTT is written and waits to be stored in the file manager |
| `storing` | Sent to the file manager by the bus; its answer is awaited |
| `held` | Its text is ready, but the stage that wrote it reported something to check: it is stored only when a review approves the captioning |
| `stored` | The file manager stored it |
| `kept` | A caption put there by a person had its key; it was left as it was |
| `failed` | It could not be produced or stored; `failure.reason_code` says why, and `failure.cause` whether the track failed by itself (`track`) or with its captioning (`captioning`). A retry moves it back to `pending` or `ready` |
| `canceled` | Its captioning ended before it did |

`GET /v1/captionings/{uuid}` shows both, with the history of the captioning and of each language: every status it went through, when, by the clock of the database, and, when there is one, why. `GET /v1/captionings/{uuid}/languages/{language}` shows one language.

## Processes and jobs

| Job | What it does | At once per worker |
|---|---|---|
| `CAPTIONING_START` | Asks for the transcription, after getting a read grant when the medium is not given on demand | `WORKER_PLAN_CONCURRENCY` (2) |
| `MEDIA_PROVISION` | Gets the read grant the transcription service asked for and sends its address with `provide_media` | `WORKER_PLAN_CONCURRENCY` (2) |
| `TRANSCRIPTION_POLL` | Reads the transcription through the API of the transcription service, with `SERVICES_TRANSPORT` `api` or `both` | `WORKER_CONCURRENCY` (8) |
| `TRANSCRIPT_READY` | Joins the transcript, writes the original track, asks for the translations | 2 |
| `TRANSLATION_POLL` | Reads the translation through the API of the translation service, with `api` or `both` | `WORKER_CONCURRENCY` (8) |
| `TRANSLATION_READY` | Joins the result of one language and writes its track | 2 |
| `TRACK_PUBLICATION` | Stores one track in the file manager | `WORKER_CONCURRENCY` (8) |
| `RETRANSLATION` | Sends one failed language asked for again to the translation service | `WORKER_CONCURRENCY` (8) |
| `REMOTE_CANCELLATION` | With `SERVICES_TRANSPORT=api`: tells the transcription or translation service, through its API, that a canceled captioning no longer needs its work | `WORKER_CONCURRENCY` (8) |
| `RETENTION_CLEANUP` | Deletes what has passed its retention | 1 |

Only the `worker` calls the other services. The `api` stores captionings and reads them; the `subscriber` stores what arrives from the bus and queues jobs, without calling anything; the `publisher` sends the events and orders of the outbox to the bus.

Jobs are claimed in order of priority (`high`, then `normal`, then `low`, from the captioning), then of the moment they became due. A job is held under a *lease*, a reservation that the worker renews while it works; several workers never take the same job. The same job (for example the publication of the English track of one captioning) is never queued twice while one is unfinished. The start that carries a read grant counts as a job of its own, so it is queued even while the first start of the same captioning is still being written back.

## Waiting and retrying

A job ends in one of three ways besides success:

| Outcome | When | Attempt spent? | Comes back |
|---|---|---|---|
| Wait | Another service is busy (`408`, `425`, `429`, `503`) or refuses the key of this one (`401`, `403`); the file is not available yet; a polled transcription or translation has not ended | No | After 5 to 7.5 seconds when busy, a minute when the key is refused, 30 seconds for the file, or `POLL_INTERVAL_MS` to 1.5 times it for a poll. As often as needed |
| Retry | Another service does not answer, takes longer than `SERVICE_TIMEOUT_MS`, or answers `5xx`, `409` or `412`; a caption changed while it was being stored; any other error inside the job, such as a database error | Yes | After a random wait: up to 2 seconds after the first attempt, up to 4 after the second, up to 8 after the third, doubling each time |
| Fail the work | Another service answers that the file or request does not exist (`404`, `410`) or refuses the call (another `4xx`) | No | Never: the captioning fails with `<service>_not_found` or `<service>_rejected` |

The attempt that reaches `WORKER_MAX_ATTEMPTS` (10 by default) ends the job `FAILED`. With the default, the waits between the ten attempts go up to 2, 4, 8 … 512 seconds and add up to about 8.5 minutes on average and about 17 minutes at most, so a job rides out another service that restarts or is updated. When the last attempt is spent:

- a `TRANSLATION_READY`, `TRACK_PUBLICATION` or `RETRANSLATION` job fails only its track, and the captioning closes if it was the last open track;
- a `REMOTE_CANCELLATION` job changes nothing, because its captioning has already ended; it raises `remote_cancel_undelivered` instead, after rounds that wait up to twelve hours;
- any other job fails the whole captioning;
- the reason is `<service>_unavailable` (`file_manager_unavailable`, `transcription_unavailable`, `translation_unavailable`) when the attempts failed because another service did not answer, and `<stage>_retries_exhausted` in the other cases;
- `notification_generated` is published in the same transaction, for operators.

## Cancellation

`DELETE /v1/captionings/{uuid}`, the order `cancel_captioning` or the event `file_deleted` of the file manager cancels a captioning that is in progress (`waiting` to `publishing`, or `needs_review`). In one transaction it moves to `canceled`, its open tracks move to `canceled` (each with `caption_canceled`), the parts of results it held are deleted and `captioning_canceled` is published. The work asked of the other services is canceled too, while the captioning is transcribing (the transcription) or translating (the translation, unless it has already ended):

- with `SERVICES_TRANSPORT` `bus` or `both`, by the orders `cancel_transcription` and `cancel_translation`, written in the same transaction;
- with `api`, by a `REMOTE_CANCELLATION` job queued in the same transaction, which calls `DELETE /v1/transcriptions/{uuid}` or `DELETE /v1/translations/{uuid}`. A request the other service no longer knows (`404`) counts as canceled; any other error spends an attempt and is tried again.

The same happens when a captioning fails while the other services still work on it. A result that still arrives for a canceled or failed captioning is discarded. A captioning that has ended stays as it is.

An order `cancel_captioning` may arrive before the order `caption_file` it cancels. The service then stores a canceled captioning with that `uuid`, publishing nothing, and the later order creates no work.

## Failures and restarts

| What fails | What happens |
|---|---|
| Another service is busy | It answers `408`, `425`, `429` or `503`; the job waits 5 to 7.5 seconds without spending an attempt |
| Another service is down, slow or failing | The attempt is spent and the job is tried again after the growing wait above |
| The file does not exist | The captioning fails with `file_manager_not_found`, or `file_manager_<code>` when the file manager refuses an order |
| The read grant stopped working | The transcription service fails with `media_access_denied`; the captioning goes back to `waiting` and gets a new grant, up to `MEDIA_GRANT_RENEWALS` times (2) |
| The transcription fails | The captioning fails with `transcription_<code>` |
| One language cannot be translated | Only its track fails; the others go on |
| A result arrives twice, or out of order | Each message is applied once through the inbox, and each part once by its index; the same state is reached in any order |
| A result arrives for a captioning that moved on | It is ignored |
| A worker dies | Its jobs stay reserved until their *lease* (the reservation, five minutes with the default settings) expires; another worker then takes them, and the lost run counts as an attempt, so a job that keeps stopping its worker fails at `WORKER_MAX_ATTEMPTS`. A late result of the dead worker is discarded: only the worker that holds the lease can write it |
| A captioning waits too long | Its jobs wait as often as needed; the deadline of its stage sends the order again once and then fails it with `<stage>_timeout` |
| A worker is stopped | It gives the jobs in flight ten seconds to finish and hands the rest back to the queue |
| Two tracks end at the same moment | The row of the captioning is locked before it is closed, so exactly one closes it |
| The message bus is down | Events and orders wait in the outbox; messages for this service wait in the broker. Nothing is lost |
| The API restarts | Captionings are already stored; nothing is lost |

> [!NOTE]
> When the other services are reached only by the bus and an answer is lost, the deadline of the stage sends the order again once and then fails the captioning with `<stage>_timeout`. `SERVICES_TRANSPORT=both` also polls their API after `POLL_FALLBACK_MS`; see [Transports](page:concepts/transports).

## What the service keeps and for how long

| Data | Kept until |
|---|---|
| The parts of a result | The result is joined, or the captioning ends |
| The content of a translation | It is stored in the file manager, kept, failed or canceled |
| The content of the original | Every language ended without a failure; while one is failed it is kept, for a retry, until the captioning is removed |
| The captioning, its languages and their history | `RETENTION_REQUEST_DAYS` after it ended (30 days) |
| Jobs, calls to other services, audit, messages, metrics | Their own `RETENTION_*` variable; see [Operations](page:guides/operations) |
