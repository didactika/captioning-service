---
title: Retry a failed language
summary: How to ask again for one language of a captioning that failed, without asking for the whole captioning, and what each refusal means.
order: 42
---

A language that failed (`status: failed`) is asked for again on its own, without asking for the whole captioning. Use this guide once the cause of the failure is fixed.

## What you need

| What | Where |
|---|---|
| A key with `captionings:write`, and `captionings:read` to find the failed languages | [Authentication](page:guides/authentication) |
| A captioning of yours, with a language in `failed` | [Follow a captioning](page:guides/follow-and-cancel) |

```bash
export CP=https://captioning.example.org
export AUTH="authorization: Bearer svk_ingest.…"
```

## Retry

1. Find the captionings with a failed language, for example those of one campaign:

   ```bash
   curl -H "$AUTH" "$CP/v1/captionings?reference_prefix=campaign:2026-spring:&language_status=failed&limit=200"
   ```

2. Read `failure.reason_code` of the language and fix the cause; see [Errors](page:reference/errors).

3. Ask for the language again:

   ```bash
   curl -H "$AUTH" -X POST $CP/v1/captionings/5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11/languages/pt/retry
   ```

It needs `captionings:write`, and the captioning must be one of yours, as for a cancellation.

4. Read the captioning until it ends again; see [Follow a captioning](page:guides/follow-and-cancel).

Expected result: `202` with the captioning, and then:

- a translation is translated again from the text of the speech, with a new `translation.uuid` that counts the attempts;
- the original is stored again, when its store failed;
- the language moves back to `pending` (or `ready`), with `attempts` one higher and `retry_requested` in its history;
- a captioning that had ended moves back to `translation_requested` or `publishing`, with `reopened: language pt retried` in its history, and ends again once its languages end, with a new `captioning_completed` or `captioning_failed`: take the last one as the outcome.

The text of the speech is kept for as long as a language is failed, and forgotten with the captioning, `RETENTION_REQUEST_DAYS` after it ended; see [Tracks and languages](page:concepts/tracks-and-languages).

## Refusals

| Answer | Why |
|---|---|
| `409 language_not_failed` | The language is not failed; also the second of two retries sent at once, which translate once |
| `409 language_not_retryable` | A review rejected it, the text of the speech is no longer kept, or the transcription failed and there is no text at all: ask for the captioning of the file again |
| `409 captioning_in_progress` | The file has another captioning in progress; wait for it to end |
| `404 not_found` | The captioning is not yours, or has no such language |
