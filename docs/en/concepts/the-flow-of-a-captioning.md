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
| 2. Read grant | Asks for a read grant of the audio | The file manager makes an address that reads the lightest rendition with audio for `MEDIA_GRANT_SECONDS` | `waiting` |
| 3. Transcription | Sends that address to the transcription service | The transcription service reads the audio and writes the speech as segments | `transcribing` |
| 4. Original track | Writes the transcript as WebVTT and stores it | The file manager stores the caption `es-auto` (for Spanish speech) | `transcribing` or `translating` |
| 5. Translation | Sends the segments for every other target language | The translation service translates them, keeping their times | `translating` |
| 6. Translated tracks | Writes each language as WebVTT and stores it | The file manager stores `en-auto`, `pt-auto`… | `translating` |
| 7. End | Closes the captioning when every track has ended | Nothing | `completed`, `failed` |

## 1. A medium is available

The file manager publishes `file_available` when a file has been uploaded and its renditions are ready. The event carries the file (its `uuid`, its library, its name and its media type) and its renditions, each with `has_audio`, `has_video` and its size.

With `AUTO_CAPTION=true`, the `subscriber` starts a captioning when the media type begins with one of `CAPTION_MEDIA_TYPES` (`video/` and `audio/` by default), at least one rendition has audio, and the file has no captioning in progress. It does not choose a rendition: the file manager picks the lightest one with audio when the grant is asked for, so this service never needs to know the provider. No language is asked for: the transcription service detects the language of the speech. The captioning gets the languages of `DEFAULT_TARGET_LANGUAGES`, at most the first `MAX_TARGETS` of them.

A captioning asked for through `POST /v1/captionings` or the order `caption_file` names only the `uuid` of the file; the rendition is chosen in the next step. Nothing is asked of the file manager yet, but a file that already has a captioning in progress is refused: the API answers `409 captioning_in_progress`, and an order ends in `captioning_failed` with the same code.

This service stores: the captioning, in `waiting`, with the file, the rendition when it is known, the language asked for and the target languages.

## 2. Read grant: how the audio reaches transcription

The captioning service never reads, copies or passes on the media. It hands the transcription service one address, a *read grant*, which the file manager makes for one rendition of one file and which works only until it expires. The grant is made just before the transcription is asked for, never when the captioning is stored, so it does not expire while the captioning waits in the queue.

The `worker` asks at once, whatever how many captionings the transcription service already has: that service keeps the queue, with the API requests ahead of the orders. By the bus the medium is given on demand (`media_requested`, then `provide_media` with a read grant of one hour).

### With `FILE_MANAGER_TRANSPORT=bus` (the default)

1. The worker sends the order `issue_read_grant` to the file manager, with the file, the rendition and `expires_in_seconds` set to `MEDIA_GRANT_SECONDS` (21600, six hours, by default). The rendition is `audio`, which lets the file manager choose its lightest rendition with audio; once a grant has been given, later grants of the same captioning ask for the rendition it named. The order carries `requester: "captioning"` (the `EVENT_NAMESPACE` of this service) and, in `request.reference`, the `uuid` of the captioning.
2. The file manager answers with the event `read_grant_issued`, whose `grant.url` is the address and `grant.rendition` the rendition it reads. When the file manager has the public key of this service, `grant.url` travels sealed, so that only this service can read it; every service bound to `read_grant_issued` sees the event.
3. The `subscriber` takes only answers whose `requester` is its own `EVENT_NAMESPACE`; answers to other services are ignored. It matches the answer to the captioning by `request.reference` and, if the captioning is still `waiting`, queues the start again with the grant. That second run sends the transcription.

If the file manager answers `read_grant_refused`:

- with `no_audio`, the captioning fails with `no_audio`;
- with a refusal it marks as retryable, such as a file whose content has not arrived yet, the grant is asked for again one minute later, up to `MEDIA_GRANT_RENEWALS` times;
- with any other refusal, the captioning fails with `file_manager_<reason_code>`.

No address or key of the file manager is needed.

### With `FILE_MANAGER_TRANSPORT=api`

