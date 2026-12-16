# captioning-service

Caption tracks for every audio and video of a file manager, in the languages you choose,
without ever replacing a caption written by a person.

The captioning service joins three others. When the file manager says a new medium is
available (or when someone asks for it), it has the transcription service turn its audio into
text, the translation service turn that text into other languages, and stores one WebVTT
caption track per language as an attachment of the file. It never touches the media itself:
it asks the file manager for a short read grant and hands that address to the transcription
service.

| What | How |
|---|---|
| Starting | On its own when the file manager publishes `file_available` (`AUTO_CAPTION`), with the order `caption_file`, or with `POST /v1/captionings` |
| Languages | `DEFAULT_TARGET_LANGUAGES` for every file, or those asked for; the language of the speech gets the original track |
| Reaching the others | `SERVICES_TRANSPORT`: orders and events on the bus (`bus`), their API with polling (`api`), or orders with the API as a fallback (`both`); the file manager by orders on the bus or through its API (`FILE_MANAGER_TRANSPORT`) |
| Tracks | Automatic captions named by templates (`es-auto`, `Español (auto)` by default), stored only if absent or generated and unchanged; a caption put there by a person is never replaced. Captioning a file again replaces its automatic captions, or needs `force` when `EXISTING_AUTO_CAPTIONS=keep`. Captions written by people are uploaded to the file manager as usual |
| Not falling over | Every step is a job on a PostgreSQL queue; every captioning is sent at once and the transcription and translation services keep the queues; by the bus the medium is given only when the transcription service asks for it, with a grant of one hour; a read grant that stopped working is renewed |
| Following | `GET /v1/captionings/{uuid}`: status, tracks, history and the `request.uuid` sent to transcription and translation, to follow it there |
| Reviewing | What the transcription or the translations report to check holds the tracks concerned until a person decides; `GET /v1/captionings?status=needs_review` lists them |

Version **1.0.0**. Licence: [Apache-2.0](LICENSE).

## Dependencies

| Service | What the captioning needs from it | How |
|---|---|---|
| File manager | The life of each file (`file_created`, `file_imported`, `file_available`, `file_failed`, `file_expired`, `file_deleted`), mirrored from its events alone by `fired_at` (a deletion leaves a mark for `DELETED_RECORD_RETENTION_MS`) so that a captioning starts only for a file that is available and ends when its file fails, expires or is deleted; a read grant of the audio, revoked when the captioning ends, and the storage of each caption | Its events on the bus. With `FILE_MANAGER_TRANSPORT=bus` (default), the orders `issue_read_grant` and `store_attachment` and their answers `read_grant_issued`, `read_grant_refused`, `attachment_stored`, `attachment_refused`, with no API and no key, plus `revoke_read_grant` once `FILE_MANAGER_REVOKES_BY_BUS=true` (off until the contract of the file manager deployed lists that order; meanwhile the grants are revoked through its API when `FILE_MANAGER_URL` is set); with `api`, `GET /v1/files/{uuid}`, `POST /v1/files/{uuid}/grants`, `GET` and `PUT /v1/files/{uuid}/attachments/caption/{key}` with a key with `files:read`, `grants:create` and `attachments:write` |
| Transcription | `transcribe_media`, `cancel_transcription`; `language_detected`, `transcription_completed`, `transcription_failed` | Orders and events, or `POST`/`GET /v1/transcriptions` with `transcriptions:read` and `transcriptions:write` |
| Translation | `translate_content`, `cancel_translation`; `translation_completed`, `translation_failed`, `translation_request_completed` | Orders and events, or `POST`/`GET /v1/translations` with `translations:read` and `translations:write` |

`docs/api/asyncapi.yaml` lists every message it takes and sends, with the fields it reads.

## How it works

```text
file manager ──file_available──► subscriber ──► captioning waiting + CAPTIONING_START
worker ──CAPTIONING_START──► file manager: read grant of the rendition `audio` (the lightest with audio, its choice)
       (bus: issue_read_grant ──► read_grant_issued ──► subscriber ──► CAPTIONING_START again)
       ──transcribe_media──► transcription (the address sealed for it when its key is known)
transcription ──transcription_completed (parts)──► subscriber ──► TRANSCRIPT_READY
worker ──TRANSCRIPT_READY──► original track; translate_content ──► translation
translation ──translation_completed (per language, parts)──► subscriber ──► TRANSLATION_READY
worker ──TRACK_PUBLICATION (per track)──► file manager: PUT caption, with a condition
       (bus: store_attachment ──► attachment_stored or attachment_refused ──► subscriber)
       the last track closes the captioning ──► captioning_completed
```

