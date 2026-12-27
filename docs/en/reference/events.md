---
title: Events
summary: Every message the service takes and sends on the bus, its orders, the events of the file manager, transcription and translation it reads, the orders it sends them and the events it publishes, with routing key, when, fields and an example.
order: 30
---

This page lists every message of the service on the RabbitMQ bus. The [AsyncAPI document](asset:api/asyncapi.yaml) is the contract. [Events and orders](page:guides/events-and-orders) shows how to use them.

## Conventions

| Topic | Rule |
|---|---|
| Routing key | `<namespace>.<name>`, also the AMQP property `type` and the header `type`. The namespaces are `EVENT_NAMESPACE` (`captioning`), `FILE_MANAGER_EVENT_NAMESPACE` (`file-manager`), `TRANSCRIPTION_EVENT_NAMESPACE` (`transcription`) and `TRANSLATION_EVENT_NAMESPACE` (`translation`) |
| Exchange | `EVENT_EXCHANGE` (`events`), a topic exchange |
| Envelope | `uuid`, the identifier of the message, and `fired_at`, ISO 8601 UTC with milliseconds, then domain objects in snake_case |
| What it takes | Read from `ORDER_QUEUE` (`captioning.inbox`), bound with one exact routing key per message, applied once through an inbox |
| What it sends | Written to the outbox in the same transaction as the change; sent by the publisher as persistent JSON with `message-id` set to `uuid` |
| Signature | With `EVENT_SIGNING_KEY_FILE`, every message sent carries the headers `x-signature-key` and `x-signature`; messages taken are checked as `EVENT_SIGNATURE_CHECK` says |
| Size | No message sent is larger than `EVENT_MAX_BYTES` (1 MiB) |
| Order | No order between messages is agreed; the same state is reached in any order |
| Matching | The service sends the other services requests with a `request.uuid` of its own and the `uuid` of the captioning as `reference`, and takes their answers by that `request.uuid`. Answers of the file manager are matched by `request.reference`. An answer to a request it no longer waits for is ignored |

For the messages of the other services, only the fields this service reads are described here; their own documentation describes them whole.

## Summary

| Routing key | Kind | Direction | When |
|---|---|---|---|
| `captioning.caption_file` | Order | Taken | A requester wants a file captioned |
| `captioning.cancel_captioning` | Order | Taken | A requester cancels a captioning |
| `file-manager.file_available` | Event | Taken | A new file is ready |
| `file-manager.file_deleted` | Event | Taken | A file was deleted |
| `file-manager.file_created` | Event | Taken | A file exists and its content has not arrived |
| `file-manager.file_imported` | Event | Taken | A synchronisation adopted a file, with its status |
| `file-manager.file_failed` | Event | Taken | The provider gave the file up |
| `file-manager.file_expired` | Event | Taken | The content of the file did not arrive in time |
| `file-manager.read_grant_issued` | Event | Taken, with `FILE_MANAGER_TRANSPORT=bus` | Answer to `issue_read_grant` |
| `file-manager.read_grant_refused` | Event | Taken, with `bus` | Answer to `issue_read_grant` |
| `file-manager.attachment_stored` | Event | Taken, with `bus` | Answer to `store_attachment` |
| `file-manager.attachment_read` | Event | Taken, with `bus` | Answer to `read_attachment` |
| `file-manager.attachment_read_refused` | Event | Taken, with `bus` | Answer to `read_attachment` |
| `file-manager.attachment_refused` | Event | Taken, with `bus` | Answer to `store_attachment` |
| `transcription.media_requested` | Event | Taken | The transcription service asks for the medium |
| `transcription.transcription_started` | Event | Taken | The transcription service started |
| `transcription.language_detected` | Event | Taken | The language of the speech was found |
| `transcription.transcription_completed` | Event | Taken | The transcript, whole or in parts |
| `transcription.transcription_failed` | Event | Taken | The transcription failed |
| `transcription.transcription_canceled` | Event | Taken | The transcription service canceled a transcription |
| `translation.translation_started` | Event | Taken | The translation service started |
| `translation.translation_completed` | Event | Taken | One target language, whole or in parts |
| `translation.translation_failed` | Event | Taken | One target language, or the whole translation, failed |
| `translation.translation_request_completed` | Event | Taken | Every target language has ended |
| `translation.translation_canceled` | Event | Taken | The translation service canceled a translation |
| `file-manager.issue_read_grant` | Order | Sent, with `FILE_MANAGER_TRANSPORT=bus` | A read grant of the audio is needed |
| `file-manager.read_attachment` | Order | Sent, with `bus` and `EXISTING_MANUAL_CAPTIONS=use` | The caption a person wrote in the language of the speech is needed |
| `file-manager.store_attachment` | Order | Sent, with `bus` | A track is ready to be stored |
| `transcription.transcribe_media` | Order | Sent, with `SERVICES_TRANSPORT` `bus` or `both` | A medium is to be transcribed |
| `transcription.provide_media` | Order | Sent, with `bus` or `both` and `TRANSCRIPTION_MEDIA_ON_DEMAND` | The transcription service asked for the medium |
| `transcription.cancel_transcription` | Order | Sent, with `bus` or `both` | A captioning that was transcribing ended or was canceled |
| `translation.translate_content` | Order | Sent, with `bus` or `both` | A transcript is to be translated |
| `translation.cancel_translation` | Order | Sent, with `bus` or `both` | A captioning that was translating ended or was canceled |
| `file-manager.revoke_read_grant` | Order | Sent, with `FILE_MANAGER_TRANSPORT=bus` and `FILE_MANAGER_REVOKES_BY_BUS=true` | A captioning that had read grants ended, or a grant arrived after it ended |
| `captioning.captioning_started` | Event | Published | A captioning was created |
| `captioning.caption_published` | Event | Published | A language was stored or kept |
| `captioning.caption_failed` | Event | Published | A language failed |
| `captioning.caption_canceled` | Event | Published | A language was canceled with its captioning |
| `captioning.captioning_completed` | Event | Published | Every language has ended and at least one was stored or kept |
| `captioning.captioning_failed` | Event | Published | The captioning cannot be completed |
| `captioning.captioning_review_required` | Event | Published | Every text is ready and something was reported to check; its tracks are held |
| `captioning.captioning_canceled` | Event | Published | It was canceled |
| `captioning.notification_generated` | Event | Published | A job ran out of attempts, the other services could not be told of an end, or a service refuses the key of this one |

