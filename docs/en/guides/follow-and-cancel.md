---
title: Follow and cancel
summary: How to follow a captioning and each of its tracks, follow its work in the transcription and translation services, list captionings by status, reference or file, page through them, and cancel a captioning.
order: 40
---

Every captioning can be read at any moment through the API, with its status, its tracks, its history and the identifiers of the requests it sent to the other services. This guide reads, lists and cancels captionings. To follow them by events instead, see [Events and orders](page:guides/events-and-orders).

```bash
export CP=https://captioning.example.org
export AUTH="authorization: Bearer svk_ingest.…"
```

## Read one captioning

```bash
curl -H "$AUTH" $CP/v1/captionings/5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11
```

It needs `captionings:read`. A captioning of another requester answers `404 not_found`, unless the key has `captionings:read_all`.

| Field | Meaning |
|---|---|
| `uuid` | The captioning: the `request.uuid` given, or one made by the service |
| `reference`, `priority` | As asked for |
| `source` | How it started: `api`, `order`, or `event` for a new file of the file manager |
| `status` | In progress: `waiting`, `transcription_requested`, `transcribing`, `transcribed`, `translation_requested`, `translating`, `publishing`, `needs_review` (waiting for a review, see [Review a captioning](page:guides/review-a-captioning)). Ended: `completed`, `completed_with_failures`, `failed` or `canceled`. See [The flow of a captioning](page:concepts/the-flow-of-a-captioning) |
| `waiting_on` | What it waits for besides its status: `none`, `file_manager.read_grant`, `file_manager.attachment`, `transcription.queue`, `transcription.media`, `translation.queue`, `file_manager.store` or `captioning.job` |
| `deadline_at` | When it is given up on unless something moves it first; `null` once it ended. Every sign of progress moves it forward |
| `last_progress_at` | When it last moved or heard of progress from another service |
| `file` | The `uuid` of the file, and its `library` and `name` when the service learnt them from the file manager |
| `source_language` | The language of the speech as asked for |
| `language` | The language of the speech as the transcription found it |
| `target_languages` | The languages asked for |
| `transcription.uuid` | The `request.uuid` sent to the transcription service; `null` before it is asked, and again while a read grant is renewed |
| `translation.uuid` | The `request.uuid` sent to the translation service; `null` until it is asked |
| `tracks` | One entry per track, described below |
| `failure` | Why it failed: `stage`, `reason_code` (`<stage>_<cause>`), `message` and `retryable`; `null` otherwise |
| `history` | Every status it went through, with `at` by the clock of the database and, when there is one, a `reason` |
| `created_at`, `started_at`, `finished_at` | When it was stored, when its transcription was first asked for, and when it ended |

Each track:

| Field | Meaning |
|---|---|
| `language`, `kind` | Its language, and `original` or `translated` |
| `status` | `pending` (its text is not ready), `ready` (to be stored), `storing` (sent to the file manager by the bus), `held` (waiting for a review), `stored`, `kept`, `failed` or `canceled` |
| `key` | Its key in the file manager, once stored or kept |
| `model` | The model or route the transcription or translation service named, when it named one |
| `sha256` | The fingerprint of the segments it was written from |
| `failure` | Why it failed, with `cause`: `track` when it failed by itself, `captioning` when its captioning failed or was canceled with it open |
| `stored_at` | When it was stored or kept |

### Follow the work in the other services

`transcription.uuid` and `translation.uuid` are the requests this service sent. Read them in those services, with a key of theirs, to see how far the work is:

```bash
curl -H "authorization: Bearer <key of the transcription service>" https://transcription.example.org/v1/transcriptions/7e9da412-2210-4f4f-a9aa-9cb56ba79f0c
curl -H "authorization: Bearer <key of the translation service>" https://translation.example.org/v1/translations/17938d41-e758-4182-820d-b869657cb73d
```

Each of those requests carries the `uuid` of the captioning as its `reference`.

### How often to ask

A captioning of a lesson takes as long as the transcription and the translation of its audio, plus queues. Asking every few seconds is enough. Rather than asking, listen to `captioning_completed`, `captioning_failed` and `captioning_canceled` on the bus.

## List captionings

```bash
curl -H "$AUTH" "$CP/v1/captionings?status=failed&limit=20"
curl -H "$AUTH" "$CP/v1/captionings?reference=course-2026/unit-01"
curl -H "$AUTH" "$CP/v1/captionings?file_uuid=0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e"
```

| Parameter | Meaning |
|---|---|
| `status` | Only captionings in this status |
| `reference` | Only those with exactly this reference |
| `file_uuid` | Only those of this file |
| `page` | The page, from 1; 1 by default |
| `limit` | Size of the page, 1 to 200; 50 by default |
| `cursor` | The `pagination.nextCursor` of the previous page, to read by cursor instead of by page |

The list is ordered from the newest to the oldest. A key without `captionings:read_all` lists only its own captionings.