A captioning goes through `waiting`, `transcribing`, `translating` and ends `completed` (at
least one track stored or kept, or no speech at all), `failed` or `canceled`. When the
transcription or a translation reports stretches to check (a repetition loop, a segment left
without translation) the tracks concerned are held and, once every text is ready, it waits in
`needs_review`, with no deadline, until someone with `captionings:review` approves it (the
tracks are stored), sends it back to the transcription or rejects it (`review_rejected`):
`POST /v1/captionings/{uuid}/approve`, `/retranscribe` or `/reject`. The subscriber
never calls the network: it keeps what arrives and queues jobs; messages may come in any order
and more than once.

It runs as four processes of one image, plus a migration image:

| Process | Entry point | What it does |
|---|---|---|
| `api` | `dist/main.api.js` | The HTTP API v1 |
| `worker` | `dist/main.worker.js` | Starts, polls, results, publications and retention; the only one that calls the other services |
| `subscriber` | `dist/main.subscriber.js` | Takes its orders and the events of the other services |
| `publisher` | `dist/main.publisher.js` | Sends its events and its orders to the other services |

## Quick start with Docker Compose

```bash
cd etc/compose
cp captioning-service.env.example captioning-service.env   # set the addresses of the other services
mkdir -p secrets
echo "svk_captioning.…" > secrets/file-manager-key          # keys the other services gave you
echo "svk_captioning.…" > secrets/transcription-key
echo "svk_captioning.…" > secrets/translation-key
docker compose run --rm --no-deps --entrypoint node api dist/main.keys.js \
  --id admin --scopes captionings:read,captionings:write,operations:read
# paste the printed entry into secrets/keys.json as {"keys": [ ... ]} and keep the key
POSTGRES_PASSWORD=change-me docker compose --profile events up -d
```

With `SERVICES_TRANSPORT=api` and `FILE_MANAGER_TRANSPORT=api` the bus is only needed to
hear about new files; set `AUTO_CAPTION=false` and `EVENTS_ENABLED=false` and ask for
captionings through the API to run without it.

## Kubernetes

`etc/kubernetes/base` holds the deployments of the four processes, the migration job, the
service, a pod disruption budget and network policies (only the API takes traffic). The
overlay in `etc/kubernetes/overlays/example` sets the addresses of the other services and the
three secrets the base expects: `captioning-service-env` (`DATABASE_URL`, `RABBITMQ_URL`),
`captioning-service-keys` (`keys.json`) and `captioning-service-services` (the keys of the
file manager, transcription and translation).

```bash
kubectl apply -k etc/kubernetes/overlays/example
```

## Configuration

Every variable is validated at start-up, per process. `.env.example` lists them all.

