---
title: Events and orders
summary: How to ask for captionings through the message bus and follow them by their events, with the routing keys, a full example of each message, the rules on ordering and repetition, the alerts for operators and how to sign and check the messages.
order: 60
---

Besides its HTTP API, the service speaks through a RabbitMQ message bus. An application can send it *orders* (messages that ask it to do something) and listen to its *events* (messages that tell what happened). The service also uses the bus to talk to the file manager, transcription and translation services; that side is covered in [Connect the three services](page:guides/connect-the-three-services).

[Reference: events](page:reference/events) lists every field of every message; the [AsyncAPI document](asset:api/asyncapi.yaml) is the contract.

## What you need

| What | Where |
|---|---|
| A RabbitMQ broker | `RABBITMQ_URL` of the subscriber and the publisher. Use `amqps` |
| Events switched on | `EVENTS_ENABLED=true` in the `api`, the `worker`, the `subscriber` and the `publisher` |
| The `subscriber` running | It reads the orders. Not needed if you only listen to events |
| The `publisher` running | It sends the events |
| The exchange | `EVENT_EXCHANGE`, a topic exchange, `events` by default |
| The namespace | `EVENT_NAMESPACE`, `captioning` by default: the first part of every routing key of this service |

With Docker Compose, the `events` profile starts the broker, the subscriber and the publisher; see [Installation](page:getting-started/installation).

## Routing keys

Every message travels on the exchange with the routing key `<namespace>.<name>`, and its AMQP property `type` holds the same value. The orders and events of this service, with the defaults:

| Routing key | Kind | Sent by | When |
|---|---|---|---|
| `captioning.caption_file` | Order | You | You want a file captioned |
| `captioning.cancel_captioning` | Order | You | You no longer want a captioning |
| `captioning.captioning_started` | Event | The service | A captioning was created |
| `captioning.caption_published` | Event | The service | A language was stored, or a caption of a person was kept |
| `captioning.caption_failed` | Event | The service | A language failed; it may be retried |
| `captioning.caption_canceled` | Event | The service | A language was canceled with its captioning |
| `captioning.captioning_review_required` | Event | The service | Every text is ready and the transcription or a translation reported stretches to check; the tracks concerned are held until a person decides ([Review a captioning](page:guides/review-a-captioning)) |
| `captioning.captioning_completed` | Event | The service | Every language has ended, at least one stored or kept, or the medium had no speech; again when a retry reopened it |
| `captioning.captioning_failed` | Event | The service | The captioning cannot be completed |
| `captioning.captioning_canceled` | Event | The service | It was canceled, by request or because its file was deleted |
| `captioning.notification_generated` | Event | The service | A background job ended in failure; meant for operators |

Every message is JSON. It starts with `uuid`, the identifier of the message, and `fired_at`, when it happened in ISO 8601 UTC with milliseconds, followed by objects in snake_case. Every event of this service names its captioning with `captioning.uuid` and, when there was one, `captioning.reference`, and its file with `file.uuid`.

## Ask for a captioning

