---
title: The flow of a captioning
summary: Every step from a new medium to its stored tracks, what the file manager, the transcription service and the translation service each do, how the audio reaches transcription, what is stored on the way and what happens when a step fails or a service is down.
order: 20
---

A captioning joins three services that know nothing of each other. This page follows one captioning through them, step by step: what this service asks, what each of the others does and answers, and what this service keeps meanwhile. [How it works](page:concepts/how-it-works) covers the same path from the side of the statuses and jobs of this service.

The three services are documented on this portal: the file manager service, the transcription service and the translation service. How each of them is reached, by the bus or through its API, is set by two variables explained in [Transports](page:concepts/transports): `FILE_MANAGER_TRANSPORT` for the file manager and `SERVICES_TRANSPORT` for the other two.

## The steps at a glance

| Step | This service | The other service | Captioning status |
|---|---|---|---|
| 1. A medium is available | Stores a captioning and queues its start | The file manager publishes `file_available`, or someone asks through the API or the order `caption_file` | `waiting` |
| 2. Read grant | Asks for a read grant of the audio: before the transcription, or when the transcription service asks for the medium (the default by the bus) | The file manager makes an address that reads the lightest rendition with audio for `MEDIA_GRANT_SECONDS` | `waiting`, or `transcription_requested` on demand |
| 3. Transcription | Sends the request to the transcription service, with that address or without it (on demand) | The transcription service queues it, reads the audio and writes the speech as segments | `transcription_requested`, then `transcribing`, then `transcribed` |
| 4. Original track | Writes the transcript as WebVTT and stores it | The file manager stores the caption `es-auto` (for Spanish speech) | `translation_requested`, or `publishing` when there is nothing to translate |
| 5. Translation | Sends the segments for every other target language | The translation service queues them and translates them, keeping their times | `translation_requested`, then `translating` |
| 6. Translated tracks | Writes each language as WebVTT and stores it | The file manager stores `en-auto`, `pt-auto`… | `translating`, then `publishing` once every text is ready |
| 7. End | Closes the captioning when every language has ended | Nothing | `completed` (at least one language stored or kept), `failed` (none) |
| 8. Retry (optional) | Asks again for a failed language, translating it again or storing it again | The translation service or the file manager, as in steps 5 and 6 | Back to `translation_requested` or `publishing`, then `completed` or `failed` again |

When the transcription service reports stretches it left out of the transcript, or the translation service segments it left without translation, the tracks concerned are held instead of stored in steps 4 and 6, and once every text is ready the captioning waits in `needs_review`, with no deadline, until a person approves it, sends it back to step 3 or rejects it; see [Review a captioning](page:guides/review-a-captioning).

