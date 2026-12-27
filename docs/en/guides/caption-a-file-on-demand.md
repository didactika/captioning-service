---
title: Caption a file on demand
summary: How to ask for the captions of one file through the API or the order caption_file, every field of the request, the answers you can get and what happens next.
order: 20
---

Ask for a captioning when you want the captions of one file now: a file uploaded before automatic captioning was on, a file to caption into other languages, or every file when `AUTO_CAPTION=false`. This guide uses the API; the same body works as the order `caption_file` on the bus, described at the end.

## What you need

| What | Where |
|---|---|
| A key with `captionings:write` | [Authentication](page:guides/authentication). Add `captionings:read` to follow the captioning |
| The `uuid` of the file in the file manager | The file manager. Any audio or video with a rendition that has audio |
| The service connected to the other three | [Connect the three services](page:guides/connect-the-three-services) |

```bash
export CP=https://captioning.example.org
export AUTH="authorization: Bearer svk_ingest.…"
```

## Ask with the default languages

1. Send the smallest request, which names only the file:

   ```bash
   curl -H "$AUTH" -H "content-type: application/json" -X POST $CP/v1/captionings \
     -d '{ "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" } }'
   ```

2. Keep the `uuid` of the answer to follow the captioning.

Expected result: `201 Created` with the captioning in the status `waiting`. The service creates a `uuid` for the captioning, has the language of the speech detected and captions the file into `DEFAULT_TARGET_LANGUAGES`.

## Ask with every option

```bash
curl -H "$AUTH" -H "content-type: application/json" -X POST $CP/v1/captionings -d '{
  "request": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01", "priority": "high" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "source_language": "es",
  "target_languages": ["en", "pt"],
  "force": false
}'
```

| Field | Required | Default | Meaning |
|---|---|---|---|
| `request.uuid` | No | A new uuid | The `uuid` of the captioning. Choose it yourself to make the request safe to repeat: the same `request.uuid` never creates a second captioning |
| `request.reference` | No | None | A free text of yours, up to 200 characters, given back in every answer and event and sent to the other services inside their requests. No secrets or personal data |
| `request.priority` | No | `normal` | `high`, `normal` or `low`. Jobs of captionings of higher priority are taken first, and the priority is passed to the transcription and translation services |
| `file.uuid` | Yes | | The file in the file manager |
| `source_language` | No | Detected | The language of the speech, such as `es`. When given, the transcription service transcribes in it instead of detecting it |
| `target_languages` | No | `DEFAULT_TARGET_LANGUAGES` | The languages to caption the file into. Repeated ones count once; the language of the speech gets the original track and no translated one |
| `force` | No | `false` | Caption the file again even when `EXISTING_AUTO_CAPTIONS=keep` and its automatic captions exist. A caption of a person is never replaced |

Any other field is refused with `400 invalid_request`. Language codes are two or three letters with an optional region, such as `pt-br`.

## The answer

| Status | Meaning |
|---|---|
| `201 Created` | A new captioning, in the status `waiting` |
| `200 OK` | The `request.uuid` already existed: the captioning as it is now. Nothing new was created, even if the rest of the body differs |
| `400 invalid_request` | The body does not match the contract; `detail` names the first problem, such as `file.uuid: Invalid UUID` |
| `409 request_uuid_taken` | Another requester already used this `request.uuid`, or it belonged to a captioning that retention removed |
| `409 captioning_in_progress` | The file already has a captioning in progress (`waiting` to `publishing`, or `needs_review`); wait for it to end, or cancel it |
| `409 auto_captions_exist` | `EXISTING_AUTO_CAPTIONS=keep` and this service already stored automatic captions of the file; send `"force": true` to caption it again |
| `422 too_many_languages` | More target languages than `MAX_TARGETS` (20), counted after removing repeated ones; also when they come from `DEFAULT_TARGET_LANGUAGES` |

The body of `201` and `200` is the captioning:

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

The captioning is stored and its start queued in one transaction, and `captioning_started` is published. Nothing is checked against the file manager at this point: a file that does not exist, or has no audio, makes the captioning fail later, with `file_manager_not_found` (or `file_manager_<code>` on the bus) or `file_manager_no_audio`.

## What happens next

1. The worker asks for the transcription at once: `transcription_requested`; the transcription service gives it a turn and asks for the medium (`media_requested`), which gets a read grant of one hour; then `transcribing`.
2. The transcript becomes the original track; the other languages are asked of the translation service: `translating`.
3. Each track is stored in the file manager as it becomes ready.
4. The captioning ends `completed` when every language ended and at least one was stored or kept, `failed` when none was; each language keeps its own outcome, and a failed one may be retried on its own (see [Retry a language](page:guides/retry-a-language)). When the transcription or a translation reported stretches to check, it waits in `needs_review` until a person decides: see [Review a captioning](page:guides/review-a-captioning).

[Follow a captioning](page:guides/follow-and-cancel) shows how to follow it; [The flow of a captioning](page:concepts/the-flow-of-a-captioning) explains each step.

## Caption a file again

A file can be captioned again, for example into new languages. With `EXISTING_AUTO_CAPTIONS=replace`, the default, ask as usual: the new automatic tracks replace the automatic captions with the same keys. With `keep`, add `"force": true`:

```json
{ "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "force": true }
```

Use a new `request.uuid`, or leave it out: repeating the one of an earlier captioning answers that earlier captioning.

A file never has two captionings in progress: while one is in progress (`waiting` to `publishing`, or `needs_review`), a new request answers `409 captioning_in_progress`, with or without `force`. Wait for it to end, or cancel it, before asking again.

## Ask by an order instead

The same request can be published on the bus as the order `caption_file`, with the routing key `captioning.caption_file` and the envelope `uuid` and `fired_at`:

```json
{
  "uuid": "834247f9-d5d8-483b-91c1-190e8b100840",
  "fired_at": "2026-12-11T09:00:00.000Z",
  "request": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01", "priority": "high" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "source_language": "es",
  "target_languages": ["en", "pt"]
}
```

The differences with the API:

- `request.uuid` is required: it is how you recognise the events that answer your order.
- What the API refuses with a problem is stored and ends at once in `captioning_failed`, because you are waiting for an event: `too_many_languages` for more languages than `MAX_TARGETS`, `captioning_in_progress` when the file already has a captioning in progress, and `auto_captions_exist` with `EXISTING_AUTO_CAPTIONS=keep` and no `force`.
- The captioning belongs to the identity `order`; through the API it can be read only with `captionings:read_all`.

[Events and orders](page:guides/events-and-orders) covers the orders and the events that answer them.
