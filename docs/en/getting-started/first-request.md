---
title: First request
summary: From nothing to the captions of one file, asking for the captioning with curl, following it until it ends and finding its tracks in the file manager.
order: 30
---

This page captions one file through the API. It assumes the service runs as described in [Installation](page:getting-started/installation) and is connected to a file manager, a transcription service and a translation service, as in [Connect the three services](page:guides/connect-the-three-services). Every identifier below is invented; use the `uuid` of a real audio or video of your file manager.

## 1. Have a key

You need a service key with the scopes `captionings:read` and `captionings:write`. The key `admin` created during the installation has both. Keep it in a shell variable:

```bash
export CP=http://localhost:3000
export AUTH="authorization: Bearer svk_admin.…"
```

## 2. Ask for the captioning

```bash
curl -H "$AUTH" -H "content-type: application/json" -X POST $CP/v1/captionings -d '{
  "request": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01", "priority": "high" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "source_language": "es",
  "target_languages": ["en", "pt"]
}'
```

| Field | Meaning |
|---|---|
| `request.uuid` | Your identifier for the captioning, which becomes its `uuid`. Optional: the service creates one when it is left out. Sending the same one again creates no new work |
| `request.reference` | A free text of yours, up to 200 characters, given back in every answer and event |
| `request.priority` | `high`, `normal` (the default) or `low`: which captionings the worker takes first |
| `file.uuid` | The file in the file manager. Required |
| `source_language` | The language of the speech. Left out, the transcription service detects it |
| `target_languages` | The languages to translate into. Left out, those of `DEFAULT_TARGET_LANGUAGES` |

The answer is `201 Created` with the captioning, waiting to start:

```json
{
  "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11",
  "reference": "course-2026/unit-01",
  "priority": "high",
  "source": "api",
  "status": "waiting",
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e", "library": null, "name": null },
  "source_language": "es",
  "language": null,
  "target_languages": ["en", "pt"],
  "transcription": { "uuid": null, "finished_at": null, "mode": null, "region_max_seconds": null },
  "translation": { "uuid": null },
  "languages": [],
  "review": [],
  "failure": null,
  "waiting_on": "captioning.job",
  "deadline_at": "2026-12-11T15:00:00.100Z",
  "last_progress_at": "2026-12-11T09:00:00.100Z",
  "history": [{ "status": "waiting", "at": "2026-12-11T09:00:00.100Z" }],
  "created_at": "2026-12-11T09:00:00.100Z",
  "started_at": null,
  "finished_at": null
}
```

## 3. Follow it

```bash
curl -H "$AUTH" $CP/v1/captionings/5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11
```

Ask every few seconds. `status` moves through:

| Status | What is happening |
|---|---|
| `waiting` | The service is about to send it |
| `transcription_requested`, `transcribing`, `transcribed` | In the queue of the transcription service, being transcribed, transcribed. `transcription.uuid` is the request sent to it |
| `translation_requested` | In the queue of the translation service |
| `publishing` | Every text is ready and the tracks are being stored |
| `needs_review` | Something was reported to check; it waits for a person ([Review a captioning](page:guides/review-a-captioning)) |
| `translating` | The original track is written and the translation service translates it. `translation.uuid` is the request sent to it |
| `completed`, `failed`, `canceled` | It has ended |

When it has ended, the answer looks like this:

```json
{
  "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11",
  "reference": "course-2026/unit-01",
  "priority": "high",
  "source": "api",
  "status": "completed",
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e", "library": null, "name": null },
  "source_language": "es",
  "language": "es",
  "target_languages": ["en", "pt"],
  "transcription": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c", "finished_at": "2026-12-11T09:02:17.500Z", "mode": null, "region_max_seconds": null },
  "translation": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" },
  "languages": [
    { "uuid": "ccdbdd72-f0a8-5f11-a318-37b4458403ab", "language": "es", "kind": "original", "status": "stored", "key": "es-auto", "model": "primary", "sha256": "812a1ae9a82f314f31a0a65ff30d265ae94acc2ba73964b1b976e6d6cd0a4acb", "failure": null, "attempts": 1, "translation": { "uuid": null }, "content_kept": false, "history": [{ "status": "ready", "at": "2026-12-11T09:02:17.500Z" }, { "status": "stored", "at": "2026-12-11T09:02:18.300Z" }], "stored_at": "2026-12-11T09:02:18.300Z" },
    { "uuid": "9d9f5ab4-f18f-52f4-a742-78cd51f6261a", "language": "en", "kind": "translated", "status": "stored", "key": "en-auto", "model": "from_romance", "sha256": "91aba74923a6ef5c5c6c4d173cf5ea13d4963a26624b8de4bb006a99bf7bb59e", "failure": null, "attempts": 1, "translation": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" }, "content_kept": false, "history": [{ "status": "pending", "at": "2026-12-11T09:02:17.500Z" }, { "status": "ready", "at": "2026-12-11T09:02:30.900Z" }, { "status": "stored", "at": "2026-12-11T09:02:31.000Z" }], "stored_at": "2026-12-11T09:02:31.000Z" },
    { "uuid": "49d81100-f337-513f-9392-fa3e11151fb1", "language": "pt", "kind": "translated", "status": "kept", "key": "pt-auto", "model": "to_romance", "sha256": "4c15577f5ef2946bc81eed0e0cab522a0a25d6d83a8d693b53cb39a221c7904e", "failure": null, "attempts": 1, "translation": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" }, "content_kept": false, "history": [{ "status": "pending", "at": "2026-12-11T09:02:17.500Z" }, { "status": "ready", "at": "2026-12-11T09:02:30.900Z" }, { "status": "kept", "at": "2026-12-11T09:02:31.400Z" }], "stored_at": "2026-12-11T09:02:31.400Z" }
  ],
  "review": [],
  "failure": null,
  "waiting_on": "none",
  "deadline_at": null,
  "last_progress_at": "2026-12-11T09:02:31.400Z",
  "history": [
    { "status": "waiting", "at": "2026-12-11T09:00:00.100Z" },
    { "status": "transcribing", "at": "2026-12-11T09:00:00.900Z" },
    { "status": "translating", "at": "2026-12-11T09:02:17.800Z" },
    { "status": "completed", "at": "2026-12-11T09:02:31.400Z" }
  ],
  "created_at": "2026-12-11T09:00:00.100Z",
  "started_at": "2026-12-11T09:00:00.900Z",
  "finished_at": "2026-12-11T09:02:31.400Z"
}
```

How to read it:

- `language` is the language of the speech as the transcription found it.
- Each entry of `languages` is one caption track, a record of its own with a `uuid` that stays the same on every retry and a `history` of its moves; a failed one can be asked for again (see [Retry a language](page:guides/retry-a-language)). `stored` means this service stored it; `kept` means a caption put there by a person already had that key and was left as it was.
- `key` is the name of the caption in the file manager.
- `model` is the model or route the other service named for the text; `sha256` is the fingerprint of the segments the track was written from.
- `file.library` and `file.name` are filled when the service read the file from the API of the file manager or from its event `file_available`. A captioning asked for through this API with the file manager reached by the bus, the default, leaves them `null`.

## 4. Find the captions

The tracks are not kept by the captioning service: they are captions of the file in the file manager, with the keys `es-auto`, `en-auto` and `pt-auto` and labels such as `Español (auto)`. Read them from the file manager, for example with its route `GET /v1/files/{uuid}/attachments/caption/en-auto`.

A track looks like this, a WebVTT file with one cue per segment:

```text
WEBVTT

00:00:01.200 --> 00:00:04.380
Bienvenidos a la primera sesión del curso.

00:00:04.600 --> 00:00:08.120
Hoy veremos cómo se organiza el material.
```

## What can go wrong

| Answer or result | Meaning | What to do |
|---|---|---|
| `401 unauthorized` | The key is missing or wrong | Check the `authorization` header |
| `403 insufficient_scope` | The key lacks `captionings:write` or `captionings:read` | Use a key with that scope |
| `400 invalid_request` | The body does not match the contract; `detail` names the field | Correct it |
| `409 captioning_in_progress` | The file already has a captioning in progress | Wait for it to end, or cancel it |
| `409 auto_captions_exist` | `EXISTING_AUTO_CAPTIONS=keep` and the service already stored automatic captions of this file | Send `"force": true` to caption it again |
| `422 too_many_languages` | More target languages than `MAX_TARGETS` (20) | Ask for fewer |
| Stays `waiting` | No worker is running, or the file is not available yet | See [Troubleshooting](page:guides/troubleshooting) |
| Ends `failed` | `failure.reason_code` says why, such as `file_manager_no_audio` or `transcription_media_access_denied` | See [Errors](page:reference/errors) |

## Next

- [Caption a file on demand](page:guides/caption-a-file-on-demand) covers every option of the request.
- [Caption every new medium](page:guides/caption-every-new-medium) turns on automatic captioning.
- [Follow a captioning](page:guides/follow-and-cancel) lists and filters captionings; [Cancel a captioning](page:guides/cancel-a-captioning) stops one.
