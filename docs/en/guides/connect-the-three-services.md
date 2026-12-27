---
title: Connect the three services
summary: Step by step, how to wire the captioning service to the file manager, transcription and translation services by the bus, through their APIs or both, with the keys, addresses, namespaces, read grants and message keys each needs, and how to check the whole chain.
order: 50
---

The captioning service does its work through three other services: the file manager service, the transcription service and the translation service, each documented on this portal. This guide connects them. Decide first how each is reached; [Transports](page:concepts/transports) explains the choices.

| Choice | Variables | What you must arrange |
|---|---|---|
| Everything by the bus (default) | `SERVICES_TRANSPORT=bus`, `FILE_MANAGER_TRANSPORT=bus` | One broker and one exchange shared by the four services; namespaces; permissions on the broker |
| Everything through the APIs | `SERVICES_TRANSPORT=api`, `FILE_MANAGER_TRANSPORT=api` | Three addresses and three keys; the bus only for automatic captioning |
| Orders with the API as a fallback | `SERVICES_TRANSPORT=both` | Both of the above for transcription and translation |
| Mixed | For example `SERVICES_TRANSPORT=bus`, `FILE_MANAGER_TRANSPORT=api` | What each part needs |

Every step below names the process that reads each variable. The `worker` is the one that talks to the other services; the `subscriber` takes their events; the `api`, the `worker` and the `subscriber` all validate both transports and the namespaces. Give all of them the same configuration file. The worker checks the transports when it starts and refuses a configuration it cannot work with: an API transport without its address, or `EVENTS_ENABLED=false` with any transport on the bus.

## 1. The shared bus

Needed for automatic captioning and for every transport that uses orders.

1. Use the broker the other three services use, and the same exchange: `EVENT_EXCHANGE` (`events` by default) must be equal in the four services. It is a topic exchange.
2. Point `RABBITMQ_URL` of the `subscriber` and the `publisher` at it, with a user of its own for the captioning service. Use `amqps://`.
3. Give that user the permissions of [Security](page:concepts/security): its own queues (`ORDER_QUEUE`, `ORDER_RETRY_QUEUE` and `ORDER_DEAD_LETTER_QUEUE`; by default `captioning.inbox`, `captioning.inbox.retry` and `captioning.inbox.dead`), publishing its events and the orders it sends, and binding to the events it takes.
4. Set the namespaces to the `EVENT_NAMESPACE` of each service:

   ```bash
   EVENT_NAMESPACE=captioning
   FILE_MANAGER_EVENT_NAMESPACE=file-manager
   TRANSCRIPTION_EVENT_NAMESPACE=transcription
   TRANSLATION_EVENT_NAMESPACE=translation
   ```

5. Keep `EVENTS_ENABLED=true` and run the `publisher` and the `subscriber`.

When the subscriber starts, it binds its queue to every routing key it takes, one exact key each:

| Routing key | Bound |
|---|---|
| `captioning.caption_file`, `captioning.cancel_captioning` | Always |
| `file-manager.file_created`, `file-manager.file_imported`, `file-manager.file_available`, `file-manager.file_failed`, `file-manager.file_expired`, `file-manager.file_deleted` | Always |
| `transcription.media_requested`, `transcription.transcription_started`, `transcription.language_detected`, `transcription.transcription_completed`, `transcription.transcription_failed`, `transcription.transcription_canceled` | Always |
| `translation.translation_started`, `translation.translation_completed`, `translation.translation_failed`, `translation.translation_request_completed`, `translation.translation_canceled` | Always |
| `file-manager.read_grant_issued`, `file-manager.read_grant_refused`, `file-manager.attachment_read`, `file-manager.attachment_read_refused`, `file-manager.attachment_stored`, `file-manager.attachment_refused` | Only with `FILE_MANAGER_TRANSPORT=bus` |

## 2. The file manager

### By the bus

```bash
FILE_MANAGER_TRANSPORT=bus
MEDIA_GRANT_SECONDS=3600
MEDIA_GRANT_RENEWALS=2
```

The worker sends `file-manager.issue_read_grant`, `file-manager.read_attachment` and `file-manager.store_attachment` (and `file-manager.revoke_read_grant` with `FILE_MANAGER_REVOKES_BY_BUS=true`) with `requester: "captioning"`, as the contract of the file manager defines them; the file manager answers with its events, and the subscriber takes those whose `requester` is `captioning` and matches them by `request.reference`. No address or key is needed. Set `FILE_MANAGER_URL` and `FILE_MANAGER_KEY_FILE` only to revoke grants through the API while `FILE_MANAGER_REVOKES_BY_BUS` is `false`: the key file is read whenever the address is set. The file manager must take those orders from this service; if it checks signatures, it must trust the signing key of this service (step 5).

