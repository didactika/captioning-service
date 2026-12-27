---
title: Review a captioning
summary: What a captioning in needs_review is, how to find the ones waiting, read what the transcription and the translations reported and the held text itself, and approve, transcribe again or reject them.
order: 45
---

The transcription service reports the stretches of a medium it left out of the transcript, such as a few seconds where the speech model kept writing the same word (`repetition`); the translation service reports the segments it could not translate and left empty (`broken`). Neither fails the request for it. This service keeps what they report and, instead of storing captions that may be wrong, holds them until a person decides.

```bash
export CP=https://captioning.example.org
export AUTH="authorization: Bearer svk_review.…"
```

## What you need

| What | Where |
|---|---|
| A key with `captionings:review`, and `captionings:read` with `captionings:read_all` to list every captioning | [Authentication](page:guides/authentication) |
| A captioning in `needs_review` | Step 1 below |

## When a captioning needs a review

| Reported by | Tracks held | Tracks stored at once |
|---|---|---|
| The transcription (`transcript.review`) | The original track and every translation | None |
| A translation (`target.review`) | That translation | The original track and the other translations, as usual |

Once every text is ready and every track that is not held has ended, the captioning moves to `needs_review`:

- nothing more is stored, and its held languages are `held`;
- it has no deadline (`deadline_at: null`, `waiting_on: captioning.review`): the sweeper never times it out, sends anything again or fails it, however long it waits;
- its read grants are revoked; a retranscription asks for new ones;
- `captioning_review_required` is published with the list to check;
- the file keeps it as its captioning in progress: a new request for the file answers `409 captioning_in_progress` until it is decided.

A captioning with nothing reported goes on exactly as before. Messages of older versions of the other services, without `review`, have nothing to review.

## 1. Find the captionings to review

```bash
curl -H "$AUTH" "$CP/v1/captionings?status=needs_review&limit=50"
curl -H "$AUTH" "$CP/v1/captionings?language_status=held&language=en"
```

Listing needs `captionings:read`, and `captionings:read_all` to see those of every requester. Each captioning carries `review`, the transcription first and then each language, each by its start:

```json
"review": [
  { "stage": "transcription", "language": "es", "start_ms": 1833400, "end_ms": 1845100, "reason": "repetition" },
  { "stage": "translation", "language": "en", "start_ms": 1846000, "end_ms": 1849200, "reason": "broken" }
]
```

| Field | Meaning |
|---|---|
| `stage` | `transcription` or `translation` |
| `language` | The language of the speech for the transcription; the target language for a translation |
| `start_ms`, `end_ms` | Where to listen, in milliseconds from the start of the medium. A translation names a segment of the transcript; its times are those of that segment |
| `reason` | `repetition`: words were left out of the transcript there. `broken`: that segment was left without translation |

## 2. Read the held text

The text of every held language is kept, and readable as WebVTT, so that the stretches reported can be read where they are before deciding:

```bash
curl -H "$AUTH" $CP/v1/captionings/3a7d9c21-5e4b-4f8a-9b6c-1d2e3f4a5b6c/languages/es/content
```

```text
WEBVTT

00:30:33.400 --> 00:30:45.100
Y entonces, como decíamos, el tema dos.
```

It needs `captionings:review`, which reads the captioning of any requester, or `captionings:read` for the own captionings (every one with `captionings:read_all`). The answer is `text/vtt`; once the text is no longer kept (the language was stored or failed and no retry needs it), `404 content_not_kept`. `content_kept` in each language of the captioning says which can be read. Compare the times of `review` with the cues of the text: a translation names a segment of the transcript by its times.

Expected result: `200` with the held text as `text/vtt`.

## 3. Decide

Every decision needs `captionings:review`, acts on the captioning of any requester, takes no body and answers the captioning.

| Decision | Call | Answer | What happens next |
|---|---|---|---|
| The stretches are harmless (music, silence, a repeated word) | `POST /v1/captionings/{uuid}/approve` | `202`, `publishing` | The held languages are stored as any other; it ends `completed` |
| The transcription should be done again | `POST /v1/captionings/{uuid}/retranscribe` | `202`, `waiting` | Every language and `review` are discarded; the same captioning, with its uuid, languages and priority, asks the transcription service again with a new request and then the translations, and its languages are written again with the same uuids |
| The held text is not worth storing | `POST /v1/captionings/{uuid}/reject` | `200`, `completed` or `failed` | Each held language fails with `review_rejected` (`caption_failed`); nothing more is stored. The captioning ends `completed` when a language had already been stored (a translation that reported nothing), `failed` with `review_rejected` when none was |

```bash
curl -X POST -H "$AUTH" $CP/v1/captionings/3a7d9c21-5e4b-4f8a-9b6c-1d2e3f4a5b6c/approve
```

Expected result: the status and code of the row you chose, with the captioning.

### Retranscribe in clean mode when a loop comes back

A loop of repeated words (`repetition`) that comes back after a retranscription is usually the speech model writing every hesitation it hears. Send the captioning back with options for the transcription:

```bash
curl -X POST -H "$AUTH" -H "content-type: application/json" \
  -d '{"transcript_mode": "clean", "region_max_seconds": 30}' \
  $CP/v1/captionings/3a7d9c21-5e4b-4f8a-9b6c-1d2e3f4a5b6c/retranscribe
```

| Option | Meaning |
|---|---|
| `transcript_mode` | `verbatim` writes every word as it was said (the default of the transcription service); `clean` leaves out fillers and repetitions |
| `region_max_seconds` | The longest region, in seconds, the medium is cut in: above 0 and up to 600. Shorter regions keep a loop from running long |

Both are optional. They are kept on the captioning (`transcription.mode` and `transcription.region_max_seconds`, and the step `waiting` of its history says which were asked for) and sent with every later transcription of it, by the bus and through the API; an option left out keeps what the captioning had, and no body at all keeps everything as it was. The transcription service checks the bounds of its model: one that cannot honour an option fails the captioning with `transcription_option_unsupported` (see [Errors](page:reference/errors)); ask for the captioning again without it. A value outside the bounds of this service answers `400 invalid_request`.

A language a review rejected cannot be retried (`409 language_not_retryable`); a language that failed for another reason may be, also once the captioning was approved, and a translation retried after the approval is not held again for the transcription that was approved. Only a captioning in `needs_review` takes a decision: any other answers `409 not_in_review`. Two decisions sent at the same time are taken once; the second answers `409`. A retranscription may end in `needs_review` again if the new transcript reports the same stretches; then approving or rejecting it is the way out. `history` keeps every decision, such as `publishing` with `reason: review_approved`.

## The key of a reviewer

A key for a person or a tool that reviews:

```bash
node dist/main.keys.js --id review-desk --scopes captionings:read,captionings:read_all,captionings:review
```

See [Authentication](page:guides/authentication).