## Orders taken

### `captioning.caption_file`

Ask for the captioning of a file. The captioning is stored and its start queued; a repeated `request.uuid` creates no new work. An order that cannot start is stored and is stored failed at once, in one transaction and without being started, and `captioning_failed` says why: `request_too_many_languages`, `request_captioning_in_progress` when the file already has a captioning in progress, or `request_auto_captions_exist`.

| Field | Required | Meaning |
|---|---|---|
| `request.uuid` | Yes | The `uuid` of the captioning |
| `request.reference` | No | Up to 200 characters, given back in every event |
| `request.priority` | No | `high`, `normal` (default) or `low` |
| `file.uuid` | Yes | The file in the file manager |
| `source_language` | No | The language of the speech |
| `target_languages` | No | `DEFAULT_TARGET_LANGUAGES` when left out. More than `MAX_TARGETS` ends the captioning in `captioning_failed` with `request_too_many_languages` |
| `force` | No | Caption again even when `EXISTING_AUTO_CAPTIONS=keep` and the automatic captions of the file exist; without it such an order ends in `captioning_failed` with `request_auto_captions_exist` |

```json
{ "uuid": "834247f9-d5d8-483b-91c1-190e8b100840", "fired_at": "2026-12-11T09:00:00.000Z", "request": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01", "priority": "high" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "source_language": "es", "target_languages": ["en", "pt"] }
```

### `captioning.cancel_captioning`

Cancel the captioning and the work asked of the other services. Before its `caption_file`, it leaves a canceled captioning and publishes nothing.

| Field | Required | Meaning |
|---|---|---|
| `request.uuid` | Yes | The `uuid` of the captioning |

```json
{ "uuid": "b56cd760-d3f9-4280-a0d8-e7d1f7f5b4f7", "fired_at": "2026-12-11T09:03:09.500Z", "request": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" } }
```

## Events taken from the file manager

### `file-manager.file_available`

With `AUTO_CAPTION=true`, starts the captioning of a new medium with audio and no captioning in progress into the first `MAX_TARGETS` languages of `DEFAULT_TARGET_LANGUAGES`; see [Caption every new medium](page:guides/caption-every-new-medium).

| Field read | Meaning |
|---|---|
| `file.uuid`, `file.name` | The file |
| `file.library.provider`, `file.library.external_id` | Kept as `file.library` of the captioning |
| `file.media_type` | Compared with `CAPTION_MEDIA_TYPES` |
| `renditions[].has_audio` | A captioning starts only when a rendition has audio; which one is read is chosen by the file manager when the grant is asked for |

```json
{ "uuid": "cfd7bea1-3949-4e02-915b-ff5bfaf0a869", "fired_at": "2026-12-11T09:00:00.000Z", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e", "library": { "provider": "local", "external_id": "media" }, "name": "Lesson 01", "media_type": "video/mp4" }, "renditions": [{ "key": "original", "kind": "original", "has_audio": true, "has_video": true, "size_bytes": 734003200 }, { "key": "audio", "kind": "audio", "has_audio": true, "has_video": false, "size_bytes": 43253760 }] }
```

### `file-manager.file_deleted`

Notes the file deleted and cancels every captioning of the file in progress, with the reason `file_deleted`. A captioning asked for later fails at its start with `file_manager_file_deleted`.

```json
{ "uuid": "1b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b", "fired_at": "2026-12-11T10:00:00.000Z", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" } }
```

### The life of a file: `file_created`, `file_imported`, `file_failed`, `file_expired`

The status of every file is mirrored from these events, and from `file_available` and `file_deleted`, in `mirror_file_manager.file`, one row per file named by its `file.uuid` (`external_id`), ordered by `fired_at` alone: an event older than the last one applied to the file changes nothing. Only the events feed the mirror; a read of the file through the API of the file manager is used for its captioning and never written there. Only `file.uuid`, `file.status` (of `file_imported`, one of `pending_upload`, `processing`, `available` and `failed`, the values its contract lists) and `failure.reason_code` (of `file_failed`) are read.

