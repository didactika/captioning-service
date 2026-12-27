---
title: Follow a captioning
summary: How to read a captioning and each of its languages, follow its work in the transcription and translation services, list captionings by status, reference, campaign, file or language, page through them and read why one failed.
order: 40
---

Every captioning can be read at any moment through the API, with its status, its languages, its history and the identifiers of the requests it sent to the other services. Use this guide to find out where a captioning is and how it ended. To follow them by events instead, see [Events and orders](page:guides/events-and-orders); to change what happens to them, see [Retry a language](page:guides/retry-a-language) and [Cancel a captioning](page:guides/cancel-a-captioning).

## What you need

| What | Where |
|---|---|
| A key with `captionings:read`, and `captionings:read_all` to see the captionings of other requesters | [Authentication](page:guides/authentication) |
| The `uuid` of the captioning, or a filter to find it | The answer to your request, or the list below |

```bash
export CP=https://captioning.example.org
export AUTH="authorization: Bearer svk_ingest.…"
```

## Read one captioning

1. Read the captioning by its `uuid`:

   ```bash
   curl -H "$AUTH" $CP/v1/captionings/5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11
   ```

2. Check `status`, then `languages` for the outcome of each language.

Expected result: `200` with the captioning. A captioning of another requester answers `404 not_found`, unless the key has `captionings:read_all`.

### Fields of a captioning

| Field | Meaning |
|---|---|
| `uuid` | The captioning: the `request.uuid` given, or one made by the service |
| `reference`, `priority` | As asked for |
| `source` | How it started: `api`, `order`, or `event` for a new file of the file manager |
| `status` | In progress: `waiting`, `transcription_requested`, `transcribing`, `transcribed`, `translation_requested`, `translating`, `publishing`, `needs_review` (waiting for a review, see [Review a captioning](page:guides/review-a-captioning)). Ended: `completed` (at least one language stored or kept), `failed` (none) or `canceled`. See [The flow of a captioning](page:concepts/the-flow-of-a-captioning) |
| `waiting_on` | What it waits for besides its status: `none`, `file_manager.file`, `file_manager.read_grant`, `file_manager.attachment`, `transcription.queue`, `transcription.media`, `translation.queue`, `file_manager.store`, `captioning.job` or `captioning.review` |
| `deadline_at` | When it is given up on unless something moves it first; `null` once it ended. Every sign of progress moves it forward |
| `last_progress_at` | When it last moved or heard of progress from another service |
| `file` | The `uuid` of the file, and its `library` and `name` when the service learnt them from the file manager |
| `source_language` | The language of the speech as asked for |
| `language` | The language of the speech as the transcription found it |
| `target_languages` | The languages asked for |
| `transcription.uuid` | The `request.uuid` sent to the transcription service; `null` before it is asked, and again while a read grant is renewed |
| `transcription.finished_at` | When the whole transcript arrived |
| `transcription.mode`, `transcription.region_max_seconds` | The options a review asked for; `null` when the transcription service uses its own defaults |
| `translation.uuid` | The `request.uuid` sent to the translation service; `null` until it is asked. A language asked for again has its own, in `languages[].translation.uuid` |
| `languages` | One entry per language, described below |
| `review` | The stretches the transcription or a translation reported to check; empty when none ([Review a captioning](page:guides/review-a-captioning)) |
| `failure` | Why it failed: `stage`, `reason_code` (`<stage>_<cause>`), `message` and `retryable`; `null` otherwise |
| `history` | Every status it went through, with `at` by the clock of the database and, when there is one, a `reason` |
| `created_at`, `started_at`, `finished_at` | When it was stored, when its transcription was first asked for, and when it ended |

### Fields of a language

| Field | Meaning |
|---|---|
| `uuid` | Derived from the captioning and the language: the same on every retry and in every event about it |
| `language`, `kind` | Its language, and `original` or `translated` |
| `status` | `pending` (its text is not ready), `ready` (to be stored), `storing` (sent to the file manager by the bus), `held` (waiting for a review), `stored`, `kept`, `failed` or `canceled` |
| `key` | Its key in the file manager, once stored or kept |
| `model` | The model or route the transcription or translation service named, when it named one |
| `sha256` | The fingerprint of the segments it was written from |
| `failure` | Why it failed, with `cause`: `track` when it failed by itself, `captioning` when its captioning failed or was canceled with it open |
| `attempts` | 1, and one more for every retry |
| `translation.uuid` | The request of the translation that produced it; `null` for the original |
| `content_kept` | Whether its text can still be read at `.../content` |
| `history` | Every move of the language, with `at` and, when there is one, a `reason` |
| `stored_at` | When it was stored or kept |

