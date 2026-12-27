---
title: Security
summary: Service keys, tokens and scopes, who sees which captionings, the limits on requests, what is checked on input, the keys of the other services, what is kept, how each piece is exposed on the network and how the messages on the bus are signed and sealed.
order: 50
---

This page describes how the service decides who may do what, what it checks, which secrets it holds, what it keeps and how its pieces are reached. The steps to create and manage credentials are in [Authentication](page:guides/authentication).

## Credentials

Every route of the API needs `Authorization: Bearer <credential>`, except `GET /health/live` and `GET /health/ready`. Two kinds of credential are accepted, together or apart; at least one must be configured, or the API does not start.

### Service keys

A *service key* is a random credential created by the operator with the `keys` command of the image. It has the form `svk_<id>.<secret>`: the `id` names the key, and the secret is 32 random bytes written in base64url.

| Property | Detail |
|---|---|
| Storage | The keys file (`AUTH_KEYS_FILE`) holds only an Argon2id fingerprint of each secret, never the key |
| Checking | The `id` says which entry to check, so a key costs one check, not one per entry. Checking an Argon2id fingerprint takes tens of milliseconds on purpose |
| Memory | A key that passed is remembered for one minute by the SHA-256 of the whole key, so that a busy client does not pay the check on every call. Its expiry date and its revocation still apply while it is remembered |
| Changes | The file is read again when it changes, at most once every `AUTH_KEYS_RELOAD_SECONDS` (30 seconds); reading it again also forgets the keys remembered. Keys are added, rotated and revoked without a restart |
| Expiry and switch | An entry may carry `expires_at` and `disabled: true` |
| A broken file | A file that cannot be read leaves the keys as they were, and the log says so |

### Tokens

A *JWT* is a signed token issued by an identity provider. With `AUTH_JWT_ISSUER` set, the service accepts tokens of that issuer and checks:

- the signature, with one of the algorithms of `AUTH_JWT_ALGORITHMS` (`RS256`, `PS256`, `ES256`, `EdDSA` by default), against the public keys of the issuer, taken from `AUTH_JWT_JWKS_URL` or from `AUTH_JWT_PUBLIC_KEY_FILE`;
- the issuer (`iss`) and the audience (`aud`, `AUTH_JWT_AUDIENCE`);
- the expiry (`exp`) and the start (`nbf`), with one minute of tolerance for clocks;
- that the claims `sub` and `exp` are present.

The scopes come from the claim named by `AUTH_JWT_SCOPE_CLAIM` (`scope`), as a list or as text separated by spaces.

## Scopes

| Scope | Allows |
|---|---|
| `captionings:read` | List and read the own captionings and the text of their languages, and read the contracts of the service |
| `captionings:write` | Ask for and cancel captionings, and retry their failed languages |
| `captionings:review` | Approve, transcribe again or reject the captionings of every requester that wait for a review, and read the text of their languages |
| `captionings:read_all` | Read the captionings of every requester, also those started by orders or by new files. It does not allow canceling or retrying them |
| `operations:read` | Read the queue and the metrics |

A credential without the scope of a route gets `403 insufficient_scope`, and `detail` names the scope. A route that forgot to name its scope is closed, not open.

## Who sees what

Every captioning belongs to the identity that started it: `key:<id>` for a service key, `token:<sub>` for a token, `order` for the captionings that arrived as orders and `file-manager` for those started by `file_available`.

- A requester sees, lists, reads and cancels only its own captionings.
- A captioning of another requester answers `404`, as if it did not exist, so that nobody learns what exists by asking.
- With `captionings:read_all`, a requester sees every captioning; it still cancels and retries only its own.
- A `request.uuid` already used by another requester, or by a captioning that retention removed, answers `409 request_uuid_taken`, with or without `captionings:read_all`.

## Limits on requests

Every identity may make `RATE_LIMIT_PER_MINUTE` requests per minute (600 by default), counted by its subject once its credential is checked, so callers behind one address do not share a budget. Failed authentications are counted by address, as many per minute; an address past that is answered `429 rate_limited` before any credential is checked, so trying keys costs nothing. The health routes are not limited. The counts live in each replica of the API.

With `TRUST_PROXY=true`, the address of the client is read from the headers a reverse proxy adds. Set it only when the API is behind a proxy you control; otherwise callers could forge their address.

