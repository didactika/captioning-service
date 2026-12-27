---
title: Transports
summary: How the service reaches the file manager, transcription and translation services, by orders and events on the bus, through their HTTP APIs with polling, or both, what each choice needs and when to use it.
order: 30
---

A *transport* is the way this service talks to another service. There are two: *orders and events* on the RabbitMQ message bus, or calls to the HTTP API of the other service. Two variables choose them:

| Variable | Applies to | Values | Default |
|---|---|---|---|
| `SERVICES_TRANSPORT` | The transcription and translation services | `bus`, `api`, `both` | `bus` |
| `FILE_MANAGER_TRANSPORT` | The file manager | `bus`, `api` | `bus` |

Whatever the transports, the events `file_available` and `file_deleted` of the file manager always arrive by the bus, and so do the orders `caption_file` and `cancel_captioning` of this service. Only the `worker` calls the APIs of the other services.

## Transcription and translation: `SERVICES_TRANSPORT`

### `bus`

The worker writes the orders `transcribe_media`, `provide_media` (the address of the medium, when the transcription service asks for it), `translate_content`, `cancel_transcription` and `cancel_translation` to the outbox, and the `publisher` sends them on the exchange with the routing keys `<TRANSCRIPTION_EVENT_NAMESPACE>.<name>` and `<TRANSLATION_EVENT_NAMESPACE>.<name>`. The answers (`media_requested`, `transcription_started`, `language_detected`, `transcription_completed`, `transcription_failed`, `transcription_canceled`, `translation_started`, `translation_completed`, `translation_failed`, `translation_request_completed`, `translation_canceled`) arrive as events, which the `subscriber` keeps and turns into jobs.

| Needs | Does not need |
|---|---|
| The same broker and exchange as the other two services; `EVENTS_ENABLED=true`; the `publisher` and the `subscriber` running | Their addresses or keys |

- Results arrive as soon as they exist, with no polling.
- Large results arrive in ordered parts, which this service joins and checks against their fingerprint.
- A cancellation tells the other services, which stop their work.
- An answer that is lost leaves the captioning where it is until the deadline of its stage, which sends the order again once and then fails it.

Use it when the four services share a broker you trust. It is the default.

### `api`

The worker calls `POST /v1/transcriptions` and `POST /v1/translations` with the same bodies as the orders, and queues a poll. Every `POLL_INTERVAL_MS` (15 seconds by default, plus up to half of it at random) the poll reads the status of the request (`GET /v1/transcriptions/{uuid}`, `GET /v1/translations/{uuid}`) and, when there is a result, reads it (`GET /v1/transcriptions/{uuid}/result`, `GET /v1/translations/{uuid}/targets/{language}/result`). It hands what it reads to the same code that handles the events, so the outcome is the same. A poll that finds the work unfinished comes back later without spending an attempt.

| Needs | Does not need |
|---|---|
| `TRANSCRIPTION_URL`, `TRANSLATION_URL` and a key for each (`TRANSCRIPTION_KEY_FILE` with `transcriptions:read` and `transcriptions:write`, `TRANSLATION_KEY_FILE` with `translations:read` and `translations:write`) | Orders or events of those two services on the bus |

- Each poll is a call; results are read whole, in one answer.
- A canceled or failed captioning queues a `REMOTE_CANCELLATION` job, which calls `DELETE /v1/transcriptions/{uuid}` or `DELETE /v1/translations/{uuid}` on the service working on it. A request that service no longer knows counts as canceled.
- Calls are written to `operations.service_call`, so their count, failures and average time appear in the metrics.

Use it when there is no shared bus with those services, or when one of them does not take orders.

With `api` or `both`, the worker does not start without `TRANSCRIPTION_URL` and `TRANSLATION_URL`. Their keys are read only with `api` or `both`.

### `both`

The worker sends the orders on the bus, as with `bus`, and also queues a poll that first runs `POLL_FALLBACK_MS` later (ten minutes by default). If the events arrived meanwhile and the captioning moved on, the poll ends at once. If it is still waiting, the poll reads the API every `POLL_INTERVAL_MS` until the work ends, as with `api`.

| Needs |
|---|
| Everything `bus` needs, plus the addresses and keys `api` needs |

- An answer that is lost on the bus is recovered from the API.
- A cancellation sends the cancel orders, as with `bus`.
- A long transcription or translation is polled once its first `POLL_FALLBACK_MS` have passed, even if its events would have come.

Use it when the bus is shared but you want a lost answer recovered before the deadline of the stage.

### Choosing

