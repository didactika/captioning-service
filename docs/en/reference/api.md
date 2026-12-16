---
title: API
summary: Every endpoint of the HTTP API, with its method, path, scope, what it does, its parameters and its answers, grouped by topic.
order: 20
---

The HTTP API is version 1. Every path starts with `/v1`, except the health routes. The [OpenAPI document](asset:api/openapi.yaml) is the contract, with an example of every body and answer.

## Conventions

| Topic | Rule |
|---|---|
| Credential | `Authorization: Bearer <service key or JWT>` on every route except `/health/live` and `/health/ready`. A request that carries a body has its credential checked before the body is read, and is answered `401` without one. See [Authentication](page:guides/authentication) |
| Bodies | JSON, `content-type: application/json`, at most `BODY_LIMIT_BYTES` (`413` beyond it); any other type is answered `415`. Fields that are not in the contract are refused. An empty body with `content-type: application/json`, as some clients send with `GET` or `DELETE`, is no body |
| Identifiers | Every identifier is a uuid called `uuid`. No internal database identifier is ever returned |
| Names | Fields in snake_case; statuses and enumerations in lower case |
| Times | ISO 8601 in UTC with milliseconds, such as `2026-12-11T09:00:00.100Z`, by the clock of the database for the history |
| Lists | Newest first, paged by `page` and `limit` (decimal digits only) or with an opaque `cursor`, passed back untouched |
| Errors | `application/problem+json` with a stable `code`; see [Errors](page:reference/errors) |
| Limits | `RATE_LIMIT_PER_MINUTE` requests per minute per identity; `429 rate_limited` above it |
| Headers of every answer | `cache-control: no-store`, `x-content-type-options: nosniff`, `referrer-policy: no-referrer`, `content-security-policy: default-src 'none'; frame-ancestors 'none'` |

## Endpoints

| Method | Path | Scope | What it does |
|---|---|---|---|
| `POST` | `/v1/captionings` | `captionings:write` | Ask for the captioning of a file |
| `GET` | `/v1/captionings` | `captionings:read` | List captionings, newest first |
| `GET` | `/v1/captionings/{uuid}` | `captionings:read` | Read a captioning: status, tracks, the requests sent to the other services and its history |
| `DELETE` | `/v1/captionings/{uuid}` | `captionings:write` | Cancel a captioning in progress |
| `POST` | `/v1/captionings/{uuid}/approve` | `captionings:review` | Approve a captioning in `needs_review`: its held tracks are stored |
| `POST` | `/v1/captionings/{uuid}/retranscribe` | `captionings:review` | Send a captioning in `needs_review` back to the transcription |
| `POST` | `/v1/captionings/{uuid}/reject` | `captionings:review` | Reject a captioning in `needs_review`: it fails and nothing is stored |
| `GET` | `/v1/openapi.json`, `/v1/openapi.yaml` | `captionings:read` | The contract of this HTTP API (OpenAPI 3.1) |
| `GET` | `/v1/asyncapi.json`, `/v1/asyncapi.yaml` | `captionings:read` | The contract of the messages of the service (AsyncAPI 3.0) |
| `GET` | `/v1/operations/queue` | `operations:read` | Work waiting and in progress, by job type |
| `GET` | `/v1/operations/metrics` | `operations:read` | Metrics of the last hour, in JSON or the Prometheus text format |
| `GET` | `/health/live` | None | The process is up |
| `GET` | `/health/ready` | None | The process can serve: the database answers |

With `captionings:read_all`, the routes of captionings read the captionings of every requester, also those started by orders or by new files; without it, only the own ones. It never lets a requester cancel the captioning of another (`404`) nor take its `request.uuid` (`409 request_uuid_taken`).

## Captionings

### `POST /v1/captionings`

Ask for the captioning of a file. The body is the same as the order `caption_file`, without its envelope. The captioning is stored and its start queued in one transaction, and `captioning_started` is published.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `request.uuid` | uuid | No | The `uuid` of the captioning; the service creates one when left out |
| `request.reference` | text, up to 200 | No | A text of yours, given back unchanged. No secrets or personal data |
| `request.priority` | `high`, `normal`, `low` | No, `normal` | Which captionings are worked on first |
| `file.uuid` | uuid | Yes | The file in the file manager |
| `source_language` | language code | No | The language of the speech; detected when left out |
| `target_languages` | list of language codes | No | The languages to caption the file into; `DEFAULT_TARGET_LANGUAGES` when left out. Repeated ones count once |
| `force` | boolean | No, `false` | Caption again even when `EXISTING_AUTO_CAPTIONS=keep` and the automatic captions of the file exist |