`file_deleted` removes the row of the file and leaves the mark of its deletion in `operations.deleted_record` for `DELETED_RECORD_RETENTION_MS` (a day by default) after its `fired_at`: an event of the file older than the deletion that arrives meanwhile is discarded, a captioning of the file asked for meanwhile fails at its start with `file_manager_file_deleted`, and the retention sweeps the mark once it expires. A newer event than the deletion writes the file again and forgets the mark.

| Event | Status noted | What happens to the captionings of the file |
|---|---|---|
| `file_created` | `pending_upload` | A captioning of it waits at its start (`waiting`, `waiting_on: file_manager.file`), looking again every thirty seconds, until the file is available or its deadline passes |
| `file_imported` | Its `status` | As above while `pending_upload` or `processing`. A file imported is never captioned on its own, even `available`: a synchronisation can adopt a whole library at once |
| `file_available` | `available` | The captionings that waited for it start; with `AUTO_CAPTION`, a new one may start (see above). An older `file_available` starts nothing |
| `file_failed` | `failed` | Every captioning in progress fails with `file_manager_file_failed`, its message naming the reason; one asked for later fails at its start |
| `file_expired` | `expired` | The same, with `file_manager_file_expired` |

They fail rather than cancel: nobody asked to stop, and `captioning_failed` tells the requester why. A file the mirror does not know (one older than this version, or whose events were lost) may start, as before; the file manager answers for it when the grant is asked for.

```json
{ "uuid": "2f4a6c8e-0b1d-4e3f-a5b7-c9d1e3f5a7b9", "fired_at": "2026-12-11T09:20:00.000Z", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e", "library": { "provider": "local", "external_id": "media" }, "name": "Lesson 01", "media_type": "video/mp4", "size_bytes": 734003200, "metadata": {} }, "failure": { "reason_code": "provider_processing_failed", "message": "The provider could not prepare the content." } }
```

### `file-manager.read_grant_issued`

With `FILE_MANAGER_TRANSPORT=bus`. When `requester` is this service's `EVENT_NAMESPACE`, the captioning in `request.reference`, if it is still `waiting`, is started again with the grant and its transcription is asked for. Answers to other requesters are ignored.

| Field read | Meaning |
|---|---|
| `requester` | Must be `captioning` |
| `request.reference` | The `uuid` of the captioning |
| `grant.url` | The address of the grant; sealed for this service when the file manager has its key. With `EVENT_ENCRYPTION_CHECK=require`, it must come sealed |
| `grant.rendition` | The rendition the grant reads |

```json
{ "uuid": "6d7e8f9a-0b1c-4d2e-9f3a-4b5c6d7e8f9a", "fired_at": "2026-12-11T09:00:01.000Z", "request": { "uuid": "3a4b5c6d-7e8f-4a9b-8c0d-1e2f3a4b5c6d", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "requester": "captioning", "grant": { "uuid": "7e8f9a0b-1c2d-4e3f-8a4b-5c6d7e8f9a0b", "rendition": "audio", "url": "https://files.example.org/v1/content/l2ObDTyviJdVwMfE7qxNF0KI1PiZWx91X7ZySamEJu8", "expires_at": "2026-12-11T10:00:01.000Z" } }
```

### `file-manager.read_grant_refused`

With `bus`, and only when `requester` is this service's `EVENT_NAMESPACE`. A refusal with `retryable: true` asks again one minute later, up to `MEDIA_GRANT_RENEWALS` times; anything else fails the captioning with `file_manager_<reason_code>` (`file_manager_no_audio` for `no_audio`). The `grant.uuid` of `read_grant_issued` is kept to revoke the grant when the captioning ends; its address is kept only while the job that uses it may run, sealed for this service when it has an `EVENT_ENCRYPTION_KEY_FILE`.

| Field read | Meaning |
|---|---|
| `request.reference` | The `uuid` of the captioning |
| `failure.reason_code`, `message`, `retryable` | Why |

```json
{ "uuid": "8f9a0b1c-2d3e-4f4a-9b5c-6d7e8f9a0b1c", "fired_at": "2026-12-11T09:00:01.000Z", "request": { "uuid": "3a4b5c6d-7e8f-4a9b-8c0d-1e2f3a4b5c6d", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "failure": { "reason_code": "no_audio", "message": "No rendition of the file has audio.", "retryable": false } }
```

### `file-manager.attachment_read`

With `bus`, and only when `requester` is this service's `EVENT_NAMESPACE`. The captioning in `request.reference`, if it is still waiting for the answer, translates from `content` instead of from the transcription. The first answer stands; a late one is ignored.

| Field read | Meaning |
|---|---|
| `request.reference` | The `uuid` of the captioning |
| `attachment.key`, `language` | The caption read; its key names the original track |
| `content` | The caption as WebVTT or SubRip; only the times and the text of its cues are read |

```json
{ "uuid": "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", "fired_at": "2026-12-11T09:00:00.900Z", "request": { "uuid": "0b1c2d3e-4f5a-4b6c-9d7e-8f9a0b1c2d3e", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "attachment": { "kind": "caption", "key": "es", "language": "es", "origin": "manual", "media_type": "text/vtt" }, "content": "WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nBienvenidos a la primera sesión del curso.\n" }
```

