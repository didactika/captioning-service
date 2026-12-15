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
| `file-manager.read_grant_issued` | Event | Taken, with `FILE_MANAGER_TRANSPORT=bus` | Answer to `issue_read_grant` |
| `file-manager.read_grant_refused` | Event | Taken, with `bus` | Answer to `issue_read_grant` |
| `file-manager.attachment_stored` | Event | Taken, with `bus` | Answer to `store_attachment` |
| `file-manager.attachment_read` | Event | Taken, with `bus` | Answer to `read_attachment` |
| `file-manager.attachment_read_refused` | Event | Taken, with `bus` | Answer to `read_attachment` |
| `file-manager.attachment_refused` | Event | Taken, with `bus` | Answer to `store_attachment` |
| `transcription.language_detected` | Event | Taken | The language of the speech was found |
| `transcription.transcription_completed` | Event | Taken | The transcript, whole or in parts |
| `transcription.transcription_failed` | Event | Taken | The transcription failed |
| `translation.translation_completed` | Event | Taken | One target language, whole or in parts |
| `translation.translation_failed` | Event | Taken | One target language, or the whole translation, failed |
| `translation.translation_request_completed` | Event | Taken | Every target language has ended |
| `file-manager.issue_read_grant` | Order | Sent, with `FILE_MANAGER_TRANSPORT=bus` | A read grant of the audio is needed |
| `file-manager.read_attachment` | Order | Sent, with `bus` and `EXISTING_MANUAL_CAPTIONS=use` | The caption a person wrote in the language of the speech is needed |
| `file-manager.store_attachment` | Order | Sent, with `bus` | A track is ready to be stored |
| `transcription.transcribe_media` | Order | Sent, with `SERVICES_TRANSPORT` `bus` or `both` | A medium is to be transcribed |
| `transcription.cancel_transcription` | Order | Sent, with `bus` or `both` | A captioning that was transcribing ended or was canceled |
| `translation.translate_content` | Order | Sent, with `bus` or `both` | A transcript is to be translated |
| `translation.cancel_translation` | Order | Sent, with `bus` or `both` | A captioning that was translating ended or was canceled |
| `captioning.captioning_started` | Event | Published | A captioning was created |
| `captioning.caption_published` | Event | Published | A track was stored or kept |
| `captioning.captioning_completed` | Event | Published | Every track has ended |
| `captioning.captioning_failed` | Event | Published | The captioning cannot be completed |
| `captioning.captioning_canceled` | Event | Published | It was canceled |
| `captioning.notification_generated` | Event | Published | A job ran out of attempts |

## Orders taken

### `captioning.caption_file`

Ask for the captioning of a file. The captioning is stored and its start queued; a repeated `request.uuid` creates no new work. An order that cannot start is stored and ends at once in `captioning_failed`: with `too_many_languages`, `captioning_in_progress` when the file already has a captioning in progress, or `auto_captions_exist`.

| Field | Required | Meaning |
|---|---|---|
| `request.uuid` | Yes | The `uuid` of the captioning |
| `request.reference` | No | Up to 200 characters, given back in every event |
| `request.priority` | No | `high`, `normal` (default) or `low` |
| `file.uuid` | Yes | The file in the file manager |
| `source_language` | No | The language of the speech |
| `target_languages` | No | `DEFAULT_TARGET_LANGUAGES` when left out. More than `MAX_TARGETS` ends the captioning in `captioning_failed` with `too_many_languages` |
| `force` | No | Caption again even when `EXISTING_AUTO_CAPTIONS=keep` and the automatic captions of the file exist; without it such an order ends in `captioning_failed` with `auto_captions_exist` |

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

Cancels every captioning of the file in progress, with the reason `file_deleted`.

```json
{ "uuid": "1b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b", "fired_at": "2026-12-11T10:00:00.000Z", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" } }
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
{ "uuid": "6d7e8f9a-0b1c-4d2e-9f3a-4b5c6d7e8f9a", "fired_at": "2026-12-11T09:00:01.000Z", "request": { "uuid": "3a4b5c6d-7e8f-4a9b-8c0d-1e2f3a4b5c6d", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "grant": { "uuid": "7e8f9a0b-1c2d-4e3f-8a4b-5c6d7e8f9a0b", "rendition": "audio", "url": "https://files.example.org/v1/content/l2ObDTyviJdVwMfE7qxNF0KI1PiZWx91X7ZySamEJu8", "expires_at": "2026-12-11T15:00:01.000Z" } }
```

### `file-manager.read_grant_refused`

With `bus`, and only when `requester` is this service's `EVENT_NAMESPACE`. `no_audio` fails the captioning with `no_audio`; a refusal with `retryable: true` asks again one minute later, up to `MEDIA_GRANT_RENEWALS` times; anything else fails it with `file_manager_<reason_code>`.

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

With `bus`. `manual_exists` ends the track as `kept`, because a caption of a person holds the key; any other reason fails the whole captioning with `file_manager_<reason_code>`.