| Variable | Default | What |
|---|---|---|
| `DATABASE_URL` | | PostgreSQL |
| `PUBLIC_BASE_URL`, `APP_PORT`, `RATE_LIMIT_PER_MINUTE` | , `3000`, `600` | The API |
| `AUTH_KEYS_FILE`, `AUTH_JWT_*` | | Who may use the API |
| `AUTO_CAPTION` | `true` | Caption every new medium the file manager announces; `false` captions only what is asked for through the API or the order `caption_file` |
| `CAPTION_MEDIA_TYPES` | `video/,audio/` | Media types captioned on their own |
| `DEFAULT_TARGET_LANGUAGES` | none | Languages every file is captioned into, besides that of its speech |
| `CAPTION_KEY_TEMPLATE`, `CAPTION_LABEL_TEMPLATE` | `{language}-auto`, `{language_name} (auto)` | How automatic tracks are named in the file manager: `{language}` is the language code, `{language_name}` its name in that language (`es-auto`, `Español (auto)`). The key must contain `{language}` and give letters, digits, `_ . : -` |
| `EXISTING_MANUAL_CAPTIONS` | `use` | `use`: when the file has a caption a person wrote in the language of the speech, the other languages are translated from it instead of from the transcription, and no automatic track is written in that language; when the request tells the language, nothing is transcribed. `ignore`: the audio is always transcribed |
| `MANUAL_CAPTION_WAIT_SECONDS` | `300` | With `FILE_MANAGER_TRANSPORT=bus`, how long the answer of the file manager to `read_attachment` is waited for; after that the captioning goes on from the transcription |
| `EXISTING_AUTO_CAPTIONS` | `replace` | `replace`: a new captioning replaces the automatic captions a file has. `keep`: a file whose automatic captions this service stored is captioned again only with `force: true` (API and order); without it the API answers `409 auto_captions_exist` and the order ends in `captioning_failed` with `request_auto_captions_exist`, and a medium announced again is left alone |
| `MAX_TARGETS` | `20` | Most target languages in one captioning |
| `MEDIA_GRANT_SECONDS`, `MEDIA_GRANT_RENEWALS` | `3600`, `2` | Life of the read grant, and how many times it is renewed |
| `DELETED_RECORD_RETENTION_MS` | `86400000` | How long the mark of a file deleted from the mirror of the file manager is kept |
| `TIMEOUT_<STATUS>_SECONDS` | 3 days in the queues of transcription and translation, 12 hours while they run, 6 hours otherwise | How long each stage may go without progress: its order is sent again once, then the stage fails with `<stage>_timeout` |
| `SERVICES_TRANSPORT` | `bus` | `bus`, `api` or `both` |
| `FILE_MANAGER_TRANSPORT` | `bus` | `bus`: orders to the file manager on the bus; `api`: its API |
| `FILE_MANAGER_URL`, `FILE_MANAGER_KEY_FILE` | | The API of the file manager and its key: needed for `FILE_MANAGER_TRANSPORT=api`; with `bus`, used only to revoke the read grants of a captioning that ended |
| `TRANSCRIPTION_URL`, `TRANSCRIPTION_KEY_FILE`, `TRANSLATION_URL`, `TRANSLATION_KEY_FILE` | | Their APIs and keys, for `api` and `both` |
| `FILE_MANAGER_EVENT_NAMESPACE`, `TRANSCRIPTION_EVENT_NAMESPACE`, `TRANSLATION_EVENT_NAMESPACE` | `file-manager`, `transcription`, `translation` | Their namespaces on the bus |
| `POLL_INTERVAL_MS`, `POLL_MAX_INTERVAL_MS`, `POLL_FALLBACK_MS` | `15000`, `600000`, `600000` | Polling with `api` (longer as the remote work ages, up to the maximum), and the wait before polling with `both` |
| `SERVICE_TIMEOUT_MS` | `60000` | Longest wait for a call |
| `TRANSCRIPTION_MEDIA_ON_DEMAND` | `true` | By the bus, give the medium only when the transcription service asks for it (`media_requested`, `provide_media`) |
| `EVENTS_ENABLED`, `EVENT_NAMESPACE`, `EVENT_MAX_BYTES` | `true`, `captioning`, 1 MiB | Its events |
| `RABBITMQ_URL`, `EVENT_EXCHANGE`, `ORDER_QUEUE` | , `events`, `captioning.inbox` | The bus |
| `OUTBOX_ORDER_RETRY_MS`, `OUTBOX_ORDER_MAX_ATTEMPTS` | `60000`, `60` | How often an order whose receiver has no queue is tried again, and how many times before its stage fails with `<stage>_order_undelivered` |
| `ORDER_RETRY_QUEUE`, `ORDER_DEAD_LETTER_QUEUE` | `<ORDER_QUEUE>.retry`, `<ORDER_QUEUE>.dead` | Where a message waits before it is tried again, and where it goes after its last attempt; the second can be shared with other services. `node dist/main.replay.js [--limit N] [--type <routing key>]` sends its messages back to `ORDER_QUEUE` once the cause is fixed (filter by `--type` when it is shared) |
| `EVENT_SIGNING_KEY_FILE`, `EVENT_SIGNATURE_CHECK`, `EVENT_TRUSTED_KEYS_FILE` | none, `off`, none | Sign the messages of the service and check those it takes ([Securing the messages](#securing-the-messages)) |
| `EVENT_ENCRYPTION_KEY_FILE`, `EVENT_ENCRYPTION_CHECK`, `EVENT_RECIPIENT_KEYS_FILE` | none, `off`, none | Open the fields sealed for this service, and seal sensitive fields for their receivers |
| `WORKER_*`, `SWEEP_INTERVAL_MS`, `RETENTION_*` | | The worker, how often it looks for captionings past their deadline, and how long each record is kept |
| `OPERATIONS_CACHE_SECONDS` | `15` | How long the counters of the operations routes are kept |

## Access

Every route needs `Authorization: Bearer <credential>` except the health routes: a service key
made with `node dist/main.keys.js` or a JWT of a trusted issuer.

| Scope | Allows |
|---|---|
| `captionings:read` | Read the own captionings |
| `captionings:write` | Ask for and cancel captionings |
| `captionings:read_all` | Read every captioning, also those started by orders or by new files |
| `captionings:review` | Approve, transcribe again or reject any captioning in `needs_review` |
| `operations:read` | Queue and metrics |

## Events

| Event | When |
|---|---|
| `captioning_started` | A captioning was created |
| `caption_published` | A track was stored, or a caption put there by a person was kept |
| `captioning_review_required` | Every text is ready and the transcription or a translation reported something to check; its tracks are held |
| `captioning_completed` | Every track has ended, with the outcome of each |
| `captioning_failed` | The captioning cannot be completed, with a stable `reason_code` |
| `captioning_canceled` | It was canceled, by request or because its file was deleted |
| `notification_generated` | A background job ended in FAILED |

### Securing the messages

Every layer is optional and off by default; each one is turned on by itself.

| Layer | How | Off |
|---|---|---|
| TLS to the broker | `RABBITMQ_URL=amqps://…`; `NODE_EXTRA_CA_CERTS` for a private certificate authority | `amqp://` |
| Sign what the service publishes | `EVENT_SIGNING_KEY_FILE`: an Ed25519 private key in PEM; the signature travels in the headers `x-signature-key` and `x-signature` | leave it empty |
| Check what the service takes | `EVENT_SIGNATURE_CHECK=verify` rejects wrong signatures and unknown keys and takes unsigned messages; `require` also rejects unsigned ones. `EVENT_TRUSTED_KEYS_FILE` lists the trusted public keys, each optionally limited to some message types | `off` |
| Seal sensitive fields | `EVENT_RECIPIENT_KEYS_FILE` lists the X25519 public key of each receiver by namespace; a sensitive field is sealed for its receiver when its key is there | leave it empty |
| Open sealed fields | `EVENT_ENCRYPTION_KEY_FILE`: one or more X25519 private keys in PEM. `EVENT_ENCRYPTION_CHECK=require` rejects a message whose expected sealed fields came in clear | `off` |

Sensitive fields: `grant.url` of `read_grant_issued`, sealed by the file manager for this service, and `media.url` of `transcribe_media`, sealed by this service for transcription when `EVENT_RECIPIENT_KEYS_FILE` has its key. Every service bound to `read_grant_issued` sees the event, which is why the address goes sealed.

`node dist/main.keys.js --event-keys --namespace <EVENT_NAMESPACE>` prints both private keys
and the entries the other services add to their files. The signing key may sign the events
of its namespace; a service that sends orders to others lists every type with `--types`
(for example `--types captioning.*,transcription.transcribe_media`). Keys are named by their fingerprint,
so a key is rotated by listing the new one next to the old one and restarting. A rejected
message is acknowledged and logged, never retried. On RabbitMQ, give every service its own
user, with write permission on the exchange and read permission only on its own queues.

## Development

```bash
npm ci
docker compose -f tests/compose.yaml up -d   # PostgreSQL and RabbitMQ
npm run lint && npm run typecheck
node tools/validate-contracts.mjs
node tools/build-postman.mjs                 # the Postman collection, written from the OpenAPI document
npx vitest run
```

The tests talk to stand-ins for the file manager, transcription and translation with the same
routes (`tests/support/fake-services.ts`), and to a real RabbitMQ. On Windows run vitest from
PowerShell.

## Documentation

The full documentation is published on the Didactika documentation site, in English
and Spanish, from `docs/en` and `docs/es`:

- [Getting started](docs/en/getting-started/overview.md): what the service does,
  installation and a first request.
- [Concepts](docs/en/concepts/how-it-works.md) and [guides](docs/en/guides/caption-a-file-on-demand.md):
  the flow of a captioning, transports, tracks and languages, connecting the three
  services, deployment and operation.
- [Postman](docs/en/guides/postman.md): the collection in `docs/_assets/postman/`, built
  from the OpenAPI document.
- [Reference](docs/en/reference/api.md): API, events, errors and every environment variable.
- [Performance](docs/en/studies/performance.md): the whole chain measured with the other services.
- [Technical documentation](docs/en/technical/README.md): the RUP model of the service
  (domain, requirements, analysis, design and implementation), one card per use case.
- [OpenAPI](docs/api/openapi.yaml) and [AsyncAPI](docs/api/asyncapi.yaml)
- [Changelog](CHANGELOG.md)