A language code is two or three letters, with an optional region of two to eight letters or digits after a dash, such as `es` or `pt-br`.

```json
{
  "request": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01", "priority": "high" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "source_language": "es",
  "target_languages": ["en", "pt"]
}
```

| Answer | When |
|---|---|
| `201` with the captioning | Created, in the status `waiting` |
| `200` with the captioning | The `request.uuid` already existed; nothing new is created |
| `400 invalid_request` | The body does not match the contract |
| `409 request_uuid_taken` | Another requester already used the `request.uuid` |
| `409 captioning_in_progress` | The file already has a captioning in progress (`waiting` to `publishing`, or `needs_review`) |
| `409 auto_captions_exist` | `EXISTING_AUTO_CAPTIONS=keep`, the file has automatic captions stored by this service, and `force` is not `true` |
| `422 too_many_languages` | More target languages than `MAX_TARGETS` |

### `GET /v1/captionings`

List captionings, newest first.

| Query parameter | Meaning |
|---|---|
| `page` | The page, from 1, 1 by default; not with `cursor` |
| `limit` | Size of the page, 1 to 200, 50 by default |
| `cursor` | The `pagination.nextCursor` of the previous page; not with `page` |
| `status` | `waiting`, `transcription_requested`, `transcribing`, `transcribed`, `translation_requested`, `translating`, `publishing`, `needs_review`, `completed`, `completed_with_failures`, `failed` or `canceled`. A cancellation that arrived before its captioning is not listed |
| `reference` | Exactly this reference, up to 200 characters |
| `file_uuid` | Only the captionings of this file |

The answer is `200` in HAL, as @didactika/prisma-autoread writes it: `data`, the captionings; `pagination`, with `page`, `limit`, `total`, `totalPages`, `hasNext`, `hasPrev` and, by cursor, `nextCursor`; and `_links`, with `self`, `first`, `last`, `prev` and `next` by page, or `self` and `next` by cursor. An invalid cursor or parameter, or `page` with `cursor`, answers `400 invalid_request`.

### `GET /v1/captionings/{uuid}`

Read one captioning. `200` with the captioning, or `404 not_found` when it does not exist or belongs to another requester. A `uuid` that is not a uuid answers `400 invalid_request`.

### `DELETE /v1/captionings/{uuid}`

Cancel a captioning in progress, the same as the order `cancel_captioning`. Its open tracks are canceled, `captioning_canceled` is published, and the service working on it is told: by `cancel_transcription` or `cancel_translation` when orders go on the bus, or by a `REMOTE_CANCELLATION` job that calls its `DELETE` route with `SERVICES_TRANSPORT=api`. A captioning that has ended stays as it is.

`202` with the captioning after the cancellation, or `404 not_found`.

### `POST /v1/captionings/{uuid}/approve`, `/retranscribe`, `/reject`

Decide about a captioning that waits for a review (`needs_review`). They need `captionings:review`, act on the captioning of any requester and take no body.

| Route | Answer | What happens |
|---|---|---|
| `approve` | `202` with the captioning, `publishing` | Its held tracks are stored; it ends `completed` or `completed_with_failures` as any other |
| `retranscribe` | `202` with the captioning, `waiting` | Its tracks and `review` are discarded; the same captioning starts again with a new read grant and new requests to the transcription and translation services |
| `reject` | `200` with the captioning, `failed` | It fails with `review_rejected`; nothing more is stored |

A captioning that is not in `needs_review`, also one a second decision sent at the same time already moved, answers `409 not_in_review`; one that does not exist `404 not_found`.

### The captioning