```json
{ "uuid": "0b1c2d3e-4f5a-4b6c-9d7e-8f9a0b1c2d3e", "fired_at": "2026-12-11T09:06:01.000Z", "request": { "uuid": "5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11:es" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "attachment": { "kind": "caption", "key": "es-auto" }, "failure": { "reason_code": "manual_exists", "message": "A caption put there by a person is kept.", "retryable": false } }
```

## Events taken from the transcription service

Matched by `request.uuid`, the `transcription.uuid` of a captioning that is `transcribing`.

### `transcription.language_detected`

Notes the language of the speech in `language`, when none was noted yet.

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

```json
{ "uuid": "f56d97bc-0591-4537-9900-492e0a90eb85", "fired_at": "2026-12-11T09:02:17.520Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c" }, "transcript": { "language": "es", "segment_count": 2, "sha256": "812a1ae9a82f314f31a0a65ff30d265ae94acc2ba73964b1b976e6d6cd0a4acb", "part": { "index": 0, "count": 1 }, "segments": [{ "start_ms": 1200, "end_ms": 4380, "text": "Bienvenidos a la primera sesión del curso." }, { "start_ms": 4600, "end_ms": 8120, "text": "Hoy veremos cómo se organiza el material." }] } }
```

### `transcription.transcription_failed`

`media_access_denied` renews the read grant, up to `MEDIA_GRANT_RENEWALS` times; any other code, or the last renewal, fails the captioning with `transcription_<reason_code>`.

```json
{ "uuid": "f9ed19a0-bdc1-4eb9-8ce7-6583539182ca", "fired_at": "2026-12-11T09:00:07.300Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c" }, "failure": { "reason_code": "media_access_denied", "message": "The address no longer gives access", "retryable": true } }
```

## Events taken from the translation service

Matched by `request.uuid`, the `translation.uuid` of a captioning that is `translating`.

### `translation.translation_completed`

One target language, or one of its ordered parts. When every part has arrived, they are joined, checked against `sha256` and written as the track of that language.

| Field read | Meaning |
|---|---|
| `target.language` | The language |
| `target.content.items[]` | The translated segments |
| `target.sha256`, `target.part` | As for the transcript |
| `target.routes[0].model` | Kept as the `model` of the track |

```json
{ "uuid": "c1e2f6f3-dd7d-4f0f-b0aa-25172d323c81", "fired_at": "2026-12-11T09:02:31.000Z", "request": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" }, "target": { "language": "en", "routes": [{ "source": "es", "model": "opus-mt-es-en", "score": 0.93 }], "item_count": 2, "sha256": "91aba74923a6ef5c5c6c4d173cf5ea13d4963a26624b8de4bb006a99bf7bb59e", "part": { "index": 0, "count": 1 }, "content": { "type": "segments", "items": [{ "start_ms": 1200, "end_ms": 4380, "text": "Welcome to the first session of the course." }, { "start_ms": 4600, "end_ms": 8120, "text": "Let us start with the reading list." }] } } }
```

### `translation.translation_failed`

With `target_language`, fails that track with `translation_<reason_code>`; without it, fails every translated track still pending. The captioning closes if nothing else is open.

```json
{ "uuid": "6264e35b-e764-4dbc-bd1b-386de3e8705a", "fired_at": "2026-12-11T09:02:18.000Z", "request": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" }, "target_language": "it", "failure": { "reason_code": "pair_unsupported", "message": "No route translates es into it.", "retryable": false } }
```

### `translation.translation_request_completed`

Fails the tracks of the languages listed as `failed`, with `translation_<reason_code>`; the languages `done` wait for their results.

```json
{ "uuid": "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", "fired_at": "2026-12-11T09:02:31.400Z", "request": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" }, "status": "completed", "targets": [{ "language": "en", "status": "done" }, { "language": "it", "status": "failed", "reason_code": "pair_unsupported" }] }
```

## Orders sent

### `file-manager.issue_read_grant`

With `FILE_MANAGER_TRANSPORT=bus`. Asks for a read grant of the audio of a file, just before the transcription is asked for.

| Field | Meaning |
|---|---|
| `request.uuid` | A new uuid for each request |
| `request.reference` | The `uuid` of the captioning, given back in the answer |
| `requester` | `EVENT_NAMESPACE` of this service: the answer is sealed for it |
| `file.uuid` | The file |
| `rendition` | The key of a rendition, or `audio` for the lightest rendition with audio |
| `expires_in_seconds` | `MEDIA_GRANT_SECONDS` |