## What is checked on input

| Check | Answer when it fails |
|---|---|
| Every body and query is validated against its schema; fields that are not in the contract are refused | `400 invalid_request`, with the first problem in `detail` |
| Every `uuid`, in the body, the path and the query, is a uuid | `400 invalid_request` |
| Language codes: two or three letters, with an optional region | `400 invalid_request` |
| `request.reference` at most 200 characters; `priority` one of `high`, `normal`, `low` | `400 invalid_request` |
| No more target languages than `MAX_TARGETS` | `422 too_many_languages` |
| Size of the body: at most `BODY_LIMIT_BYTES` (16 MiB) | `413` |

The messages the `subscriber` takes are validated against their schemas too; one that does not follow its schema is acknowledged, logged and never retried.

The reference is given back unchanged in every answer and event, and travels to the transcription and translation services inside the requests: do not put secrets or personal data in it.

Errors are written as `application/problem+json` with a stable `code`. They never carry a stack trace or internal data; an unexpected error answers `500 internal_error` and is written to the log.

## Answers

Every answer of the API carries:

| Header | Value | Why |
|---|---|---|
| `cache-control` | `no-store` | Nothing in between keeps a copy |
| `x-content-type-options` | `nosniff` | An answer is never read as something it is not |
| `referrer-policy` | `no-referrer` | No address leaks to another site |
| `content-security-policy` | `default-src 'none'; frame-ancestors 'none'` | An answer cannot load anything or be framed |

Browsers may call the API only from the origins listed in `CORS_ORIGINS`; by default none.

## The keys of the other services

With the transports that use their APIs, the `worker` calls the file manager, the transcription service and the translation service with service keys they created for the captioning service. Give each one only the scopes it needs:

| Service | Scopes | Needed with |
|---|---|---|
| File manager | `files:read`, `grants:create`, `attachments:write` | `FILE_MANAGER_TRANSPORT=api`, or `bus` with `FILE_MANAGER_URL` set to revoke grants through the API |
| Transcription | `transcriptions:read`, `transcriptions:write` | `SERVICES_TRANSPORT` `api` or `both` |
| Translation | `translations:read`, `translations:write` | `SERVICES_TRANSPORT` `api` or `both` |

Keep each key in a file of its own from a secret of the platform and point `FILE_MANAGER_KEY_FILE`, `TRANSCRIPTION_KEY_FILE` and `TRANSLATION_KEY_FILE` at them. The variables `FILE_MANAGER_KEY`, `TRANSCRIPTION_KEY` and `TRANSLATION_KEY` take the key itself and are read only when the file variable is not set; prefer the files, which keep secrets out of the environment. The transcription and translation keys are read only when `SERVICES_TRANSPORT` uses their APIs, and the file manager key whenever `FILE_MANAGER_URL` is set; each is read once, when the worker starts: after changing one, restart the worker.

## The address of the media

The address of a read grant lets whoever holds it read the media of a file until it expires. The service handles it with care:

- it is made when it is needed, never earlier: when the transcription service asks for the medium (the default by the bus), or just before the transcription is asked for; it is valid for `MEDIA_GRANT_SECONDS` (one hour by default);
- it names one rendition, the lightest one with audio, so the transcription service can read only that;
- on the bus, it can travel sealed both ways: from the file manager to this service in `grant.url` of `read_grant_issued`, and from this service to the transcription service in `media.url` of `transcribe_media` or `provide_media`. Every service bound to `read_grant_issued` sees that event, which is why the address should be sealed;
- with `EVENT_ENCRYPTION_CHECK=require`, a `read_grant_issued` whose `grant.url` arrives in clear is rejected.

Lower `MEDIA_GRANT_SECONDS` to shorten the life of an address; the service renews a grant that stops working before it is read, up to `MEDIA_GRANT_RENEWALS` times.

## What is kept