| Field | Type | Meaning |
|---|---|---|
| `uuid` | uuid | The captioning |
| `reference` | text or `null` | As asked for |
| `priority` | `high`, `normal`, `low` | As asked for; `normal` for new files |
| `source` | `api`, `order`, `event` | How it started; `event` is a new file of the file manager |
| `status` | see below | Where it is |
| `file.uuid` | uuid | The file |
| `file.library`, `file.name` | `{ provider, external_id }` or `null`, text or `null` | The library, as the file manager names it, and the name of the file, when the service learnt them from `file_available` or the API of the file manager |
| `source_language` | text or `null` | The language of the speech as asked for |
| `language` | text or `null` | The language of the speech as the transcription found it |
| `target_languages` | list | The target languages asked for |
| `transcription.uuid` | uuid or `null` | The `request.uuid` sent to the transcription service |
| `transcription.finished_at` | date-time or `null` | When the whole transcript arrived, by the clock of the database |
| `translation.uuid` | uuid or `null` | The `request.uuid` sent to the translation service |
| `tracks` | list | The tracks, original first, then by language |
| `review` | list | What the transcription and the translations reported for someone to check: `{stage, language, start_ms, end_ms, reason}`, `stage` `transcription` (`reason` `repetition`) or `translation` (`broken`, at the times of the segment it names); empty when nothing was |
| `failure` | object or `null` | `reason_code`, `message`, `retryable`, when it failed |
| `history` | list | `{status, at, reason?}` for every status it went through |
| `created_at` | time | When it was stored |
| `started_at` | time or `null` | When the transcription was first asked for |
| `finished_at` | time or `null` | When it ended |

| `status` | Meaning |
|---|---|
| `waiting` | Until it may be sent to the transcription service |
| `transcribing` | Until the original track is ready, and while it is stored when there is nothing to translate |
| `translating` | Until every translated track has ended |
| `completed` | At least one track stored or kept, or a medium without speech |
| `failed` | It could not be completed |
| `needs_review` | Every text is ready and something was reported to check; it waits for a decision |
| `canceled` | It was canceled, by request or because its file was deleted |

Each track:

| Field | Type | Meaning |
|---|---|---|
| `language` | text | Its language |
| `kind` | `original`, `translated` | The transcript, or a translation |
| `status` | `pending`, `ready`, `storing`, `held`, `stored`, `kept`, `failed`, `canceled` | `kept`: a caption put there by a person was left as it was |
| `key` | text or `null` | Its key in the file manager, once stored or kept |
| `model` | text or `null` | The model or route that produced the text, as the other service named it |
| `sha256` | text or `null` | Fingerprint of the segments the track was written from |
| `failure` | object or `null` | Why it failed |
| `stored_at` | time or `null` | When it was stored or kept |

## Contracts

The service serves its own contracts, so that a client, a gateway or a documentation portal reads them from the deployment it is going to call. They are the files kept in `docs/api` of the repository, in JSON or in YAML.

### `GET /v1/openapi.json` and `GET /v1/openapi.yaml`

`200` with the OpenAPI 3.1 document of this API. Its `servers` is the address of this deployment (`PUBLIC_BASE_URL`), so a tool that loads it calls the service it was read from.

### `GET /v1/asyncapi.json` and `GET /v1/asyncapi.yaml`

`200` with the AsyncAPI 3.0 document: the orders the service takes and the events it publishes.

The four routes ask for the scope `captionings:read`: whoever may read from the service may read its contracts. They answer `404` when the deployment does not carry the documents (`CONTRACTS_DIR`).

## Operations

### `GET /v1/operations/queue`

`200` with `types`: for each job type present, `type`, `pending`, `processing`, `retrying`, `failed` and `oldest_pending_seconds`. The job types are `CAPTIONING_START`, `MEDIA_PROVISION`, `TRANSCRIPTION_POLL`, `TRANSCRIPT_READY`, `TRANSLATION_POLL`, `TRANSLATION_READY`, `TRACK_PUBLICATION`, `REMOTE_CANCELLATION` and `RETENTION_CLEANUP`. See [Operations](page:guides/operations).

### `GET /v1/operations/metrics`

`200` with the figures of the last hour: `messaging` (`window_seconds`, `published`, `consumed`, `retried`, `dead_lettered`, `reconnections`), `queue` (`pending`, `processing`, `failed`) and `service_calls` (per `service`: `total`, `failed`, `average_ms`). With `Accept: text/plain`, the same in the text format of Prometheus.

## Health

| Route | Answer |
|---|---|
| `GET /health/live` | `200 {"status": "ok"}` |
| `GET /health/ready` | `200 {"status": "ok", "checks": {"database": "ok"}}`, or `503 {"status": "unavailable", "checks": {"database": "unavailable"}}` |

Neither needs a credential. Their answers are JSON of their own, not problems.