| | `bus` | `api` | `both` |
|---|---|---|---|
| Asks for the work by | Order | HTTP call | Order |
| Reads the result by | Events | Polling every `POLL_INTERVAL_MS` | Events, then polling after `POLL_FALLBACK_MS` |
| Keys of the other services | No | Yes | Yes |
| Shared broker with them | Yes | No | Yes |
| Cancels their work by | Order | `DELETE` call (`REMOTE_CANCELLATION`) | Order |
| A lost message | Order sent again at the deadline, then the stage fails | Not applicable | Recovered by the poll |

## File manager: `FILE_MANAGER_TRANSPORT`

### `bus`

The worker sends the orders `issue_read_grant` (a read grant of the audio), `read_attachment` (the caption a person wrote), `store_attachment` (one caption track) and, with `FILE_MANAGER_REVOKES_BY_BUS`, `revoke_read_grant`, each with `requester` set to `EVENT_NAMESPACE`. The file manager answers with `read_grant_issued` or `read_grant_refused`, `attachment_read` or `attachment_read_refused`, and `attachment_stored` or `attachment_refused`; the `subscriber` binds these six events only with this transport, and ignores those whose `requester` is another service. A start or a publication job ends as soon as its order is written; the answer moves the captioning on.

| Needs | Does not need |
|---|---|
| The same broker and exchange as the file manager; `EVENTS_ENABLED=true`; the `publisher` and the `subscriber` running | `FILE_MANAGER_URL` or a key, unless grants are revoked through the API (`FILE_MANAGER_REVOKES_BY_BUS=false`) |

The address of the grant travels sealed for this service when the file manager has its public key, and this service can refuse it in clear with `EVENT_ENCRYPTION_CHECK=require`; see [Security](page:concepts/security).

### `api`

The worker calls the API of the file manager:

| Call | When | Scope of the key |
|---|---|---|
| `GET /v1/files/{uuid}` | Before every start, to know where the file is, its library and its name; its renditions are never asked for | `files:read` |
| `POST /v1/files/{uuid}/grants` | Every start, and every renewal | `grants:create` |
| `GET /v1/files/{uuid}/attachments/caption/{key}` | Before storing each track | `files:read` |
| `PUT /v1/files/{uuid}/attachments/caption/{key}` | Storing each track, with `If-None-Match: *` or `If-Match` | `attachments:write` |

| Needs |
|---|
| `FILE_MANAGER_URL` (the worker does not start without it) and `FILE_MANAGER_KEY_FILE` or `FILE_MANAGER_KEY`, read whenever the address is set |

With this transport, a captioning asked for through the API also learns the library and name of its file, which appear in `file.library` and `file.name`.

## Without a message bus

The service runs without RabbitMQ only when both transports use the APIs:

```bash
SERVICES_TRANSPORT=api
FILE_MANAGER_TRANSPORT=api
EVENTS_ENABLED=false
AUTO_CAPTION=false
```

Then run only `api` and `worker`. Captionings are asked for only through `POST /v1/captionings`; new files are not captioned on their own, because `file_available` cannot arrive, and the service publishes no events.

> [!IMPORTANT]
> `EVENTS_ENABLED=false` stops every message the service writes, its orders to the other services included. The worker therefore refuses to start with `EVENTS_ENABLED=false` unless `SERVICES_TRANSPORT=api` and `FILE_MANAGER_TRANSPORT=api`.

## The namespaces

Each service publishes and receives under its own *namespace*, the first part of its routing keys. This service must know the namespaces of the other three exactly as they are configured there:

| Variable | Default | Must equal |
|---|---|---|
| `EVENT_NAMESPACE` | `captioning` | The namespace the requesters use for `caption_file` and `cancel_captioning`, and the `requester` the file manager answers to |
| `FILE_MANAGER_EVENT_NAMESPACE` | `file-manager` | The `EVENT_NAMESPACE` of the file manager |
| `TRANSCRIPTION_EVENT_NAMESPACE` | `transcription` | The `EVENT_NAMESPACE` of the transcription service |
| `TRANSLATION_EVENT_NAMESPACE` | `translation` | The `EVENT_NAMESPACE` of the translation service |

The `api`, the `worker` and the `subscriber` all validate `SERVICES_TRANSPORT`, `FILE_MANAGER_TRANSPORT` and these namespaces at start-up, and must see the same values: a cancellation, which any of them may apply, decides from `SERVICES_TRANSPORT` whether to send cancel orders or to queue a `REMOTE_CANCELLATION`.

[Connect the three services](page:guides/connect-the-three-services) sets all of this up step by step.