### `file-manager.attachment_read_refused`

With `bus`, and only when `requester` is this service's `EVENT_NAMESPACE`. The captioning goes on from the transcription, whatever the reason.

```json
{ "uuid": "2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a", "fired_at": "2026-12-11T09:00:00.900Z", "request": { "uuid": "0b1c2d3e-4f5a-4b6c-9d7e-8f9a0b1c2d3e", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "attachment": { "kind": "caption", "language": "es", "origin": "manual" }, "failure": { "reason_code": "attachment_not_found", "message": "The file has no such attachment.", "retryable": false } }
```

### `file-manager.attachment_stored`

With `bus`. Ends the track named by `request.reference` (`<captioning uuid>:<language>`) as `stored`, when `requester` is this service's `EVENT_NAMESPACE`; other `attachment_stored` events are ignored.

| Field read | Meaning |
|---|---|
| `requester` | Must be `captioning` |
| `request.reference` | `<captioning uuid>:<language>` |
| `attachment.key` | The key of the caption |

```json
{ "uuid": "9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d", "fired_at": "2026-12-11T09:06:01.000Z", "request": { "uuid": "5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11:es" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "attachment": { "kind": "caption", "key": "es-auto" } }
```

### `file-manager.attachment_refused`

With `bus`. `manual_exists` ends the track as `kept`, because a caption of a person holds the key; `file_not_found` fails the whole captioning with `publication_file_not_found`; a refusal the file manager marks not retryable (`invalid_attachment`, `superseded`, `exists`, `invalid_order`) fails the track with `publication_<reason_code>`; a retryable one (`retries_exhausted`) sends the order again after a growing wait, and after five refusals fails the track with `publication_retries_exhausted`. Only `failure.retryable` decides, as the contract of the file manager defines it.

```json
{ "uuid": "0b1c2d3e-4f5a-4b6c-9d7e-8f9a0b1c2d3e", "fired_at": "2026-12-11T09:06:01.000Z", "request": { "uuid": "5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11:es" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "attachment": { "kind": "caption", "key": "es-auto" }, "failure": { "reason_code": "manual_exists", "message": "A caption put there by a person is kept.", "retryable": false } }
```

## Events taken from the transcription service

Matched by `request.uuid`, the `transcription.uuid` of a captioning that is `transcription_requested` or `transcribing`. Every one of them is progress: it starts the deadline of the stage again.

### `transcription.media_requested`

The turn of the transcription has come and the service asks for the medium. A `MEDIA_PROVISION` job gets a read grant and answers with `provide_media`. `attempt` is the number of the attempt of the transcription service.

```json
{ "uuid": "4a1b2c3d-5e6f-4a7b-9c8d-9e0f1a2b3c4d", "fired_at": "2026-12-11T12:00:00.000Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "attempt": 1 }
```

### `transcription.transcription_started`

The captioning moves to `transcribing`.

```json
{ "uuid": "5b2c3d4e-6f7a-4b8c-8d9e-0f1a2b3c4d5e", "fired_at": "2026-12-11T12:01:00.000Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" } }
```

### `transcription.language_detected`

Notes the language of the speech in `language`. Of several events for one transcription, the newest by `fired_at` counts.

```json
{ "uuid": "e2e7c064-c934-4ee5-b6b1-ab8a54eb4d5b", "fired_at": "2026-12-11T09:00:39.800Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c" }, "language": "es" }
```

### `transcription.transcription_completed`

The transcript, or one of its ordered parts. Each part is kept; when `part.count` parts have arrived, they are joined in order of `part.index` and checked against `sha256`.

| Field read | Meaning |
|---|---|
| `transcript.language` | The language of the speech; `null` when unknown |
| `transcript.segments[]` | `start_ms`, `end_ms`, `text`, and `language` for a segment in another language |
| `transcript.sha256` | Fingerprint of the whole list of segments: SHA-256 of their JSON with the keys `start_ms`, `end_ms`, `text`, `language` (only when present), in that order and without spaces |
| `transcript.part.index`, `transcript.part.count` | Which part, from 0, of how many |
| `metrics.model` | Optional: the model, kept as the `model` of the original track |
| `transcript.review[]` | Optional, the same in every part: `start_ms`, `end_ms`, `reason` of each stretch left out of the transcript for review. Absent, it is empty. When it is not, every track of the captioning is held for a review |

```json
{ "uuid": "f56d97bc-0591-4537-9900-492e0a90eb85", "fired_at": "2026-12-11T09:02:17.520Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c" }, "transcript": { "language": "es", "segment_count": 2, "sha256": "812a1ae9a82f314f31a0a65ff30d265ae94acc2ba73964b1b976e6d6cd0a4acb", "part": { "index": 0, "count": 1 }, "segments": [{ "start_ms": 1200, "end_ms": 4380, "text": "Bienvenidos a la primera sesión del curso." }, { "start_ms": 4600, "end_ms": 8120, "text": "Hoy veremos cómo se organiza el material." }] } }
```

### `transcription.transcription_failed`