### Read one language

1. Read one language of the captioning:

   ```bash
   curl -H "$AUTH" $CP/v1/captionings/5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11/languages/pt
   ```

   ```json
   {
     "uuid": "49d81100-f337-513f-9392-fa3e11151fb1",
     "language": "pt",
     "kind": "translated",
     "status": "failed",
     "key": null,
     "model": null,
     "sha256": null,
     "failure": { "stage": "translation", "reason_code": "translation_engine_unavailable", "message": "The translation into this language failed.", "retryable": false, "cause": "track" },
     "attempts": 1,
     "translation": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" },
     "content_kept": false,
     "history": [
       { "status": "pending", "at": "2026-12-11T09:02:17.500Z" },
       { "status": "failed", "at": "2026-12-11T09:02:29.000Z", "reason": "translation_engine_unavailable" }
     ],
     "stored_at": null
   }
   ```

The same visibility as the captioning: `404 not_found` for a captioning of another requester (without `captionings:read_all`), or for a language the captioning does not have. Its text, while it is kept, is at `GET .../languages/{language}/content` as WebVTT; once it is not, `404 content_not_kept`.

### Follow the work in the other services

1. Take `transcription.uuid` and `translation.uuid` from the captioning: they are the requests this service sent.
2. Read them in those services, with a key of theirs:

   ```bash
   curl -H "authorization: Bearer <key of the transcription service>" https://transcription.example.org/v1/transcriptions/7e9da412-2210-4f4f-a9aa-9cb56ba79f0c
   curl -H "authorization: Bearer <key of the translation service>" https://translation.example.org/v1/translations/17938d41-e758-4182-820d-b869657cb73d
   ```

Expected result: each service answers with the state of its request. Each of those requests carries the `uuid` of the captioning as its `reference`.

### How often to ask

A captioning of a lesson takes as long as the transcription and the translation of its audio, plus queues. Asking every few seconds is enough. Rather than asking, listen to `captioning_completed`, `captioning_failed` and `captioning_canceled` on the bus, and to `caption_published`, `caption_failed` and `caption_canceled` for each language.

## List captionings

1. Ask for the list with the filters you need:

   ```bash
   curl -H "$AUTH" "$CP/v1/captionings?status=failed&limit=20"
   curl -H "$AUTH" "$CP/v1/captionings?reference=course-2026/unit-01"
   curl -H "$AUTH" "$CP/v1/captionings?file_uuid=0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e"
   curl -H "$AUTH" "$CP/v1/captionings?reference_prefix=campaign:2026-spring:&language_status=failed"
   curl -H "$AUTH" "$CP/v1/captionings?language=pt&language_status=failed"
   ```

2. Follow `_links.next`, or ask for another `page`, until you have what you need.

| Parameter | Meaning |
|---|---|
| `status` | Only captionings in this status |
| `reference` | Only those with exactly this reference |
| `reference_prefix` | Only those whose reference starts with this text, such as the references of one campaign (`campaign:2026-spring:`); `%` and `_` count as themselves |
| `file_uuid` | Only those of this file |
| `language` | Only those that asked for this target language |
| `language_status` | Only those with at least one language in this status, such as `failed` (to retry) or `held` (to review); with `language`, that language in that status |
| `page` | The page, from 1; 1 by default |
| `limit` | Size of the page, 1 to 200; 50 by default |
| `cursor` | The `pagination.nextCursor` of the previous page, to read by cursor instead of by page |

Every filter combines with the others, and each is served by an index, so it stays fast with tens of thousands of captionings. The list is ordered from the newest to the oldest. A key without `captionings:read_all` lists only its own captionings.

Expected result: `200` with `data`, `pagination` and `_links`:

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
      "transcription": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c", "finished_at": null, "mode": null, "region_max_seconds": null },
      "translation": { "uuid": null },
      "languages": [],
      "review": [],
      "failure": null,
      "waiting_on": "none",
      "deadline_at": "2026-12-11T21:00:00.900Z",
      "last_progress_at": "2026-12-11T09:00:00.900Z",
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

## When it fails

A captioning that ends `failed` has `failure.reason_code`; a language that failed alone has its own, and its own `caption_failed`. Every code is `<stage>_<cause>`, with `stage` next to it. The common ones:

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

When no language could be stored the captioning fails with the reason of its strongest language; when some were stored and some failed it ends `completed`, and each failed language keeps its reason in `languages[].failure`.

[Errors](page:reference/errors) lists every code and what to do. To try a failed language again, see [Retry a language](page:guides/retry-a-language); to try a captioning that failed before its text existed, ask for a new captioning of the file with a new `request.uuid`.