| Data | Kept |
|---|---|
| The captioning: file, languages, status, history, failure, the identifiers sent to the other services | `RETENTION_REQUEST_DAYS` after it ended (30 days) |
| The content of a track | Until it is stored, kept, failed or canceled; then only its fingerprint. The original keeps its text while a language is failed |
| The parts of a result | Until they are joined, or the captioning ends |
| Jobs, with their details; a job that carries a grant holds its address sealed until it ends | `RETENTION_FINISHED_JOB_DAYS` (7) or `RETENTION_FAILED_JOB_DAYS` (30) |
| Messages sent and received, as they were written or arrived | `RETENTION_MESSAGE_DAYS` (7) |
| The audit log: who asked for, retried, canceled or reviewed which captioning, and every refused call | `RETENTION_AUDIT_DAYS` (365 days) |
| The log of the calls to other services: name, path without identifiers, result and duration | `RETENTION_SERVICE_CALL_DAYS` (30 days) |

## Network

| Piece | Listens | Reaches |
|---|---|---|
| `api` | Port 3000 (`APP_PORT`). Reach it through your reverse proxy or ingress, with HTTPS | PostgreSQL |
| `worker` | Nothing | PostgreSQL; the APIs of the other services, when a transport uses them |
| `subscriber` | Nothing | PostgreSQL, RabbitMQ |
| `publisher` | Nothing | PostgreSQL, RabbitMQ |
| Migration | Nothing | PostgreSQL |

In the Compose file only the API publishes a port on the machine. In Kubernetes two network policies enforce the table for incoming traffic: the API takes traffic only from its namespace and from the namespace `ingress`, and the worker, subscriber and publisher from nobody. Outgoing traffic is not restricted by the base.

Every container runs as a user that is not root, with a read-only root file system, no Linux capabilities and no way to gain privileges.

## Securing the messages

Orders and events travel through the message bus. Whoever can publish on the exchange could send an order in the name of another system, or answer in the name of the file manager; whoever can read the traffic or a queue could read the address of a medium. Four layers deal with that. Every one is optional and off by default, and each one is turned on by itself, so they can be adopted one system at a time.

| Layer | Protects against | How to turn it on |
|---|---|---|
| TLS to the broker | Someone on the network reading or changing messages between a process and the broker | `RABBITMQ_URL=amqps://…`, and `NODE_EXTRA_CA_CERTS` when the certificate of the broker comes from a private certificate authority |
| Signatures | A message forged or changed by someone who can publish on the exchange or reach the broker; a system sending a type of message it should not send | `EVENT_SIGNING_KEY_FILE` in the sender; `EVENT_SIGNATURE_CHECK` and `EVENT_TRUSTED_KEYS_FILE` in the receiver |
| Sealed fields | Anyone but the receiver reading a sensitive field: other consumers, the administrators of the broker, its logs and its stored copies | `EVENT_RECIPIENT_KEYS_FILE` in the sender; `EVENT_ENCRYPTION_KEY_FILE` in the receiver |
| Fields refused in clear | A sender that forgot to seal a field the receiver expects sealed | `EVENT_ENCRYPTION_CHECK=require` in the receiver |

TLS protects the messages only on the way. Signatures and sealed fields stay with the message, also inside the broker and its queues.

### Signatures

A *signature* proves who wrote a message and that nobody changed it. The service uses *Ed25519*: the sender keeps a private key and gives every receiver the matching public key. The signature covers the type of the message, which is its routing key, its message id and its whole body, written as canonical JSON (keys sorted, no spaces). Any change to the body makes it fail, and a signed body cannot be reused under another type.

When `EVENT_SIGNING_KEY_FILE` is set, the service signs every message it writes to its outbox, its events and its orders to the other services alike, and the publisher sends the signature with it in two headers: `x-signature-key`, the fingerprint of the key, and `x-signature`. Each key of `EVENT_TRUSTED_KEYS_FILE` may list in `types` the message types it may sign, so a system with a valid key still cannot sign the messages of another.

The `subscriber` checks every message it takes, the orders of requesters and the events of the file manager, transcription and translation alike:

| `EVENT_SIGNATURE_CHECK` | Unsigned message | Message signed by a trusted key allowed for its type | Unknown key, key not allowed for the type, or signature that does not hold |
|---|---|---|---|
| `off` | Taken | Taken | Taken |
| `verify` | Taken | Taken | Rejected |
| `require` | Rejected | Taken | Rejected |

`verify` is meant for the time while the other systems start signing; switch to `require` once all of them do.

### Sealed fields