### Through its API

```bash
FILE_MANAGER_TRANSPORT=api
FILE_MANAGER_URL=https://files.example.org
FILE_MANAGER_KEY_FILE=/run/secrets/captioning-service/file-manager-key
```

1. Ask whoever runs the file manager for a service key for the captioning service with the scopes `files:read`, `grants:create` and `attachments:write`.
2. Put it in its own file and point `FILE_MANAGER_KEY_FILE` at it.
3. Set `FILE_MANAGER_URL`; the worker does not start without it with this transport.

### The read grant

The grant is what lets the transcription service read the audio. `MEDIA_GRANT_SECONDS` is how long it works (one hour by default, from 60 seconds to seven days). With the medium given on demand (the default by the bus), it must cover the time the transcription service takes to read the audio; otherwise, the time a transcription may wait in the queue of that service before it reads it. If it is too short, the transcription fails with `media_access_denied` and the captioning gets a new grant, up to `MEDIA_GRANT_RENEWALS` times, before failing.

## 3. The transcription service

### By the bus

```bash
SERVICES_TRANSPORT=bus
```

The worker sends `transcription.transcribe_media`, `transcription.provide_media` and `transcription.cancel_transcription`; the subscriber takes `media_requested`, `transcription_started`, `language_detected`, `transcription_completed`, `transcription_failed` and `transcription_canceled`. The transcription service must take orders from this service and, if it checks signatures, trust its signing key for those three types.

### Through its API

```bash
SERVICES_TRANSPORT=api
TRANSCRIPTION_URL=https://transcription.example.org
TRANSCRIPTION_KEY_FILE=/run/secrets/captioning-service/transcription-key
POLL_INTERVAL_MS=15000
```

Ask for a key with `transcriptions:read` and `transcriptions:write`; it is used to ask, to poll and, when a captioning is canceled, to call `DELETE /v1/transcriptions/{uuid}`. With `api` or `both` the worker does not start without `TRANSCRIPTION_URL`, and reads the key only then.

### The media hosts it may read

Whatever the transport, the transcription service fetches the address of the grant itself. It checks every address against its own list of allowed media hosts. Add to that list:

- the host of the file manager, which the address of the grant points at, such as `files.example.org`;
- the host of the storage provider the file manager redirects to, such as `media.example.org`.

Without them, the transcription fails and the captioning fails with `transcription_<code>` for the refused address.

## 4. The translation service

### By the bus

The worker sends `translation.translate_content` and `translation.cancel_translation`; the subscriber takes `translation_started`, `translation_completed`, `translation_failed`, `translation_request_completed` and `translation_canceled`. The translation service must trust the signing key of this service for those two types if it checks signatures.

### Through its API

```bash
TRANSLATION_URL=https://translation.example.org
TRANSLATION_KEY_FILE=/run/secrets/captioning-service/translation-key
```

Ask for a key with `translations:read` and `translations:write`; it is used to ask, to poll and, when a captioning is canceled, to call `DELETE /v1/translations/{uuid}`. With `api` or `both` the worker does not start without `TRANSLATION_URL`. `SERVICES_TRANSPORT` applies to transcription and translation together.

### Languages

The translation service decides which pairs of languages it translates. A target language it cannot reach from the language of the speech fails only its own track, with `translation_pair_unsupported`. Choose `DEFAULT_TARGET_LANGUAGES` among the languages it translates into.

## 5. Signatures and sealed fields

Optional, and off by default. Turn them on when the bus is shared with systems you do not fully trust. [Security](page:concepts/security) explains each layer.

1. Create the keys of the captioning service, listing every type it may sign: its own events and the orders it sends to the other three.

   ```bash
   docker run --rm ghcr.io/didactika/captioning-service:1.0.0 node dist/main.keys.js --event-keys --namespace captioning \
     --types captioning.*,transcription.transcribe_media,transcription.provide_media,transcription.cancel_transcription,translation.translate_content,translation.cancel_translation,file-manager.issue_read_grant,file-manager.read_attachment,file-manager.store_attachment,file-manager.revoke_read_grant
   ```

   It prints the signing private key, the entry for the trusted keys of the other services, the encryption private key and the entry for their recipient keys.