`media_access_denied` renews the read grant, up to `MEDIA_GRANT_RENEWALS` times; any other code, or the last renewal, fails the captioning with `transcription_<reason_code>`. `failure.side` decides `retryable`: with `requester` (the transcription service rejected the medium, its address or its languages) the word of the transcription service stands, since a new request sends the same file; with `service` (it could not finish) a cause that passes, such as `retries_exhausted` or `engine_unavailable`, is retryable too. A transcription found `rejected` by polling is taken the same way.

```json
{ "uuid": "f9ed19a0-bdc1-4eb9-8ce7-6583539182ca", "fired_at": "2026-12-11T09:00:07.300Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c" }, "failure": { "reason_code": "media_access_denied", "message": "The address no longer gives access", "retryable": true } }
```

### `transcription.transcription_canceled`

A cancellation this service asked for finds the captioning ended and changes nothing; any other fails the captioning with `transcription_canceled`.

```json
{ "uuid": "2f3a4b5c-6d7e-4f8a-9b0c-1d2e3f4a5b6c", "fired_at": "2026-12-11T09:03:10.000Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" } }
```

## Events taken from the translation service

Matched by `request.uuid`, the `translation.uuid` of a captioning that is `translation_requested` or `translating`. Every one of them is progress.

### `translation.translation_started`

The captioning moves to `translating`.

```json
{ "uuid": "6c3d4e5f-7a8b-4c9d-9e0f-1a2b3c4d5e6f", "fired_at": "2026-12-11T12:20:00.000Z", "request": { "uuid": "8f0a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" } }
```

### `translation.translation_completed`

One target language, or one of its ordered parts. When every part has arrived, they are joined, checked against `sha256` and written as the track of that language.

| Field read | Meaning |
|---|---|
| `target.language` | The language |
| `target.content.items[]` | The translated segments |
| `target.sha256`, `target.part` | As for the transcript |
| `target.routes[0].model` | Kept as the `model` of the track |
| `target.review[]` | Optional, the same in every part: `index` (of the segment in the transcript sent) and `reason` of each piece left without translation. Absent, it is empty. When it is not, the track is held for a review, each piece at the times of its segment |

```json
{ "uuid": "c1e2f6f3-dd7d-4f0f-b0aa-25172d323c81", "fired_at": "2026-12-11T09:02:31.000Z", "request": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" }, "target": { "language": "en", "routes": [{ "source": "es", "model": "from_romance", "score": 0.93 }], "item_count": 2, "sha256": "91aba74923a6ef5c5c6c4d173cf5ea13d4963a26624b8de4bb006a99bf7bb59e", "part": { "index": 0, "count": 1 }, "content": { "type": "segments", "items": [{ "start_ms": 1200, "end_ms": 4380, "text": "Welcome to the first session of the course." }, { "start_ms": 4600, "end_ms": 8120, "text": "Let us start with the reading list." }] } } }
```

### `translation.translation_failed`

With `target_language`, fails that track with `translation_<reason_code>`; without it, fails every translated track still pending. The captioning closes if nothing else is open.

```json
{ "uuid": "6264e35b-e764-4dbc-bd1b-386de3e8705a", "fired_at": "2026-12-11T09:02:18.000Z", "request": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" }, "target_language": "it", "failure": { "reason_code": "pair_unsupported", "message": "No route translates es into it.", "retryable": false } }
```

### `translation.translation_request_completed`

Fails the tracks of the languages listed as `failed`, with `translation_<reason_code>`, and those of the languages it does not list, with `translation_not_reported`, or with the `failure` of the whole request when `status` is `failed`; the languages `done` wait for their results. `status: partially_completed` therefore ends the captioning `completed` once the languages done are stored, with each failed language in `captioning_completed` and its own `caption_failed`. The events of a language asked for again carry the `request.uuid` of its own translation, and change only that language.

```json
{ "uuid": "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", "fired_at": "2026-12-11T09:02:31.400Z", "request": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" }, "status": "completed", "targets": [{ "language": "en", "status": "done" }, { "language": "it", "status": "failed", "reason_code": "pair_unsupported" }] }
```

### `translation.translation_canceled`

A cancellation this service asked for finds the captioning ended and changes nothing; any other fails its open translated tracks with `translation_canceled`, and the captioning ends with what was stored.

```json
{ "uuid": "3a4b5c6d-7e8f-4a9b-8c0d-2e3f4a5b6c7d", "fired_at": "2026-12-11T09:05:10.000Z", "request": { "uuid": "17938d41-e758-4182-820d-b869657cb73d", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" } }
```

## Orders sent

An order past the deadline of its stage is sent once more, the same body with a new envelope, so the same `request.uuid`; the `request.uuid` of `transcribe_media` and `translate_content` is derived from the captioning, the same however many times it is sent. An order nobody takes after `OUTBOX_ORDER_MAX_ATTEMPTS` fails its stage with `<stage>_order_undelivered`.

### `file-manager.issue_read_grant`

With `FILE_MANAGER_TRANSPORT=bus`. Asks for a read grant of the audio of a file when it is needed: when the transcription service asks for the medium, or just before the transcription is asked for.