A sealed field is readable only by its receiver: a text of the form `sealed:v1:<fingerprint>:<data>`, encrypted with a key agreed through *X25519*, derived with *HKDF-SHA256* and used with *AES-256-GCM*, and bound to the type of the message and the path of the field.

| Field | Sealed by | For | When |
|---|---|---|---|
| `grant.url` of `file-manager.read_grant_issued` | The file manager | This service | The file manager has the public key of this service in its recipient keys |
| `media.url` of `transcription.transcribe_media` and `transcription.provide_media` | This service (the `worker`) | The transcription service | `EVENT_RECIPIENT_KEYS_FILE` of this service has an entry for the namespace of the transcription service |

The `subscriber` opens every sealed field it finds with the keys of `EVENT_ENCRYPTION_KEY_FILE`; if none of them opens it, the message is rejected. With `EVENT_ENCRYPTION_CHECK=require`, a `read_grant_issued` whose `grant.url` came in clear is rejected too.

### Keys and rotation

Every key is named by its *fingerprint*: the first 16 bytes of the SHA-256 of its raw public key, written as 32 hexadecimal characters. A receiver finds the key of a message by that fingerprint, so several keys can be valid at once and a key is rotated without stopping the traffic. The files are read only when a process starts: after changing one, restart the processes that read it.

| Key | How to rotate it |
|---|---|
| The signing key of this service | Add the new public key to the `EVENT_TRUSTED_KEYS_FILE` of the file manager, transcription and translation services and of any consumer of the events, next to the old one, and restart them. Then point `EVENT_SIGNING_KEY_FILE` at the new private key and restart `api`, `worker` and `subscriber`. Remove the old public key once the outbox holds no message signed with it |
| The encryption key of this service | Add the new private key to `EVENT_ENCRYPTION_KEY_FILE`, next to the old one, and restart the `subscriber`. Then replace the public key of `captioning` in the recipient keys of the file manager and restart it. Remove the old private key once no message sealed with it is left in the queues |
| The key of another service | That service rotates its own; this service lists its new public key next to the old one in `EVENT_TRUSTED_KEYS_FILE`, or replaces its entry in `EVENT_RECIPIENT_KEYS_FILE` |

[Sign and seal the messages](page:guides/sign-and-seal-messages) shows how to create the keys and where each part goes.

### A rejected message

A message refused by any of these checks is acknowledged, written to the log of the subscriber as a warning (`Rejected the message <type> <id>: <reason>`) and never retried: trying again would not make it trustworthy. It does not go to the queue `ORDER_DEAD_LETTER_QUEUE`, and nothing is stored for it. A rejected answer leaves its captioning where it was until the deadline of its stage. [Troubleshooting](page:guides/troubleshooting) lists every reason.

### Users on RabbitMQ

Give every service its own user on the broker, never a shared one, with permissions limited to what it uses:

| Permission | What the captioning service needs |
|---|---|
| Configure | The exchange `EVENT_EXCHANGE` and its own queues, `ORDER_QUEUE`, `ORDER_RETRY_QUEUE` and `ORDER_DEAD_LETTER_QUEUE`: the publisher and the subscriber declare them when they start |
| Write | The exchange, to publish its events and orders, and its own queues, to move a message to `ORDER_RETRY_QUEUE` or `ORDER_DEAD_LETTER_QUEUE` |
| Read | Its own queues, and the exchange, to bind its queue to it |
| Topic permissions on the exchange | Publish the routing keys of its namespace and of the orders it sends to the others; bind to the routing keys it takes |

For example, with the default names:

```bash
rabbitmqctl add_user captioning '<password>'
rabbitmqctl set_permissions -p <vhost> captioning '^(events|captioning\.inbox.*)$' '^(events|captioning\.inbox.*)$' '^(events|captioning\.inbox.*)$'
rabbitmqctl set_topic_permissions -p <vhost> captioning events \
  '^(captioning\..*|transcription\.(transcribe_media|provide_media|cancel_transcription)|translation\.(translate_content|cancel_translation)|file-manager\.(issue_read_grant|read_attachment|store_attachment|revoke_read_grant))$' \
  '^(captioning|file-manager|transcription|translation)\..*$'
```

A requester needs, in turn, the right to publish the routing keys of the orders it sends, such as `captioning.caption_file`. Permissions on the broker limit who may publish; signatures prove who did, even when a user has more rights than it should.