2. Give the other services what they need from this one:

   | Service | Gets | So that |
   |---|---|---|
   | File manager | The trusted key entry, in its `EVENT_TRUSTED_KEYS_FILE` | It accepts `issue_read_grant`, `read_attachment`, `store_attachment` and `revoke_read_grant` signed by this service |
   | File manager | The recipient key entry (`namespace: captioning`), in its `EVENT_RECIPIENT_KEYS_FILE` | It seals `grant.url` of `read_grant_issued` for this service |
   | Transcription | The trusted key entry | It accepts `transcribe_media`, `provide_media` and `cancel_transcription` |
   | Translation | The trusted key entry | It accepts `translate_content` and `cancel_translation` |
   | Requesters and consumers of the events | The trusted key entry | They can check `captioning.*` events |

3. Take from the other services what this one needs:

   | From | What | Where it goes here |
   |---|---|---|
   | File manager, transcription, translation | The entry of their signing key | `EVENT_TRUSTED_KEYS_FILE`, so that their events can be checked |
| Transcription | The entry of its encryption key (`namespace: transcription`) | `EVENT_RECIPIENT_KEYS_FILE`, so that `media.url` of `transcribe_media` and `provide_media` is sealed for it |
   | Requesters that send `caption_file` | The entry of their signing key, with `types` set to `["captioning.caption_file", "captioning.cancel_captioning"]` | `EVENT_TRUSTED_KEYS_FILE` |

4. Set the variables of `api`, `worker` and `subscriber`, and restart them:

   ```bash
   EVENT_SIGNING_KEY_FILE=/run/secrets/captioning-service/event-signing.pem
   EVENT_TRUSTED_KEYS_FILE=/run/secrets/captioning-service/event-trusted-keys.json
   EVENT_SIGNATURE_CHECK=verify
   EVENT_ENCRYPTION_KEY_FILE=/run/secrets/captioning-service/event-encryption.pem
   EVENT_RECIPIENT_KEYS_FILE=/run/secrets/captioning-service/event-recipient-keys.json
   ```

5. Once every service signs and the file manager seals the address, tighten the checks:

   ```bash
   EVENT_SIGNATURE_CHECK=require
   EVENT_ENCRYPTION_CHECK=require
   ```

   `EVENT_ENCRYPTION_CHECK=require` rejects a `read_grant_issued` whose `grant.url` comes in clear.

[Sign and seal the messages](page:guides/sign-and-seal-messages) shows the files in full.

## 6. Check the chain

1. Ask for the captioning of a short file with speech:

   ```bash
   curl -H "$AUTH" -H "content-type: application/json" -X POST $CP/v1/captionings \
     -d '{ "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "target_languages": ["en"] }'
   ```

2. Read it every few seconds and check each step:

   | You see | The link that works |
   |---|---|
   | `status: transcribing` and a `transcription.uuid` | The file manager gave a grant and the transcription service was asked |
   | `status: translating` and a `translation.uuid` | The transcript arrived; the translation service was asked |
   | Tracks `stored` | The file manager stored the captions |
   | `status: completed` | The whole chain |

3. Where it stops tells which link is missing:

   | Stops at | Look at |
   |---|---|
| `waiting`, with no `transcription.uuid` | The worker is not running, the file is not available yet (`waiting_on: file_manager.file`), or, when the grant is asked before the order, the file manager does not answer `issue_read_grant`, its answer is rejected or not bound, or `FILE_MANAGER_URL` and its key are wrong |
| `transcription_requested` for a long time | The publisher is not sending, the transcription service did not get the order, or its queue is long |
| `transcribing` for a long time | The transcription service cannot read the address, or its events do not reach this service |
   | `translating` with tracks `pending` | The translation service did not get the order, or its events do not reach this service |
   | Tracks `ready` | The file manager does not answer `store_attachment` |
   | `needs_review` with tracks `held` | Not a broken link: the transcription or a translation reported stretches to check. See [Review a captioning](page:guides/review-a-captioning) |
   | `failed` | `failure.reason_code`; see [Errors](page:reference/errors) |

`GET /v1/operations/metrics` shows the calls made to each service through its API, with failures and average time; the logs of the subscriber show every message it rejected or ignored. [Troubleshooting](page:guides/troubleshooting) goes through each symptom.