| Field | Meaning |
|---|---|
| `request.uuid` | A new uuid for each request |
| `request.reference` | The `uuid` of the captioning, given back in the answer |
| `requester` | `EVENT_NAMESPACE` of this service: the answer is sealed for it |
| `file.uuid` | The file |
| `rendition` | Always `audio`: the lightest rendition with audio, which the file manager chooses. The key a former grant named is never asked for |
| `expires_in_seconds` | `MEDIA_GRANT_SECONDS` |

```json
{ "uuid": "2f1e0d9c-8b7a-4c6d-9e5f-1a2b3c4d5e6f", "fired_at": "2026-12-11T09:00:00.500Z", "request": { "uuid": "3a4b5c6d-7e8f-4a9b-8c0d-1e2f3a4b5c6d", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "rendition": "audio", "expires_in_seconds": 3600 }
```

### `file-manager.read_attachment`

With `bus` and `EXISTING_MANUAL_CAPTIONS=use`, once per captioning: asks for the caption with the origin `manual` in the language of the speech. `request.reference` is the captioning.

```json
{ "uuid": "9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d", "fired_at": "2026-12-11T09:00:00.300Z", "request": { "uuid": "0b1c2d3e-4f5a-4b6c-9d7e-8f9a0b1c2d3e", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "attachment": { "kind": "caption", "language": "es", "origin": "manual" } }
```

### `file-manager.store_attachment`

With `bus`. Asks the file manager to store one track as an automatic caption; one put there by a person is never replaced (`replace: "generated_only"`).

| Field | Meaning |
|---|---|
| `request.reference` | `<captioning uuid>:<language>` |
| `requester` | `EVENT_NAMESPACE` |
| `attachment.kind` | `caption` |
| `attachment.key`, `attachment.label` | From `CAPTION_KEY_TEMPLATE` and `CAPTION_LABEL_TEMPLATE` |
| `attachment.language` | The language of the track |
| `attachment.origin` | `generated` |
| `attachment.media_type` | `text/vtt` |
| `attachment.content` | The whole WebVTT |
| `replace` | `generated_only` |

```json
{ "uuid": "4b5c6d7e-8f9a-4b0c-9d1e-2f3a4b5c6d7e", "fired_at": "2026-12-11T09:06:00.000Z", "request": { "uuid": "5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11:es" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "attachment": { "kind": "caption", "key": "es-auto", "label": "Español (auto)", "language": "es", "origin": "generated", "media_type": "text/vtt", "content": "WEBVTT\n\n00:00:01.200 --> 00:00:04.380\nBienvenidos a la primera sesión.\n" }, "replace": "generated_only" }
```

### `transcription.transcribe_media`

With `SERVICES_TRANSPORT` `bus` or `both`. With `api`, the same body is sent to `POST /v1/transcriptions`.

| Field | Meaning |
|---|---|
| `request.uuid` | A new uuid; kept as `transcription.uuid` of the captioning |
| `request.reference` | The `uuid` of the captioning |
| `request.priority` | The priority of the captioning |
| `media.url` | The address of the grant, sealed (`sealed:v1:…`) for the transcription service when `EVENT_RECIPIENT_KEYS_FILE` has its key. With the medium given on demand, `media` is empty and the address follows in `provide_media` |
| `options.languages` | The language of the speech when known, or an empty list to detect it |
| `options.transcript_mode`, `options.region_max_seconds` | Only when a review asked for them when it sent the captioning back to the transcription, and then in every later transcription of it: `verbatim` or `clean`, and the longest region in seconds. A model that cannot honour them fails with `option_unsupported` |

```json
{ "uuid": "6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f", "fired_at": "2026-12-11T09:00:00.900Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "priority": "high" }, "media": { "url": "https://files.example.org/v1/content/l2ObDTyviJdVwMfE7qxNF0KI1PiZWx91X7ZySamEJu8" }, "options": { "languages": ["es"] } }
```

### `transcription.provide_media`

Sends the address of the medium after `media_requested`. `request.uuid` is that of the transcription; `media.url` is sealed as in `transcribe_media`.

```json
{ "uuid": "3f0a1b2c-4d5e-4f6a-8b7c-8d9e0f1a2b3c", "fired_at": "2026-12-11T12:00:02.000Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c" }, "media": { "url": "https://files.example.org/v1/content/l2ObDTyviJdVwMfE7qxNF0KI1PiZWx91X7ZySamEJu8" } }
```

### `transcription.cancel_transcription`

With `bus` or `both`, when a captioning that is `transcribing` fails or is canceled. With `api`, a canceled captioning calls `DELETE /v1/transcriptions/{uuid}` instead, through the job `REMOTE_CANCELLATION`.

```json
{ "uuid": "0f4e8a7b-1c2d-4e5f-9a8b-7c6d5e4f3a2b", "fired_at": "2026-12-11T09:03:10.000Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c" } }
```

### `translation.translate_content`

With `bus` or `both`. With `api`, the same body is sent to `POST /v1/translations`. Sent only when there is a target language other than that of the speech.

| Field | Meaning |
|---|---|
| `request.uuid` | A new uuid; kept as `translation.uuid` |
| `request.reference`, `request.priority` | The `uuid` and the priority of the captioning |
| `source_language` | The language of the speech |
| `target_languages` | The target languages other than that of the speech |
| `content` | `{"type": "segments", "items": [...]}`: every segment of the transcript |