1. Declare your queue and bind it to the keys of the endings, so that none is missed; see [Listen to the events](#listen-to-the-events).
2. Publish on the exchange `events`, with the routing key `captioning.caption_file` and the AMQP property `type` set to the same value:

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

Expected result: `captioning_started` is published, and later one of the three endings.

The body is that of `POST /v1/captionings` with the envelope `uuid` and `fired_at`. `source_language`, `target_languages` and `force` are optional, as in the API. The differences:

- `request.uuid` is required: it becomes the `uuid` of the captioning, and it is how you recognise the events that answer your order.
- An order the API would refuse is stored and ends at once in `captioning_failed`, because you are waiting for an event: `too_many_languages` for more target languages than `MAX_TARGETS`, `captioning_in_progress` when the file already has a captioning in progress, and `auto_captions_exist` with `EXISTING_AUTO_CAPTIONS=keep`, no `force: true` and automatic captions this service stored. No `captioning_started` is published for it.

Captionings that arrive as orders belong to the identity `order`. Through the API they can be read only with the scope `captionings:read_all`.

### What the subscriber does with a message

| Situation | What happens |
|---|---|
| The order is valid | The captioning is stored and its start queued, as through the API. A `request.uuid` that already exists creates no new work |
| The same message is delivered twice | It is recorded in an inbox when it arrives, and a repeated delivery does nothing twice |
| The message does not follow its schema | It is acknowledged and logged as `Ignored the order <type> <id>: <problem>`, never retried: it would fail the same way again |
| Its signature or a sealed field does not pass the checks | It is acknowledged and logged as rejected, with the reason, never retried, and no event answers it |
| It cannot be stored, for example because the database does not answer | It goes to the queue `ORDER_RETRY_QUEUE` (`<ORDER_QUEUE>.retry` by default) and comes back after `ORDER_RETRY_DELAY_MS` (10 seconds). After `ORDER_MAX_ATTEMPTS` attempts (5) it goes to `ORDER_DEAD_LETTER_QUEUE` (`<ORDER_QUEUE>.dead` by default) |

The subscriber reads from `ORDER_QUEUE` (`captioning.inbox` by default), bound to the exchange with one exact routing key per message, taking up to `ORDER_PREFETCH` messages at once (16). The same queue receives the events of the other services this one works with.

## Cancel

Publish `captioning.cancel_captioning`:

```json
{
  "uuid": "b56cd760-d3f9-4280-a0d8-e7d1f7f5b4f7",
  "fired_at": "2026-12-11T09:03:09.500Z",
  "request": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }
}
```

It does what `DELETE /v1/captionings/{uuid}` does, for any captioning, including those asked through the API: the captioning in progress is canceled with its open languages (each with `caption_canceled`), the work asked of the transcription and translation services is canceled (by orders on the bus, or through their API with `SERVICES_TRANSPORT=api`), and `captioning_canceled` is published. A captioning that has ended stays as it is. If the cancellation arrives before the order that asks for the captioning, the service stores a canceled captioning with that `uuid` and publishes nothing; the later `caption_file` creates no work and publishes nothing either.

## Listen to the events

Declare a queue of your own and bind it to the exchange with the routing keys you want. For a requester, these three tell every ending:

```text
captioning.captioning_completed
captioning.captioning_failed
captioning.captioning_canceled
```

### The events of one captioning

A captioning into English and Portuguese that completes publishes:

1. `captioning_started`, once, when it is created;
2. `caption_published` for each language, as each one is stored or kept, or `caption_failed` for one that fails;
3. `captioning_completed`, when every language has ended and at least one was stored or kept, or `captioning_failed` when none was.

A failed language retried through the API reopens its captioning: its events follow again (`caption_published` or `caption_failed`), and the captioning ends again with a new `captioning_completed` or `captioning_failed`. Take the last one as the outcome, and the uuid of each language (`track.uuid`, the same on every retry) to match the events of one language.

When the transcription or a translation reports stretches it could not do well, `captioning_review_required` comes before the end, and the end waits for a person: approved, the held tracks are published and `captioning_completed` follows; rejected, each held language publishes `caption_failed` with `review_rejected` and the captioning ends `captioning_completed` when a language had been stored, `captioning_failed` when none was; sent back to the transcription, the same captioning starts again and publishes its events anew. Bind `captioning.captioning_review_required` too if someone of yours reviews.

```json
{
  "uuid": "6523de1d-ec46-4049-9547-3da874e4b5b6",
  "fired_at": "2026-12-11T09:00:00.100Z",
  "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "targets": ["en", "pt"]
}
```

`targets` are the target languages as asked for; the track of the language of the speech is added once it is known.

```json
{
  "uuid": "4274bb94-f10d-4e8c-92ee-a19237b9f696",
  "fired_at": "2026-12-11T09:02:18.300Z",
  "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "track": { "uuid": "ccdbdd72-f0a8-5f11-a318-37b4458403ab", "language": "es", "kind": "original", "key": "es-auto", "status": "stored" }
}
```

`status` is `stored` when this service stored the track, and `kept` when a caption of a person had its key and was left as it was. The track itself is in the file manager, under `key`; events do not carry it.

```json
{
  "uuid": "9cdf740d-cfa6-42d6-a83d-f07e938b60c6",
  "fired_at": "2026-12-11T09:02:31.400Z",
  "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "status": "completed",
  "language": "es",
  "languages": [
    { "uuid": "ccdbdd72-f0a8-5f11-a318-37b4458403ab", "language": "es", "kind": "original", "status": "stored", "key": "es-auto" },
    { "uuid": "9d9f5ab4-f18f-52f4-a742-78cd51f6261a", "language": "en", "kind": "translated", "status": "stored", "key": "en-auto" },
    { "uuid": "a4a06b82-046f-554e-b22f-1e7ffb7585c9", "language": "it", "kind": "translated", "status": "failed", "reason_code": "translation_pair_unsupported" }
  ]
}
```

`language` is the language of the speech, or `null` when the medium had none, in which case `languages` is empty. A language that failed carries its `reason_code`. `status` is always `completed`: `completed_with_failures` is no longer published, and each language tells its own outcome.

### A failed captioning

```json
{
  "uuid": "3e4f5a6b-7c8d-4e9f-8a0b-1c2d3e4f5a6b",
  "fired_at": "2026-12-11T09:00:01.000Z",
  "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "failure": { "stage": "file_manager", "reason_code": "file_manager_no_audio", "message": "No rendition of the file has audio.", "retryable": false }
}
```

[Errors](page:reference/errors) lists every `reason_code`.

### A canceled captioning

```json
{
  "uuid": "7a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
  "fired_at": "2026-12-11T09:03:10.000Z",
  "captioning": { "uuid": "ec786b8e-9100-44af-aea7-63057c93d17b" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }
}
```

It is published whether the cancellation came from the API, an order or the deletion of the file.

## Ordering and repetition

- **No order between messages is agreed.** Events may arrive in another order than they happened; a `caption_published` may arrive after the `captioning_completed` of its captioning. Keep the state of each captioning by `captioning.uuid` and of each track by its `language`.
- **One ending at a time.** A captioning ends with one of `captioning_completed`, `captioning_failed` or `captioning_canceled`, except a cancellation that arrived before its order, which publishes nothing. A retry of a language reopens it, and it then ends again. `captioning_review_required` is not an ending: the captioning still ends with one of those three once a person decides.
- **Orders in any order.** A cancellation that arrives before its order leaves the captioning canceled.
- **Repetition.** An event may be delivered more than once. Its `uuid` identifies it: skip one you have already handled. A repeated order creates no new work.
- **An event exists if and only if its change was saved.** Events are written to an outbox in the same transaction as the change, and the publisher sends them afterwards. If the broker is down, they wait in the outbox.

The publisher reads the outbox every `PUBLISH_INTERVAL_MS` (2 seconds) and sends up to `PUBLISH_BATCH_SIZE` messages at a time (100). Each message is sent as a persistent message with the content type `application/json`, the property `message-id` set to its `uuid` and a header `type` with its routing key; when the service signs, also the headers `x-signature-key` and `x-signature`. No message is larger than `EVENT_MAX_BYTES` (1 MiB by default).

## Alerts for operators

`notification_generated` tells that a background job ended in failure after its last attempt:

```json
{
  "uuid": "9a76b421-bd29-4f66-bc8a-821005a36844",
  "fired_at": "2026-12-11T09:12:44.010Z",
  "notification": {
    "kind": "captioning_job_failed",
    "severity": "error",
    "details_version": 1,
    "details": { "job_type": "TRACK_PUBLICATION", "captioning_uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "language": "en", "reason_code": "file_manager_unavailable", "attempts": 10 }
  }
}
```

Route it to whoever runs the service. See [Operations](page:guides/operations).

## Sign and seal the messages

Signing and sealing are optional and off by default. [Sign and seal the messages](page:guides/sign-and-seal-messages) turns them on.