```json
{
  "data": [
    {
      "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11",
      "reference": null,
      "priority": "normal",
      "source": "event",
      "status": "transcribing",
      "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e", "library": { "provider": "local", "external_id": "media" }, "name": "Lesson 01" },
      "source_language": null,
      "language": null,
      "target_languages": ["en", "fr"],
      "transcription": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c" },
      "translation": { "uuid": null },
      "tracks": [],
      "failure": null,
      "history": [
        { "status": "waiting", "at": "2026-12-11T09:00:00.100Z" },
        { "status": "transcribing", "at": "2026-12-11T09:00:00.900Z" }
      ],
      "created_at": "2026-12-11T09:00:00.100Z",
      "started_at": "2026-12-11T09:00:00.900Z",
      "finished_at": null
    }
  ],
  "pagination": { "page": 1, "limit": 50, "total": 1, "totalPages": 1, "hasNext": false, "hasPrev": false },
  "_links": {
    "self": { "href": "https://captioning.example.org/v1/captionings?status=transcribing&page=1&limit=50" },
    "first": { "href": "https://captioning.example.org/v1/captionings?status=transcribing&page=1&limit=50" },
    "last": { "href": "https://captioning.example.org/v1/captionings?status=transcribing&page=1&limit=50" }
  }
}
```

### Page through

The answer is HAL, as @didactika/prisma-autoread writes it: `data`, `pagination` (`page`, `limit`, `total`, `totalPages`, `hasNext`, `hasPrev`) and `_links`. Follow `_links.next` until it is gone, or ask for any page with `page`; the links keep the filters.

To read a list that keeps growing without skipping or repeating captionings, read it by cursor: send `cursor` instead of `page`, and the answer carries `pagination.nextCursor` and a `next` link until the last page. A cursor is a position, not a page number: captionings created while you page do not shift the pages. A cursor not written by the service answers `400 invalid_request` with `cursor is not valid.`, and `page` with `cursor` answers `400` too.

## Cancel

```bash
curl -H "$AUTH" -X DELETE $CP/v1/captionings/5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11
```

It needs `captionings:write`, and the captioning must be one of yours, whatever your scopes: `captionings:read_all` lets you read the captionings of others, not cancel them (`404`). A captioning started by an order or by a new file is canceled with the order `cancel_captioning`. The answer is `202 Accepted` with the captioning after the cancellation:

```json
{
  "uuid": "ec786b8e-9100-44af-aea7-63057c93d17b",
  "reference": null,
  "priority": "normal",
  "source": "api",
  "status": "canceled",
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e", "library": { "provider": "local", "external_id": "media" }, "name": "Lesson 02" },
  "source_language": null,
  "language": null,
  "target_languages": ["en"],
  "transcription": { "uuid": "1c6f4776-ed01-478a-a626-1cf7ecc1cb8c" },
  "translation": { "uuid": null },
  "tracks": [],
  "failure": null,
  "history": [
    { "status": "waiting", "at": "2026-12-11T09:02:00.000Z" },
    { "status": "transcribing", "at": "2026-12-11T09:02:00.500Z" },
    { "status": "canceled", "at": "2026-12-11T09:03:10.000Z", "reason": "canceled" }
  ],
  "created_at": "2026-12-11T09:02:00.000Z",
  "started_at": "2026-12-11T09:02:00.500Z",
  "finished_at": "2026-12-11T09:03:10.000Z"
}
```

What the cancellation does, in one transaction:

- the captioning moves to `canceled`, with `finished_at`;
- its tracks still `pending` or `ready` move to `canceled`; tracks already stored stay in the file manager;
- the parts of results it held are deleted;
- `captioning_canceled` is published;
- the service working on it is told: with `SERVICES_TRANSPORT` `bus` or `both`, `cancel_transcription` is sent while it was transcribing, or `cancel_translation` while it was translating; with `api`, a `REMOTE_CANCELLATION` job is queued, which calls `DELETE /v1/transcriptions/{uuid}` or `DELETE /v1/translations/{uuid}` on that service. A result that still arrives is discarded.

A captioning that has already ended stays as it is, and the answer is still `202` with the captioning unchanged.

### Other ways to cancel

| Way | Effect |
|---|---|
| The order `cancel_captioning` on the bus | The same as the API. If it arrives before the order `caption_file` it cancels, the service stores a canceled captioning with that `uuid`, without publishing anything, and the later order creates no work |
| The file manager deletes the file (`file_deleted`) | Every captioning of the file in progress is canceled, with the reason `file_deleted` |

## When it fails

A captioning that ends `failed` has `failure.reason_code`; a track that failed alone has its own. The common ones:

Every code is `<stage>_<cause>`, with `stage` next to it. The common ones:

| Code | What happened |
|---|---|
| `file_manager_no_audio` | No rendition of the file has audio |
| `file_manager_not_found` | The file does not exist in the file manager |
| `transcription_<code>` | The transcription failed with that code, such as `transcription_media_access_denied` after every renewal of the read grant |
| `<stage>_timeout` | Nothing moved the captioning before the deadline of its stage, even after its order was sent again |
| `translation_<code>` | On a track: the translation into that language failed, such as `translation_pair_unsupported` or `translation_not_reported` |
| `transcription_result_mismatch` | The parts of the transcript did not match its fingerprint |
| `request_auto_captions_exist` | An order without `force` for a file whose automatic captions are kept |
| `request_captioning_in_progress` | An order for a file that already had a captioning in progress |
| `request_too_many_languages` | An order with more target languages than `MAX_TARGETS` |
| `*_retries_exhausted`, `*_unavailable` | A job or another service did not get through after `WORKER_MAX_ATTEMPTS` attempts; operators get `notification_generated` |

When no track could be stored the captioning fails with the reason of its strongest track; when some were stored and some failed it ends `completed_with_failures`.

[Errors](page:reference/errors) lists every code and what to do. To try again, ask for a new captioning of the file with a new `request.uuid`.