A failed language asked for again through the API sends a `translate_content` of its own: a new `request.uuid`, derived from the captioning, the language and its attempt (so that the same retry sent twice is one translation), that one language as `target_languages`, and the text of the original language as `content`. It is kept as `translation.uuid` of the language.

```json
{ "uuid": "29a09220-05f3-44a7-97a3-742f71698fd9", "fired_at": "2026-12-11T09:02:17.800Z", "request": { "uuid": "17938d41-e758-4182-820d-b869657cb73d", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "priority": "high" }, "source_language": "es", "target_languages": ["en", "pt"], "content": { "type": "segments", "items": [{ "start_ms": 1200, "end_ms": 4380, "text": "Bienvenidos a la primera sesión del curso." }] } }
```

### `translation.cancel_translation`

With `bus` or `both`, when a captioning that is `translating` fails or is canceled before the translation ended; one for its translation, and one for each translation of a language asked for again that is still pending. With `api`, a canceled captioning calls `DELETE /v1/translations/{uuid}` instead, through the job `REMOTE_CANCELLATION`.

```json
{ "uuid": "7638f595-8d85-483f-a109-8b2f33fc3652", "fired_at": "2026-12-11T09:03:10.000Z", "request": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" } }
```

### `file-manager.revoke_read_grant`

Only with `FILE_MANAGER_TRANSPORT=bus` and `FILE_MANAGER_REVOKES_BY_BUS=true`: one per captioning that ended, in the transaction that ends it, naming its grant in `grant` or its grants in `grants` (up to 100 per order), and one at once for a grant issued after it ended. The answers `read_grant_revoked` and `read_grant_revocation_refused` are not awaited: a grant the file manager does not know counts as revoked, and every grant expires after `MEDIA_GRANT_SECONDS`. An order no queue takes is given up after `OUTBOX_ORDER_MAX_ATTEMPTS` and only logged. Off, the grants are revoked through the API (`DELETE /v1/grants/{uuid}`) by the job `REMOTE_CANCELLATION`, when `FILE_MANAGER_URL` is set.

```json
{ "uuid": "6e7f8a9b-0c1d-4e2f-8a3b-4c5d6e7f8a9b", "fired_at": "2026-12-11T09:40:00.000Z", "request": { "uuid": "7f8a9b0c-1d2e-4f3a-9b4c-5d6e7f8a9b0c", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "grant": { "uuid": "16f551b8-fd40-4468-b1b8-5e6febafb31f" } }
```

## Events published

Every event names its captioning with `captioning.uuid` and, when it has one, `captioning.reference`, and its file with `file.uuid`.

### `captioning.captioning_started`

A captioning was created. `targets` are the target languages as asked for.

```json
{ "uuid": "6523de1d-ec46-4049-9547-3da874e4b5b6", "fired_at": "2026-12-11T09:00:00.100Z", "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "targets": ["en", "pt"] }
```

### `captioning.caption_published`

A language was stored in the file manager (`status: stored`), or a caption put there by a person was kept (`status: kept`).

| Field | Meaning |
|---|---|
| `track.uuid` | The uuid of the language, derived from the captioning and the language: the same in every event about it |
| `track.language` | Its language |
| `track.kind` | `original` or `translated` |
| `track.key` | Its key in the file manager |
| `track.status` | `stored` or `kept` |
| `after_end` | Present and `true` when the store answered after the captioning had ended: the attachment exists all the same |

```json
{ "uuid": "4274bb94-f10d-4e8c-92ee-a19237b9f696", "fired_at": "2026-12-11T09:02:18.300Z", "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "track": { "uuid": "ccdbdd72-f0a8-5f11-a318-37b4458403ab", "language": "es", "kind": "original", "key": "es-auto", "status": "stored" } }
```

### `captioning.caption_failed`

A language failed, by itself or with its captioning. It can be asked for again with `POST /v1/captionings/{uuid}/languages/{language}/retry`; see [Retry a language](page:guides/retry-a-language).

| Field | Meaning |
|---|---|
| `track` | `uuid`, `language`, `kind` and `status: failed` |
| `failure` | `stage`, `reason_code` (`<stage>_<cause>`), `message`, `retryable` (always `false` for a language) and `cause`: `track` when it failed by itself, `captioning` when its captioning failed with it open |

```json
{ "uuid": "0e1f2a3b-4c5d-4e6f-8a7b-9c0d1e2f3a4b", "fired_at": "2026-12-11T09:02:29.000Z", "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "campaign:2026-spring:unit-01" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "track": { "uuid": "49d81100-f337-513f-9392-fa3e11151fb1", "language": "pt", "kind": "translated", "status": "failed" }, "failure": { "stage": "translation", "reason_code": "translation_engine_unavailable", "message": "The translation into this language failed.", "retryable": false, "cause": "track" } }
```

### `captioning.caption_canceled`

A language that had not ended was canceled with its captioning. `track` has `uuid`, `language`, `kind` and `status: canceled`.

```json
{ "uuid": "2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d", "fired_at": "2026-12-11T09:02:20.000Z", "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "campaign:2026-spring:unit-01" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "track": { "uuid": "9d9f5ab4-f18f-52f4-a742-78cd51f6261a", "language": "en", "kind": "translated", "status": "canceled" } }
```