Besides its status, a captioning says what it waits for in `waiting_on` and until when in `deadline_at`; see [Deadlines](#deadlines) below.

## 1. A medium is available

The file manager publishes `file_available` when a file has been uploaded and its renditions are ready. The event carries the file (its `uuid`, its library, its name and its media type) and its renditions, each with `has_audio`, `has_video` and its size.

With `AUTO_CAPTION=true`, the `subscriber` starts a captioning when the media type begins with one of `CAPTION_MEDIA_TYPES` (`video/` and `audio/` by default), at least one rendition has audio, and the file has no captioning in progress. It does not choose a rendition: the file manager picks the lightest one with audio when the grant is asked for, so this service never needs to know the provider. No language is asked for: the transcription service detects the language of the speech. The captioning gets the languages of `DEFAULT_TARGET_LANGUAGES`, at most the first `MAX_TARGETS` of them.

A captioning asked for through `POST /v1/captionings` or the order `caption_file` names only the `uuid` of the file; the rendition is chosen in the next step. Nothing is asked of the file manager yet, but a file that already has a captioning in progress is refused: the API answers `409 captioning_in_progress`, and an order ends in `captioning_failed` with `request_captioning_in_progress`, without being started. The database guards the rule too, with a unique index on the file of the captionings in progress, so two requests at the same instant cannot both start.

This service stores: the captioning, in `waiting`, with the file, the language asked for and the target languages.

Before anything is sent for it, its start checks that the file is available. The status of every file is mirrored from the events of the file manager (`file_created`, `file_imported`, `file_available`, `file_failed`, `file_expired`, `file_deleted`), ordered by `fired_at`; through its API the file is read instead, and what is read serves that captioning only: the mirror is fed by the events alone. While the content has not arrived (`pending_upload`) or the provider prepares it (`processing`), the captioning waits (`waiting_on: file_manager.file`) and looks again every thirty seconds, until its deadline. A file that failed, expired or was deleted fails it with `file_manager_file_failed`, `file_manager_file_expired` or `file_manager_file_deleted`, and a file that fails or expires later fails every captioning of it in progress. A file the mirror does not know may start.

## 2. Read grant: how the audio reaches transcription

The captioning service never reads, copies or passes on the media. It hands the transcription service one address, a *read grant*, which the file manager makes for one rendition of one file and which works only until it expires. The grant is made only when it is needed, never when the captioning is stored: on demand, when the transcription service asks for the medium; otherwise just before the transcription is asked for.

The `worker` asks for the transcription at once, however many captionings the transcription service already has: that service keeps the queue, with the API requests ahead of the orders. By the bus the medium is given on demand (`media_requested`, then `provide_media` with a read grant of one hour). The two sections below describe how the grant is obtained.

### With `FILE_MANAGER_TRANSPORT=bus` (the default)

1. The worker sends the order `issue_read_grant` to the file manager, with the file, the rendition and `expires_in_seconds` set to `MEDIA_GRANT_SECONDS` (3600, one hour, by default). The rendition is always `audio`, which lets the file manager choose its lightest rendition with audio, for the first grant and for every renewal: the key a grant named belongs to the provider of the file manager and is never asked for. The order carries `requester: "captioning"` (the `EVENT_NAMESPACE` of this service) and, in `request.reference`, the `uuid` of the captioning.
2. The file manager answers with the event `read_grant_issued`, whose `grant.url` is the address and `grant.rendition` the rendition it reads. When the file manager has the public key of this service, `grant.url` travels sealed, so that only this service can read it; every service bound to `read_grant_issued` sees the event.
3. The `subscriber` takes only answers whose `requester` is its own `EVENT_NAMESPACE`; answers to other services are ignored. It matches the answer to the captioning by `request.reference` and, if the captioning is still `waiting`, queues the start again with the grant. That second run sends the transcription.

If the file manager answers `read_grant_refused`:

- with `no_audio`, the captioning fails with `file_manager_no_audio`;
- with a refusal it marks as retryable (`retries_exhausted`), the grant is asked for again one minute later, up to `MEDIA_GRANT_RENEWALS` times; an order for a file whose content has not arrived is not refused, its contract says: it waits;
- with any other refusal, the captioning fails with `file_manager_<reason_code>`.

No address or key of the file manager is needed, unless grants are revoked through its API (see [Transports](page:concepts/transports)).

### With `FILE_MANAGER_TRANSPORT=api`

1. When the library of the file is not known yet, the worker reads it with `GET /v1/files/{uuid}`.
2. It asks for the grant with `POST /v1/files/{uuid}/grants`, giving `rendition: audio` and `expires_in_seconds` (`MEDIA_GRANT_SECONDS`), and takes the `url` of the answer. The file manager chooses the lightest rendition with audio and names it in its answer, which the captioning only keeps to trace it: every later grant asks for `audio` again. A file without audio (`422 no_audio`) fails the captioning with `file_manager_no_audio`.

Both calls use the key of `FILE_MANAGER_KEY_FILE`, which needs the scopes `files:read` and `grants:create` of the file manager.

### What the address is and who reads it

The address of a grant belongs to the file manager. When the transcription service fetches it, the file manager answers by redirecting it to the storage provider where the content is kept, and the transcription service reads the content from there. The transcription service is given only that address, in `media.url` of `transcribe_media` or `provide_media` (or of its request through the API), and reads only the audio of the rendition the grant names.

The transcription service checks every address it is given against its own list of allowed media hosts. That list must include the host of the file manager and the host of the storage provider the file manager redirects to; otherwise the transcription service refuses the address.

On the bus, `media.url` is sealed for the transcription service when this service has its public key in `EVENT_RECIPIENT_KEYS_FILE`; see [Security](page:concepts/security).

### When the address stops working

If the grant expires or stops working before the transcription service has read the audio, the transcription fails with `media_access_denied`. The captioning then goes back to `waiting`, forgets that transcription and gets a new grant, and a new transcription is asked for with a new `request.uuid`. This happens up to `MEDIA_GRANT_RENEWALS` times (2 by default, so at most three transcriptions are asked for); after that the captioning fails with `transcription_media_access_denied`. The retries after a retryable `read_grant_refused` count against the same limit.

## 3. Transcription

The worker sends the transcription service a request with a `request.uuid` of its own, derived from the captioning and the number of renewals of its grant (a UUID version 5) and written before it is sent, so that a job that runs again, or a call whose answer was lost, sends the same one and the transcription service creates no second transcription, the `uuid` of the captioning as `reference`, the priority of the captioning, the address in `media.url`, and `options.languages`: the language of the speech when it is known, or an empty list to have it detected.

- With `SERVICES_TRANSPORT=bus`, as the order `transcribe_media`.
- With `api`, as `POST /v1/transcriptions`, with the key of `TRANSCRIPTION_KEY_FILE`.
- With `both`, as the order, with the API as a fallback.

The captioning moves to `transcription_requested` (`waiting_on: transcription.queue`) and stores the `request.uuid` it sent as `transcription.uuid`, so that the work can be followed in the transcription service. It moves to `transcribing` on `transcription_started`, or when polling finds the transcription running; when the transcription service asks for the medium (`media_requested`) it waits on `transcription.media` until the medium is handed over. A cancellation while the call is on its way is not missed: the request is canceled as soon as the call returns.

The transcription service answers with:

| Answer | What this service does |
|---|---|
| `language_detected` | Notes the language of the speech in `language` |
| `transcription_completed`, in one or several ordered parts | Keeps each part; when all have arrived, joins them in order and checks their fingerprint |
| `transcription_failed` | Renews the grant on `media_access_denied`, as above; otherwise fails the captioning with `transcription_<code>` |
| `transcription_canceled` | Nothing when this service asked for it (the captioning has ended); otherwise fails the captioning with `transcription_canceled` |

With `api` the worker reads the same information by polling: `GET /v1/transcriptions/{uuid}` every `POLL_INTERVAL_MS` while the transcription is young, and every tenth of its age once it is older, up to `POLL_MAX_INTERVAL_MS`; then `GET /v1/transcriptions/{uuid}/result` once it is `completed`, whose fingerprint (`sha256`) is checked. A transcription found `canceled` fails the captioning with `transcription_canceled`.

This service stores: the parts of the transcript, until they are joined. The row of the captioning is locked while each part is kept and the parts counted, so parts delivered at the same instant never each see one missing; the sweeper of the worker moves on, all the same, any captioning whose parts are complete and whose status did not move.

## 4. Original track

When the transcript is whole:

- the caption a person wrote in the language of the speech is looked for first (`EXISTING_MANUAL_CAPTIONS=use`): when there is one, it is what the other languages are translated from, and the original track ends `kept`;
- otherwise, if the transcript has no segment, the medium holds no speech: the captioning ends `completed`, with no tracks and `language: null`;
- otherwise the language of the speech is, in this order, the one in the transcript, the one detected, the one asked for, or `und` when none is known. The transcript becomes the original track in that language, written as WebVTT, and its publication is queued.

This service stores: the record of every language of the captioning, each with its uuid (derived from the captioning and the language), its status and its history; and the WebVTT of the original, its fingerprint and the model the transcription service named. The text of the original is kept after it is stored for as long as a failed language may need it to be translated again (see [8. Retry](#8-retry)).

## 5. Translation

The target languages are those of the captioning minus the language of the speech, which already has its original track. When there are none, the captioning moves to `publishing` until its original track is stored.

Otherwise, the worker sends the translation service a request at once, with a `request.uuid` derived from the captioning and written before it is sent, the `uuid` of the captioning as `reference`, the language of the speech as source and the other target languages; the captioning moves to `translation_requested`, and to `translating` with `translation_started`.

- with `bus`, as the order `translate_content`;
- with `api`, as `POST /v1/translations`, with the key of `TRANSLATION_KEY_FILE`;
- with `both`, as the order, with the API as a fallback.

The captioning stores `translation.uuid`, and every translated language is `pending` with that `request.uuid` as its own `translation.uuid`.

The translation service answers per language:

| Answer | What this service does |
|---|---|
| `translation_completed` for one language, in one or several ordered parts | Keeps each part; when all have arrived, joins them, checks their fingerprint and writes the track |
| `translation_failed` with `target_language` | Fails that language with `translation_<code>` and publishes `caption_failed` |
| `translation_failed` without `target_language` | Fails every translated track still pending |
| `translation_request_completed` | Fails the tracks of the languages it lists as failed, and with `translation_not_reported` those of the languages it does not name; the languages done wait for their results, which may still be on their way |
| `translation_canceled` | Nothing when this service asked for it; otherwise fails the open translated tracks with `translation_canceled` |

Once no track waits for its text any more, the captioning moves to `publishing` and waits for the stores.

With `api` the worker polls `GET /v1/translations/{uuid}`, every `POLL_INTERVAL_MS` and less often as the translation ages, moves the captioning to `translating` when it is running, and reads the result of each language with `GET /v1/translations/{uuid}/targets/{language}/result` as soon as it is done.

## 6. Storing the tracks

Each track is stored by its own job, as soon as it is ready. The key and label of the caption come from `CAPTION_KEY_TEMPLATE` and `CAPTION_LABEL_TEMPLATE` (`en-auto` and `English (auto)` for English by default). The file manager stores it only if the file has no caption with that key, or if the one there was generated and has not changed; a caption put there by a person is never replaced.

### With `FILE_MANAGER_TRANSPORT=bus`

The worker sends the order `store_attachment` with the caption (kind `caption`, key, label, language, `origin: "generated"`, `media_type: "text/vtt"` and the WebVTT content) and `replace: "generated_only"`. Its `request.reference` is `<captioning uuid>:<language>`. The file manager answers:

| Answer | Track |
|---|---|
| `attachment_stored` | `stored` |
| `attachment_refused` with `manual_exists` | `kept`: a caption of a person stays |
| `attachment_refused` with `file_not_found` | The whole captioning fails with `publication_file_not_found` |
| `attachment_refused` that is not retryable (`invalid_attachment`, `superseded`, `exists`, `invalid_order`) | The track fails with `publication_<reason_code>`: the same order would be refused again |
| `attachment_refused` that is retryable (`retries_exhausted`) | The order is sent again after a growing wait (30 seconds, then doubling), as through the API; after five refusals the track fails with `publication_retries_exhausted` |

The track is `storing` (`waiting_on: file_manager.store`) until the answer arrives. The order is written only while the captioning is in progress, in the transaction that checks it.

### With `FILE_MANAGER_TRANSPORT=api`

The worker reads the caption with that key (`GET /v1/files/{uuid}/attachments/caption/{key}`). If it exists and its origin is `manual`, the track ends `kept` and nothing is written. Otherwise it writes the caption with `PUT` on the same address, with `If-None-Match: *` when none existed or `If-Match` with the version it read when a generated one existed. If the caption changed between the read and the write, the file manager refuses the write and the job tries again, reading again; if a person put a caption there meanwhile, the track ends `kept`. The key needs the scope `attachments:write` of the file manager.

Once stored or kept, the content of a translation is forgotten and `caption_published` is published, with the uuid of the language. A language that fails publishes `caption_failed` with its failure.

## 7. End

When the last language ends, the captioning closes: `completed` when at least one language is `stored` or `kept`, whatever happened to the others, with the number that failed in the last step of its history (`1 of 3 languages failed`); `failed` when none is, with the reason of its strongest language (that of the original when it failed by itself, otherwise of the first failed translation). Each language keeps its own outcome: `captioning_completed` lists every one, with its uuid, its status and, when it failed, its reason. The text of the original is forgotten unless a language failed.

## 8. Retry

A failed language is asked for again with `POST /v1/captionings/{uuid}/languages/{language}/retry` (see [Retry a language](page:guides/retry-a-language)):

- A translation is translated again from the text of the original, kept for that: a job `RETRANSLATION` sends a request of its own, with a new `request.uuid` derived from the captioning, the language and its attempt, and that one language as target. Its answers change only that language.
- The original is stored again, when its store failed.
- A captioning that had ended moves back to `translation_requested` or `publishing`, with the reason in its history, and closes again by the same rules once its languages end, with a new `captioning_completed` or `captioning_failed`.

A captioning whose transcription failed has no text to retry from: it is asked for again as a whole. The parts of results still kept are deleted, and the read grants of the captioning are revoked: with the order `revoke_read_grant` when the file manager is reached by the bus and `FILE_MANAGER_REVOKES_BY_BUS` is `true`, otherwise through its API when `FILE_MANAGER_URL` is set.

## When a service is down

| Service down | What happens |
|---|---|
| The file manager, reached by the bus | Orders wait in the broker until it reads them; captionings wait in `waiting` for their grant, or tracks in `storing` for their answer, until the deadline of the stage |
| The file manager, reached through its API | Each call that fails spends an attempt of its job and is tried again after a growing wait; after `WORKER_MAX_ATTEMPTS` the captioning fails with `file_manager_unavailable`, or only the track when it was storing one |
| The transcription or translation service, reached by the bus | Orders wait in the broker; the captionings stay in their stage until the answer arrives, or until its deadline |
| Any of them refusing the key of this service (`401`, `403`) | The job waits a minute and tries again, without spending an attempt; operators get `notification_generated` with `service_access_denied`, at most every fifteen minutes; the deadline of the stage ends the captioning if nobody fixes the key |
| The transcription or translation service, reached through its API | The call to ask for the work, or the poll, spends attempts and is tried again; after the last one the captioning fails with `transcription_unavailable` or `translation_unavailable` |
| Any of them busy (`408`, `425`, `429`, `503`) | The job waits 5 to 7.5 seconds and tries again, without spending an attempt |
| The message bus | Events and orders of this service wait in its outbox; what the others send waits in their outboxes. Nothing is lost |
| This service | Everything is in its database and the broker; when it comes back, it goes on where it was. A message it could not store after `ORDER_MAX_ATTEMPTS` (for example while its database was down) is in its dead-letter queue: send it back with `node dist/main.replay.js` (see [Operations](page:guides/operations)) |

## Deadlines

Every stage of a captioning may go a time of its own without progress: `TIMEOUT_<STATUS>_SECONDS`, generous for the queues of the transcription and translation services (three days to be started, twelve hours while running), six hours for the other stages. The time counts from the last progress: every move and every message of the other services about the captioning (`media_requested`, `transcription_started`, `language_detected`, a part of a result, `translation_started`, an answer of the file manager) starts it again, by the clock of the database, in `deadline_at`.

The worker looks for captionings past their deadline every `SWEEP_INTERVAL_MS`. The first time, it sends the order of the stage again, the same order with the same `request.uuid`, which the other service takes once; through the API, it queues the poll of the stage again. The second time, the stage fails with `<stage>_timeout`: before the translation, the captioning fails; in the translation, its open translated languages fail and it goes on with what it has; in `publishing`, its open languages fail and it closes with what was stored. A failed language may then be retried.

An order the publisher cannot deliver because no queue is bound to its routing key is tried every `OUTBOX_ORDER_RETRY_MS` up to `OUTBOX_ORDER_MAX_ATTEMPTS` times; then its stage fails with `<stage>_order_undelivered`.

Every captioning is sent at once: the queues are those of the transcription and translation services, which work as fast as their engines allow and put the requests made through their own API first. `history` keeps every status the captioning went through, with its time.

## Cancellation

A captioning canceled, or whose file the file manager deleted (`file_deleted`), tells the service working on it: the transcription service while it is transcribing, the translation service while it is translating. With orders on the bus it sends `cancel_transcription` or `cancel_translation`; with `SERVICES_TRANSPORT=api` a `REMOTE_CANCELLATION` job calls `DELETE /v1/transcriptions/{uuid}` or `DELETE /v1/translations/{uuid}`. A call through their API that was on its way when the captioning was canceled is canceled as soon as it returns. The read grants of the captioning are revoked: with the order `revoke_read_grant` when the file manager is reached by the bus and `FILE_MANAGER_REVOKES_BY_BUS` is `true`, otherwise through its API when `FILE_MANAGER_URL` is set. A `REMOTE_CANCELLATION` that fails waits longer each round, up to twelve hours, and after the last the operators get `notification_generated` with `remote_cancel_undelivered`. Each language that had not ended is canceled, with `caption_canceled`. Whatever the other services still produce for it is discarded when it arrives, except a caption the file manager stored meanwhile: the attachment exists, so the language is recorded `stored` and `caption_published` says `after_end`. See [Follow and cancel](page:guides/follow-and-cancel).