1. The worker asks for the grant with `POST /v1/files/{uuid}/grants` and `rendition: audio`: the file manager chooses the lightest rendition with audio and names it in its answer, which the captioning keeps for its later grants. When the library of the file is not known yet, the worker first reads it with `GET /v1/files/{uuid}`. A file without audio (`422 no_audio`) fails the captioning with `no_audio`.
2. It asks for the grant with `POST /v1/files/{uuid}/grants`, giving the rendition and `expires_in_seconds` (`MEDIA_GRANT_SECONDS`), and takes the `url` of the answer.

Both calls use the key of `FILE_MANAGER_KEY_FILE`, which needs the scopes `files:read` and `grants:create` of the file manager.

### What the address is and who reads it

The address of a grant belongs to the file manager. When the transcription service fetches it, the file manager answers by redirecting it to the storage provider where the content is kept, and the transcription service reads the content from there. The transcription service is given only that address, in `media.url` of its request, and reads only the audio of the rendition the grant names.

The transcription service checks every address it is given against its own list of allowed media hosts. That list must include the host of the file manager and the host of the storage provider the file manager redirects to; otherwise the transcription service refuses the address.

On the bus, `media.url` is sealed for the transcription service when this service has its public key in `EVENT_RECIPIENT_KEYS_FILE`; see [Security](page:concepts/security).

### When the address stops working

If the grant expires or stops working before the transcription service has read the audio, the transcription fails with `media_access_denied`. The captioning then goes back to `waiting`, forgets that transcription and gets a new grant, and a new transcription is asked for with a new `request.uuid`. This happens up to `MEDIA_GRANT_RENEWALS` times (2 by default, so at most three transcriptions are asked for); after that the captioning fails with `transcription_media_access_denied`. The retries after a retryable `read_grant_refused` count against the same limit.

## 3. Transcription

The worker sends the transcription service a request with a new `request.uuid` of its own, the `uuid` of the captioning as `reference`, the priority of the captioning, the address in `media.url`, and `options.languages`: the language of the speech when it is known, or an empty list to have it detected.

- With `SERVICES_TRANSPORT=bus`, as the order `transcribe_media`.
- With `api`, as `POST /v1/transcriptions`, with the key of `TRANSCRIPTION_KEY_FILE`.
- With `both`, as the order, with the API as a fallback.

The captioning moves to `transcribing` and stores the `request.uuid` it sent as `transcription.uuid`, so that the work can be followed in the transcription service.

The transcription service answers with:

| Answer | What this service does |
|---|---|
| `language_detected` | Notes the language of the speech in `language` |
| `transcription_completed`, in one or several ordered parts | Keeps each part; when all have arrived, joins them in order and checks their fingerprint |
| `transcription_failed` | Renews the grant on `media_access_denied`, as above; otherwise fails the captioning with `transcription_<code>` |

With `api` the worker reads the same information by polling: `GET /v1/transcriptions/{uuid}` every `POLL_INTERVAL_MS`, then `GET /v1/transcriptions/{uuid}/result` once it is `completed`. A transcription found `canceled` fails the captioning with `transcription_canceled`.

This service stores: the parts of the transcript, until they are joined.

## 4. Original track

When the transcript is whole:

- if it has no segment, the medium holds no speech: the captioning ends `completed`, with no tracks and `language: null`;
- otherwise the language of the speech is, in this order, the one in the transcript, the one detected, the one asked for, or `und` when none is known. The transcript becomes the original track in that language, written as WebVTT, and its publication is queued.

This service stores: the WebVTT of the track, its fingerprint and the model the transcription service named, until the track is stored.

## 5. Translation

The target languages are those of the captioning minus the language of the speech, which already has its original track. When there are none, the captioning stays `transcribing` until its original track is stored.

Otherwise, the worker sends the translation service a request at once, with a new `request.uuid`, the `uuid` of the captioning as `reference`, the language of the speech as source and the other target languages; the captioning moves to `translation_requested`, and to `translating` with `translation_started`.

- with `bus`, as the order `translate_content`;
- with `api`, as `POST /v1/translations`, with the key of `TRANSLATION_KEY_FILE`;
- with `both`, as the order, with the API as a fallback.

The captioning moves to `translating`, stores `translation.uuid` and creates one `pending` track per target language.

The translation service answers per language:

| Answer | What this service does |
|---|---|
| `translation_completed` for one language, in one or several ordered parts | Keeps each part; when all have arrived, joins them, checks their fingerprint and writes the track |
| `translation_failed` with `target_language` | Fails that track with `translation_<code>` |
| `translation_failed` without `target_language` | Fails every translated track still pending |
| `translation_request_completed` | Fails the tracks of the languages it lists as failed; the languages done wait for their results, which may still be on their way |

With `api` the worker polls `GET /v1/translations/{uuid}` every `POLL_INTERVAL_MS` and reads the result of each language with `GET /v1/translations/{uuid}/targets/{language}/result` as soon as it is done.

## 6. Storing the tracks

Each track is stored by its own job, as soon as it is ready. The key and label of the caption come from `CAPTION_KEY_TEMPLATE` and `CAPTION_LABEL_TEMPLATE` (`en-auto` and `English (auto)` for English by default). The file manager stores it only if the file has no caption with that key, or if the one there was generated and has not changed; a caption put there by a person is never replaced.

### With `FILE_MANAGER_TRANSPORT=bus`

The worker sends the order `store_attachment` with the caption (kind `caption`, key, label, language, `origin: "generated"`, `media_type: "text/vtt"` and the WebVTT content) and `replace: "generated_only"`. Its `request.reference` is `<captioning uuid>:<language>`. The file manager answers:

| Answer | Track |
|---|---|
| `attachment_stored` | `stored` |
| `attachment_refused` with `manual_exists` | `kept`: a caption of a person stays |
| `attachment_refused` with another reason | The whole captioning fails with `file_manager_<reason_code>` |

The track stays `ready` until the answer arrives.

### With `FILE_MANAGER_TRANSPORT=api`

The worker reads the caption with that key (`GET /v1/files/{uuid}/attachments/caption/{key}`). If it exists and its origin is `manual`, the track ends `kept` and nothing is written. Otherwise it writes the caption with `PUT` on the same address, with `If-None-Match: *` when none existed or `If-Match` with the version it read when a generated one existed. If the caption changed between the read and the write, the file manager refuses the write and the job tries again, reading again; if a person put a caption there meanwhile, the track ends `kept`. The key needs the scope `attachments:write` of the file manager.

Once stored or kept, the content of the track is forgotten and `caption_published` is published.

## 7. End

When the last track ends, the captioning closes: `completed` when at least one track is `stored` or `kept`, `failed` with `no_track_stored` otherwise. `captioning_completed` lists the outcome of each track. The parts of results still kept are deleted.

## When a service is down

| Service down | What happens |
|---|---|
| The file manager, reached by the bus | Orders wait in the broker until it reads them; captionings wait in `waiting` for their grant, or tracks in `ready` for their answer. No attempt is spent and there is no time limit |
| The file manager, reached through its API | Each call that fails spends an attempt of its job and is tried again after a growing wait; after `WORKER_MAX_ATTEMPTS` the captioning fails with `file_manager_unavailable`, or only the track when it was storing one |
| The transcription or translation service, reached by the bus | Orders wait in the broker; the captionings stay `transcribing` or `translating` until the answer arrives |
| The transcription or translation service, reached through its API | The call to ask for the work, or the poll, spends attempts and is tried again; after the last one the captioning fails with `transcription_unavailable` or `translation_unavailable` |
| Any of them busy (`429`, `503`) | The job waits 5 to 7.5 seconds and tries again, without spending an attempt |
| The message bus | Events and orders of this service wait in its outbox; what the others send waits in their outboxes. Nothing is lost |
| This service | Everything is in its database and the broker; when it comes back, it goes on where it was |

Every captioning is sent at once: the queues are those of the transcription and translation services, which work as fast as their engines allow and put the requests made through their own API first. `history` keeps every status the captioning went through, with its time.

## Cancellation

A captioning canceled, or whose file the file manager deleted (`file_deleted`), tells the service working on it: the transcription service while it is transcribing, the translation service while it is translating. With orders on the bus it sends `cancel_transcription` or `cancel_translation`; with `SERVICES_TRANSPORT=api` a `REMOTE_CANCELLATION` job calls `DELETE /v1/transcriptions/{uuid}` or `DELETE /v1/translations/{uuid}`. Whatever they still produce for it is discarded when it arrives. See [Follow and cancel](page:guides/follow-and-cancel).