### `captioning.captioning_completed`

Every language has ended and at least one was stored or kept, or the medium had no speech. A captioning that a retry reopened publishes it again when it ends again: the last one tells the outcome.

| Field | Meaning |
|---|---|
| `status` | Always `completed`. `completed_with_failures` is no longer published: each language tells its own outcome |
| `language` | The language of the speech; `null` when the medium has none |
| `languages[]` | `uuid`, `language`, `kind`, `status` (`stored`, `kept`, `failed` or `canceled`), `key` when it was stored or kept, `reason_code` when it failed or was canceled. Called `tracks` before this version |

```json
{ "uuid": "9cdf740d-cfa6-42d6-a83d-f07e938b60c6", "fired_at": "2026-12-11T09:02:31.400Z", "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "status": "completed", "language": "es", "languages": [{ "uuid": "ccdbdd72-f0a8-5f11-a318-37b4458403ab", "language": "es", "kind": "original", "status": "stored", "key": "es-auto" }, { "uuid": "9d9f5ab4-f18f-52f4-a742-78cd51f6261a", "language": "en", "kind": "translated", "status": "stored", "key": "en-auto" }, { "uuid": "a4a06b82-046f-554e-b22f-1e7ffb7585c9", "language": "it", "kind": "translated", "status": "failed", "reason_code": "translation_pair_unsupported" }] }
```

### `captioning.captioning_failed`

The captioning cannot be completed: no language was stored or kept (with the strongest reason of its languages), or it could not go on. `failure` has `stage`, `reason_code` (`<stage>_<cause>`), `message` and `retryable`; see [Errors](page:reference/errors).

```json
{ "uuid": "3e4f5a6b-7c8d-4e9f-8a0b-1c2d3e4f5a6b", "fired_at": "2026-12-11T09:00:01.000Z", "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "failure": { "stage": "file_manager", "reason_code": "file_manager_no_audio", "message": "No rendition of the file has audio.", "retryable": false } }
```

### `captioning.captioning_review_required`

Every text is ready and the transcription or a translation reported something to check: the tracks concerned are held and nothing more is stored until a review decides through the API. `review` lists each stretch: `stage` (`transcription` or `translation`), `language` (of the speech, or the target), `start_ms`, `end_ms` and `reason` (`repetition` for the transcription, `broken` for a translation, at the times of the segment it named). Approved, the held tracks are stored (`caption_published`, `captioning_completed`); rejected, each held language fails (`caption_failed` with `review_rejected`) and the captioning ends `captioning_completed` when a language had already been stored, `captioning_failed` with `review_rejected` when none was; sent back to the transcription, a new `transcribe_media` follows.

```json
{ "uuid": "8f0b2d4f-6a8c-4e0b-9d3f-5b7d9f1b3d5f", "fired_at": "2026-12-11T10:33:40.000Z", "captioning": { "uuid": "3a7d9c21-5e4b-4f8a-9b6c-1d2e3f4a5b6c", "reference": "course-2026/unit-03" }, "file": { "uuid": "8e1f2a3b-4c5d-4e6f-9a7b-8c9d0e1f2a3b" }, "language": "es", "review": [{ "stage": "transcription", "language": "es", "start_ms": 1833400, "end_ms": 1845100, "reason": "repetition" }, { "stage": "translation", "language": "en", "start_ms": 1846000, "end_ms": 1849200, "reason": "broken" }] }
```

### `captioning.captioning_canceled`

The captioning was canceled, by request or because its file was deleted. Each of its languages that had not ended has its own `caption_canceled` before it.

```json
{ "uuid": "7a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d", "fired_at": "2026-12-11T09:03:10.000Z", "captioning": { "uuid": "ec786b8e-9100-44af-aea7-63057c93d17b" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" } }
```

### `captioning.notification_generated`

Meant for operators. Three kinds: `captioning_job_failed`, a job ran out of attempts and failed its track or its captioning; `remote_cancel_undelivered` (`warning`), a `REMOTE_CANCELLATION` could not tell the other services, through their API, that a captioning ended, after about a day of rounds, and the captioning stays as it ended; `service_access_denied`, another service answers `401` or `403` to the key of this one, at most every fifteen minutes per process.

| Field | Meaning |
|---|---|
| `notification.kind` | `captioning_job_failed`, `remote_cancel_undelivered` or `service_access_denied` |
| `notification.severity` | `error`, or `warning` for `remote_cancel_undelivered` |
| `notification.details_version` | `1` |
| `notification.details` | `captioning_job_failed`: `job_type`, `captioning_uuid`, `language` for a job of one track, `reason_code` and `attempts`. `remote_cancel_undelivered`: `captioning_uuid`, `transcription_uuid`, `translation_uuid`, `grants`, `rounds`, `attempts`. `service_access_denied`: `service`, `status`, `code`, `job_type` |

```json
{ "uuid": "9a76b421-bd29-4f66-bc8a-821005a36844", "fired_at": "2026-12-11T09:12:44.010Z", "notification": { "kind": "captioning_job_failed", "severity": "error", "details_version": 1, "details": { "job_type": "TRACK_PUBLICATION", "captioning_uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "language": "en", "reason_code": "publication_unavailable", "attempts": 10 } } }
```