```json
{ "uuid": "2f1e0d9c-8b7a-4c6d-9e5f-1a2b3c4d5e6f", "fired_at": "2026-12-11T09:00:00.500Z", "request": { "uuid": "3a4b5c6d-7e8f-4a9b-8c0d-1e2f3a4b5c6d", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "rendition": "audio", "expires_in_seconds": 21600 }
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
| `media.url` | The address of the grant, sealed (`sealed:v1:…`) for the transcription service when `EVENT_RECIPIENT_KEYS_FILE` has its key |
| `options.languages` | The language of the speech when known, or an empty list to detect it |

```json
{ "uuid": "6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f", "fired_at": "2026-12-11T09:00:00.900Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "priority": "high" }, "media": { "url": "https://files.example.org/v1/content/l2ObDTyviJdVwMfE7qxNF0KI1PiZWx91X7ZySamEJu8" }, "options": { "languages": ["es"] } }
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

```json
{ "uuid": "29a09220-05f3-44a7-97a3-742f71698fd9", "fired_at": "2026-12-11T09:02:17.800Z", "request": { "uuid": "17938d41-e758-4182-820d-b869657cb73d", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "priority": "high" }, "source_language": "es", "target_languages": ["en", "pt"], "content": { "type": "segments", "items": [{ "start_ms": 1200, "end_ms": 4380, "text": "Bienvenidos a la primera sesión del curso." }] } }
```

### `translation.cancel_translation`

With `bus` or `both`, when a captioning that is `translating` fails or is canceled before the translation ended. With `api`, a canceled captioning calls `DELETE /v1/translations/{uuid}` instead, through the job `REMOTE_CANCELLATION`.

```json
{ "uuid": "7638f595-8d85-483f-a109-8b2f33fc3652", "fired_at": "2026-12-11T09:03:10.000Z", "request": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" } }
```

## Events published

Every event names its captioning with `captioning.uuid` and, when it has one, `captioning.reference`, and its file with `file.uuid`.

### `captioning.captioning_started`

A captioning was created. `targets` are the target languages as asked for.

```json
{ "uuid": "6523de1d-ec46-4049-9547-3da874e4b5b6", "fired_at": "2026-12-11T09:00:00.100Z", "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "targets": ["en", "pt"] }
```

### `captioning.caption_published`

A track was stored in the file manager (`status: stored`), or a caption put there by a person was kept (`status: kept`).

| Field | Meaning |
|---|---|
| `track.language` | Its language |
| `track.kind` | `original` or `translated` |
| `track.key` | Its key in the file manager |
| `track.status` | `stored` or `kept` |

```json
{ "uuid": "4274bb94-f10d-4e8c-92ee-a19237b9f696", "fired_at": "2026-12-11T09:02:18.300Z", "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "track": { "language": "es", "kind": "original", "key": "es-auto", "status": "stored" } }
```

### `captioning.captioning_completed`

Every track has ended, at least one stored or kept, or the medium had no speech.

| Field | Meaning |
|---|---|
| `language` | The language of the speech; `null` when the medium has none |
| `tracks[]` | `language`, `kind`, `status` (`stored`, `kept` or `failed`), `key` when it has one, `reason_code` when it failed |

```json
{ "uuid": "9cdf740d-cfa6-42d6-a83d-f07e938b60c6", "fired_at": "2026-12-11T09:02:31.400Z", "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "language": "es", "tracks": [{ "language": "es", "kind": "original", "status": "stored", "key": "es-auto" }, { "language": "en", "kind": "translated", "status": "stored", "key": "en-auto" }, { "language": "it", "kind": "translated", "status": "failed", "reason_code": "translation_pair_unsupported" }] }
```

### `captioning.captioning_failed`

The captioning cannot be completed. `failure` has `reason_code`, `message` and `retryable`; see [Errors](page:reference/errors).

```json
{ "uuid": "3e4f5a6b-7c8d-4e9f-8a0b-1c2d3e4f5a6b", "fired_at": "2026-12-11T09:00:01.000Z", "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "failure": { "reason_code": "no_audio", "message": "No rendition of the file has audio.", "retryable": false } }
```

### `captioning.captioning_canceled`

The captioning was canceled, by request or because its file was deleted.

```json
{ "uuid": "7a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d", "fired_at": "2026-12-11T09:03:10.000Z", "captioning": { "uuid": "ec786b8e-9100-44af-aea7-63057c93d17b" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" } }
```

### `captioning.notification_generated`

A job ran out of attempts. It failed its track or its captioning, except a `REMOTE_CANCELLATION`, whose captioning was already canceled. Meant for operators.

| Field | Meaning |
|---|---|
| `notification.kind` | `captioning_job_failed` |
| `notification.severity` | `error` |
| `notification.details_version` | `1` |
| `notification.details` | `job_type`, `captioning_uuid`, `language` for a job of one track, `reason_code` and `attempts` |

```json
{ "uuid": "9a76b421-bd29-4f66-bc8a-821005a36844", "fired_at": "2026-12-11T09:12:44.010Z", "notification": { "kind": "captioning_job_failed", "severity": "error", "details_version": 1, "details": { "job_type": "TRACK_PUBLICATION", "captioning_uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "language": "en", "reason_code": "file_manager_unavailable", "attempts": 10 } } }
```
