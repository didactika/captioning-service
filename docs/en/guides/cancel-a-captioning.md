---
title: Cancel a captioning
summary: How to cancel a captioning in progress through the API, what the cancellation does and the other ways a captioning is canceled.
order: 43
---

Cancel a captioning you no longer want, so that no more work is done for it. Languages already stored stay in the file manager.

## What you need

| What | Where |
|---|---|
| A key with `captionings:write` | [Authentication](page:guides/authentication) |
| The `uuid` of a captioning of yours that has not ended | [Follow a captioning](page:guides/follow-and-cancel) |

```bash
export CP=https://captioning.example.org
export AUTH="authorization: Bearer svk_ingest.…"
```

## Cancel through the API

1. Send the cancellation:

   ```bash
   curl -H "$AUTH" -X DELETE $CP/v1/captionings/ec786b8e-9100-44af-aea7-63057c93d17b
   ```

The captioning must be one of yours, whatever your scopes: `captionings:read_all` lets you read the captionings of others, not cancel them (`404`). A captioning started by an order or by a new file is canceled with the order `cancel_captioning`.

Expected result: `202 Accepted` with the captioning after the cancellation:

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
  "transcription": { "uuid": "1c6f4776-ed01-478a-a626-1cf7ecc1cb8c", "finished_at": null, "mode": null, "region_max_seconds": null },
  "translation": { "uuid": null },
  "languages": [],
  "review": [],
  "failure": null,
  "waiting_on": "none",
  "deadline_at": null,
  "last_progress_at": "2026-12-11T09:03:10.000Z",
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

### What a cancellation does

In one transaction:

- the captioning moves to `canceled`, with `finished_at`;
- its languages still `pending`, `ready`, `storing` or `held` move to `canceled`, each with `caption_canceled`; languages already stored stay in the file manager;
- the parts of results it held are deleted;
- `captioning_canceled` is published;
- the service working on it is told: with `SERVICES_TRANSPORT` `bus` or `both`, `cancel_transcription` is sent while it was transcribing, or `cancel_translation` while it was translating; with `api`, a `REMOTE_CANCELLATION` job is queued, which calls `DELETE /v1/transcriptions/{uuid}` or `DELETE /v1/translations/{uuid}` on that service. A result that still arrives is discarded.

A captioning that has already ended stays as it is, and the answer is still `202` with the captioning unchanged.

### Other ways to cancel

| Way | Effect |
|---|---|
| The order `cancel_captioning` on the bus | The same as the API, for any captioning in progress: one asked through the API, by an order or by a new file. If it arrives before the order `caption_file` it cancels, the service stores a canceled captioning with that `uuid`, without publishing anything, and the later order creates no work |
| The file manager deletes the file (`file_deleted`) | Every captioning of the file in progress is canceled, with the reason `file_deleted` |
