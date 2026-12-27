---
title: Environment variables
summary: Every variable of the four processes, of the migration and of the Compose file, with its default, who reads it, the values it accepts and when to change it.
order: 10
---

The service is configured only through environment variables. This page lists all of them.

How to read the tables:

- **Read by** names the processes that use the variable: `api`, `worker`, `subscriber`, `publisher`, `migrate` (the migration image) or `keys` (the command that creates keys). "All" means the four processes. Each process validates only the groups of variables it needs, and never asks for a variable it does not use.
- **Default** is the value used when the variable is not set. An empty value counts as not set. "None" means there is no default; "required" means the process does not start without it.
- Every process checks its variables when it starts. With a missing or wrong value it stops at once and lists every problem.
- Lists are written as values separated by commas, without spaces around them being significant.
- Yes-or-no values are written `true` or `false`.

In the Compose setup every process reads `captioning-service.env`. In Kubernetes they come from the config map `captioning-service-config` and the secret `captioning-service-env`.

## Service

| Variable | Default | Read by | Values | What it does |
|---|---|---|---|---|
| `SERVICE_NAME` | `captioning-service` | All, `keys` | Text | The name of the service. It changes no behaviour in this version |
| `SERVICE_ENVIRONMENT` | `production` | All, `keys` | `development`, `test`, `production` | The kind of environment. It sets the default log level, and outside `production` the processes also read a `.env` file. The image sets `production`; leave it so in any deployment |
| `SERVICE_LOG_LEVEL` | `INFO` in production, `DEBUG` otherwise | All, `keys` | `ERROR`, `WARN`, `INFO`, `DEBUG`, `VERBOSE`, `NONE` | How much each process writes to its log. Raise it to `DEBUG` to investigate a problem, which also shows why jobs were skipped; `NONE` silences the log |

Each process sets `RUNTIME_NAME` by itself when it starts, to `api`, `worker`, `subscriber` or `publisher`; do not set it. The image sets `NODE_ENV=production`.

## Database

| Variable | Default | Read by | Values | What it does |
|---|---|---|---|---|
| `DATABASE_URL` | Built from the `DB_*` variables | All, `migrate` | An address starting with `postgres://` or `postgresql://` | The PostgreSQL database of the service. Set it, or set the `DB_*` variables below |
| `DB_HOST` | `localhost` | All, `migrate` | Host name | Host of the database, used only when `DATABASE_URL` is not set |
| `DB_PORT` | `5432` | All, `migrate` | Port | Port of the database, used only when `DATABASE_URL` is not set |
| `DB_NAME` | `captioning` | All, `migrate` | Text | Name of the database, used only when `DATABASE_URL` is not set |
| `DB_USERNAME` | `postgres` | All, `migrate` | Text | User, used only when `DATABASE_URL` is not set |
| `DB_PASSWORD` | `postgres` | All, `migrate` | Text | Password, used only when `DATABASE_URL` is not set. Always change it |
| `DB_PGBOUNCER` | Not set | All, `migrate` | `true` | Set it when `DB_HOST` is a PgBouncer in transaction mode. Written into the address only when `DATABASE_URL` is not set. Every connection opens with `jit=off` unless the address is behind a PgBouncer (this variable, or `pgbouncer=true` in `DATABASE_URL`), which refuses that startup option: there, turn JIT off for the role (`ALTER ROLE ... SET jit = off`) |
| `DB_CONNECTION_LIMIT` | `10` | All, `migrate` | Whole number, at least 1 | The largest number of connections in the pool of each process. Taken from this variable, or else from `connection_limit` in `DATABASE_URL`, or else 10. Raise it for a worker with a high `WORKER_CONCURRENCY`. Also written into the composed address, which the migration uses |
| `DB_POOL_TIMEOUT` | `20` | All, `migrate` | Seconds, at least 0 | How long a query waits for a free connection of the pool; `0` waits without limit. Taken from this variable, or else from `pool_timeout` in `DATABASE_URL`, or else 20. Also written into the composed address |
| `DB_TRANSACTION_MAX_WAIT_MS` | `30000` | All | Whole number, at least 1 | Longest wait to start a database transaction |
| `DB_TRANSACTION_TIMEOUT_MS` | `300000` | All | Whole number, at least 1 | Longest duration of a database transaction |

## API

| Variable | Default | Read by | Values | What it does |
|---|---|---|---|---|
| `PUBLIC_BASE_URL` | Required | `api` | An `http://` or `https://` address | The address clients reach the service at. It builds the `type` of every error, such as `https://captioning.example.org/problems/not-found`. A trailing slash is removed |
| `APP_PORT` | `3000` | `api` | 1 to 65535 | Port the API listens on |
| `RATE_LIMIT_PER_MINUTE` | `600` | `api` | Whole number, at least 1 | Requests per minute allowed to one identity, and failed authentications per minute allowed to one address. Above it the API answers `429 rate_limited` |
| `BODY_LIMIT_BYTES` | `16777216` | `api` | Whole number, at least 1024 | Largest request body, 16 MiB by default. The bodies of this API are small; lower it if you wish |
| `TRUST_PROXY` | `false` | `api` | `true`, `false` | Read the address of the client from the headers a reverse proxy adds. Set it to `true` only when the API is behind a proxy you control; otherwise callers could forge their address. The Kubernetes example sets `true` |
| `CORS_ORIGINS` | Empty | `api` | Origins separated by commas | Web origins whose pages may call the API from a browser. Empty keeps that access off |
| `EXTENSION_MODULES` | Empty | `api` | Names separated by commas | Extension modules to load from `src/modules/extensions/<name>/`. The service ships none; leave it empty unless you built your own |
| `CONTRACTS_DIR` | `docs/api` | `api` | A directory | Where `openapi.yaml` and `asyncapi.yaml` are read from to serve them at `/v1/openapi.*` and `/v1/asyncapi.*`. The image carries them at the default place |
| `OPERATIONS_CACHE_SECONDS` | `15` | `api` | 0 to 3600 | How long the counters of `/v1/operations/queue` and `/v1/operations/metrics` are kept before they are counted again, per process; `0` counts every time |

## Access

| Variable | Default | Read by | Values | What it does |
|---|---|---|---|---|
| `AUTH_KEYS_FILE` | None | `api` | Path of a file | The JSON file of service keys. At least this or `AUTH_JWT_ISSUER` must be set. The examples use `/run/secrets/captioning-service/keys.json` |
| `AUTH_KEYS_RELOAD_SECONDS` | `30` | `api` | Whole number, at least 1 | How often, at most, the keys file is checked for changes. A lower value makes a revoked key stop sooner |
| `AUTH_JWT_ISSUER` | None | `api` | Text | The issuer of the tokens accepted, compared with the `iss` claim. Setting it switches tokens on |
| `AUTH_JWT_AUDIENCE` | None | `api` | Text | The audience the tokens must name, compared with `aud`. Required with `AUTH_JWT_ISSUER` |
| `AUTH_JWT_JWKS_URL` | None | `api` | An `http://` or `https://` address | Where the issuer publishes its public keys. This or `AUTH_JWT_PUBLIC_KEY_FILE` is required with `AUTH_JWT_ISSUER` |
| `AUTH_JWT_PUBLIC_KEY_FILE` | None | `api` | Path of a file | A file with the public key of the issuer, as JWKS or PEM. Use it when the service cannot reach the issuer |
| `AUTH_JWT_ALGORITHMS` | `RS256,PS256,ES256,EdDSA` | `api` | Names separated by commas | Signature algorithms accepted. Narrow it to the one your issuer uses |
| `AUTH_JWT_SCOPE_CLAIM` | `scope` | `api` | Text | Name of the claim that carries the scopes. Change it when your issuer uses another name |

## Captioning

| Variable | Default | Read by | Values | What it does |
|---|---|---|---|---|
| `AUTO_CAPTION` | `true` | `api`, `worker`, `subscriber` | `true`, `false` | Caption every new medium the file manager announces with `file_available`. With `false`, every captioning is asked for through the API or the order `caption_file`. Acted on by the subscriber |
| `CAPTION_MEDIA_TYPES` | `video/,audio/` | `api`, `worker`, `subscriber` | Prefixes separated by commas | Media types captioned on their own: a file whose media type begins with one of them. Narrow it, for example to `video/`, to leave audio files alone |
| `DEFAULT_TARGET_LANGUAGES` | Empty | `api`, `worker`, `subscriber` | Language codes separated by commas | The languages every file is captioned into, besides that of its speech, when a request names none and for every new medium. Empty gives only the original track. Codes are turned to lower case |
| `CAPTION_KEY_TEMPLATE` | `{language}-auto` | `api`, `worker`, `subscriber` | Text of 1 to 100 characters with `{language}` | The key of each automatic track in the file manager: `es-auto`. It must contain `{language}` and give keys of letters, digits and `_ . : -`, starting with a letter or a digit; it is checked at start-up with `es` and `pt-br`. Change it to name tracks otherwise; tracks already stored keep their names |
| `CAPTION_LABEL_TEMPLATE` | `{language_name} (auto)` | `api`, `worker`, `subscriber` | Text of 1 to 120 characters | The label of each automatic track: `Español (auto)`. `{language}` is the code and `{language_name}` the name of the language in that language. In an environment file, quote the value because of the space |
| `EXISTING_AUTO_CAPTIONS` | `replace` | `api`, `worker`, `subscriber` | `replace`, `keep` | What a new captioning does with the automatic captions a file has. `replace`: they are replaced. `keep`: a file whose automatic captions this service stored is captioned again only with `force: true`; the API answers `409 auto_captions_exist`, the order ends in `captioning_failed` and a medium announced again is left alone |
| `EXISTING_MANUAL_CAPTIONS` | `use` | `api`, `worker`, `subscriber` | `use`, `ignore` | `use`: when the file has a caption a person wrote in the language of the speech, the other languages are translated from it and no automatic track is written in that language; with `source_language` nothing is transcribed. `ignore`: the audio is always transcribed. See [Tracks and languages](../concepts/tracks-and-languages.md) |
| `MANUAL_CAPTION_WAIT_SECONDS` | `300` | `worker` | 1 to 86400 | With `FILE_MANAGER_TRANSPORT=bus`, how long the answer to `read_attachment` is waited for; after that the captioning goes on from the transcription |
| `MAX_TARGETS` | `20` | `api`, `worker`, `subscriber` | 1 to 200 | The most target languages in one captioning. The API refuses more with `422 too_many_languages`; an order ends in `captioning_failed` with `request_too_many_languages`; automatic captioning uses the first `MAX_TARGETS` of `DEFAULT_TARGET_LANGUAGES` |
| `MEDIA_GRANT_RENEWALS` | `2` | `api`, `worker`, `subscriber` | 0 to 20 | How many times a read grant is asked for again: after the transcription service answers `media_access_denied`, or after the file manager refuses a grant with a retryable reason. After the last one the captioning fails |
| `TIMEOUT_WAITING_SECONDS` | `21600` | `api`, `worker`, `subscriber` | 60 or more | How long a captioning may stay `waiting` without progress (a read grant, the caption of a person, its start job) |
| `TIMEOUT_TRANSCRIPTION_REQUESTED_SECONDS` | `259200` | `api`, `worker`, `subscriber` | 60 or more | How long it may wait in the queue of the transcription service without progress. Generous: that queue can be hours long. `media_requested` starts it again |
| `TIMEOUT_TRANSCRIBING_SECONDS` | `43200` | `api`, `worker`, `subscriber` | 60 or more | How long a transcription may run without progress (`language_detected`, a part of the result) |
| `TIMEOUT_TRANSCRIBED_SECONDS` | `21600` | `api`, `worker`, `subscriber` | 60 or more | How long the transcript may wait for the translation to be asked for |
| `TIMEOUT_TRANSLATION_REQUESTED_SECONDS` | `259200` | `api`, `worker`, `subscriber` | 60 or more | How long it may wait in the queue of the translation service without progress |
| `TIMEOUT_TRANSLATING_SECONDS` | `43200` | `api`, `worker`, `subscriber` | 60 or more | How long a translation may run without a part of a result |
| `TIMEOUT_PUBLISHING_SECONDS` | `21600` | `api`, `worker`, `subscriber` | 60 or more | How long the stores of the tracks may go unanswered. Past any of these, the order of the stage is sent again once; past the next, the stage fails with `<stage>_timeout`. `needs_review` has no deadline: it waits for a person |

## Transports and namespaces

These are validated by `api`, `worker` and `subscriber`; give the three processes the same values. A cancellation, which any of them may apply, decides from `SERVICES_TRANSPORT` whether to send cancel orders or to queue a `REMOTE_CANCELLATION` job.

| Variable | Default | Read by | Values | What it does |
|---|---|---|---|---|
| `SERVICES_TRANSPORT` | `bus` | `api`, `worker`, `subscriber` | `bus`, `api`, `both` | How the transcription and translation services are reached: orders and events, their API with polling, or orders with the API as a fallback. See [Transports](page:concepts/transports). With `api` or `both` the worker needs `TRANSCRIPTION_URL` and `TRANSLATION_URL` |
| `FILE_MANAGER_REVOKES_BY_BUS` | `false` | `api`, `worker`, `subscriber` | `true`, `false` | With `FILE_MANAGER_TRANSPORT=bus`, revoke the read grants of a captioning that ended with the order `revoke_read_grant`, in the transaction that ends it. Turn it on once the contract of the file manager deployed lists that order. Off, the grants are revoked through the API of the file manager when `FILE_MANAGER_URL` is set, and otherwise expire after `MEDIA_GRANT_SECONDS` |
| `FILE_MANAGER_TRANSPORT` | `bus` | `api`, `worker`, `subscriber` | `bus`, `api` | How the file manager is reached: the orders `issue_read_grant`, `read_attachment` and `store_attachment` on the bus, or its API. The subscriber binds the answers of the file manager only with `bus`. With `api` the worker needs `FILE_MANAGER_URL` |
| `FILE_MANAGER_EVENT_NAMESPACE` | `file-manager` | `api`, `worker`, `subscriber` | Lowercase letters, digits, `.`, `-`, `_` | The namespace of the file manager on the bus: the routing keys of its events and of the orders sent to it. Must equal its `EVENT_NAMESPACE` |
| `TRANSCRIPTION_EVENT_NAMESPACE` | `transcription` | `api`, `worker`, `subscriber` | Same | The namespace of the transcription service. Also the namespace whose recipient key seals `media.url` |
| `TRANSLATION_EVENT_NAMESPACE` | `translation` | `api`, `worker`, `subscriber` | Same | The namespace of the translation service |

## The other services

The worker checks these when it starts, together with the transports and `EVENTS_ENABLED`, and does not start when:

- `FILE_MANAGER_TRANSPORT=api` and `FILE_MANAGER_URL` is missing;
- `FILE_MANAGER_REVOKES_BY_BUS=true` and `FILE_MANAGER_TRANSPORT` is not `bus`;
- `SERVICES_TRANSPORT` is `api` or `both` and `TRANSCRIPTION_URL` or `TRANSLATION_URL` is missing;
- `EVENTS_ENABLED=false` while `SERVICES_TRANSPORT` is not `api` or `FILE_MANAGER_TRANSPORT` is not `api`.

| Variable | Default | Read by | Values | What it does |
|---|---|---|---|---|
| `FILE_MANAGER_URL` | None | `worker` | An `http://` or `https://` address | The API of the file manager. Required with `FILE_MANAGER_TRANSPORT=api`; with `bus` it is used only to revoke grants while `FILE_MANAGER_REVOKES_BY_BUS` is `false` |
| `FILE_MANAGER_KEY_FILE` | None | `worker` | Path of a file | File with the service key the file manager gave this service, with `files:read`, `grants:create` and `attachments:write`. Read when the worker starts, whenever `FILE_MANAGER_URL` is set |
| `FILE_MANAGER_KEY` | None | `worker` | Text | The key itself, read when `FILE_MANAGER_URL` is set and `FILE_MANAGER_KEY_FILE` is not. Prefer the file |
| `TRANSCRIPTION_URL` | None | `worker` | An `http://` or `https://` address | The API of the transcription service. Required with `SERVICES_TRANSPORT` `api` or `both` |
| `TRANSCRIPTION_KEY_FILE` | None | `worker` | Path of a file | File with the key of the transcription service, with `transcriptions:read` and `transcriptions:write`. Read only with `SERVICES_TRANSPORT` `api` or `both` |
| `TRANSCRIPTION_KEY` | None | `worker` | Text | The key itself, read only with `api` or `both` and when `TRANSCRIPTION_KEY_FILE` is not set |
| `TRANSLATION_URL` | None | `worker` | An `http://` or `https://` address | The API of the translation service. Required with `SERVICES_TRANSPORT` `api` or `both` |
| `TRANSLATION_KEY_FILE` | None | `worker` | Path of a file | File with the key of the translation service, with `translations:read` and `translations:write`. Read only with `SERVICES_TRANSPORT` `api` or `both` |
| `TRANSLATION_KEY` | None | `worker` | Text | The key itself, read only with `api` or `both` and when `TRANSLATION_KEY_FILE` is not set |
| `SERVICE_TIMEOUT_MS` | `60000` | `worker` | Whole number, at least 1000 | Longest wait for one call to another service. A call that takes longer counts as failed and is tried again |
| `POLL_INTERVAL_MS` | `15000` | `worker` | Whole number, at least 100 | With `api` and `both`: how often a transcription or translation is read, plus up to half of it at random. Lower gives results sooner and more calls. A remote request older than ten times this is read every tenth of its age |
| `POLL_MAX_INTERVAL_MS` | `600000` | `worker` | Whole number, at least 100 | The longest wait between two reads of a remote request, however old it is |
| `POLL_FALLBACK_MS` | `600000` | `worker` | Whole number, at least 1000 | With `both`: how long the events have before the API is polled. Set it above the time most transcriptions take, so that the poll only recovers lost messages |
| `MEDIA_GRANT_SECONDS` | `3600` | `worker` | 60 to 604800 | Life of a read grant of the audio, one hour by default. It must cover the time a transcription may wait in the queue of the transcription service before it reads the audio. Lower it to shorten the life of the address |
| `TRANSCRIPTION_MEDIA_ON_DEMAND` | `true` | `worker` | `true`, `false` | By the bus, `transcribe_media` goes without the address of the medium; the transcription service asks for it with `media_requested` when its turn comes, and a read grant of `MEDIA_GRANT_SECONDS` is made then and given with `provide_media`. Only a few grants are ever open. `false`: the grant is made first and sent with the order (for a transcription service without `provide_media`) |
| `DELETED_RECORD_RETENTION_MS` | `86400000` | `api`, `worker`, `subscriber` | 60000 or more | How long the mark of a file deleted from the mirror of the file manager is kept after the `fired_at` of `file_deleted`, a day by default: an older event of the file that arrives meanwhile is discarded, and a captioning of the file fails at its start with `file_manager_file_deleted`. The retention of the `worker` sweeps the marks that expired |

## Events

| Variable | Default | Read by | Values | What it does |
|---|---|---|---|---|
| `EVENTS_ENABLED` | `true` | All | `true`, `false` | Write events and orders to the outbox. With `false` nothing is written: no events, and no orders to the other services. The worker refuses `false` unless `SERVICES_TRANSPORT=api` and `FILE_MANAGER_TRANSPORT=api`. See [Transports](page:concepts/transports) |
| `EVENT_NAMESPACE` | `captioning` | All | Lowercase letters, digits, `.`, `-`, `_` | The first part of the routing keys of this service: its events, the orders it takes, and the `requester` the file manager answers to. Change it only together with every system that sends orders here or listens to the events |
| `EVENT_MAX_BYTES` | `1048576` | All | Whole number, at least 4096 | The largest message the service writes, 1 MiB by default, measured as JSON in UTF-8. The orders `translate_content` and `store_attachment` carry a whole transcript or track; a message over the limit is not written and its job fails. Raise it for very long media, within the limits of the broker |

## Message bus

| Variable | Default | Read by | Values | What it does |
|---|---|---|---|---|
| `RABBITMQ_URL` | Required | `subscriber`, `publisher` | An `amqp://` or `amqps://` address with user, password and virtual host | The broker. Use `amqps://` so that messages travel encrypted |
| `EVENT_EXCHANGE` | `events` | `subscriber`, `publisher` | Lowercase letters, digits, `.`, `-`, `_` | The topic exchange shared with the other services |
| `PUBLISH_INTERVAL_MS` | `2000` | `publisher` | Whole number, at least 100 | How often the publisher reads the outbox. Lower makes events and orders leave sooner |
| `PUBLISH_BATCH_SIZE` | `100` | `publisher` | 1 to 10000 | Messages sent at most at each reading |
| `OUTBOX_ORDER_RETRY_MS` | `60000` | `publisher` | 1000 or more | Wait before an order is sent again when its receiver has no queue yet. A fact of the service that nobody listens to is not sent again: it counts as published |
| `OUTBOX_ORDER_MAX_ATTEMPTS` | `60` | `publisher` | 1 to 10000 | How many times an order whose receiver has no queue is tried before it is given up; the worker then fails its stage with `<stage>_order_undelivered` |
| `RESILIENTMQ_METRICS_ENABLED` | `true` | `subscriber`, `publisher` | `true`, `false` | Record the messaging metrics shown by `GET /v1/operations/metrics` |
| `ORDER_QUEUE` | `captioning.inbox` | `subscriber` | Lowercase letters, digits, `.`, `-`, `_` | The queue the subscriber reads its orders and the events of the other services from |
| `ORDER_RETRY_QUEUE` | `<ORDER_QUEUE>.retry` | `subscriber` | Lowercase letters, digits, `.`, `-`, `_` | Queue where a message that could not be stored waits `ORDER_RETRY_DELAY_MS` before it is tried again |
| `ORDER_DEAD_LETTER_QUEUE` | `<ORDER_QUEUE>.dead` | `subscriber` | Lowercase letters, digits, `.`, `-`, `_` | Queue of the messages that ran out of attempts. It can be one queue shared with other services |
| `ORDER_PREFETCH` | `16` | `subscriber` | 1 to 1000 | Messages the subscriber holds at once |
| `ORDER_MAX_ATTEMPTS` | `5` | `subscriber` | 1 to 100 | Attempts to store a message before it goes to `ORDER_DEAD_LETTER_QUEUE` |
| `ORDER_RETRY_DELAY_MS` | `10000` | `subscriber` | Whole number, at least 100 | How long a message that could not be stored waits in `ORDER_RETRY_QUEUE` |

`NODE_EXTRA_CA_CERTS`, a variable of Node.js itself, points at a file of certificates to trust; set it in the subscriber and the publisher when the certificate of the broker comes from a private certificate authority. The worker needs it too when an API of another service uses such a certificate.

## Message security

Every variable here is validated by `api`, `worker` and `subscriber`, which load the files at start-up. The column **Acted on by** says which process uses each.

| Variable | Default | Acted on by | Values | What it does |
|---|---|---|---|---|
| `EVENT_SIGNING_KEY_FILE` | Empty | `api`, `worker`, `subscriber` | Path of a file with an Ed25519 private key in PEM | Signs every message the service writes to its outbox. Empty: messages go unsigned |
| `EVENT_SIGNATURE_CHECK` | `off` | `subscriber` | `off`, `verify`, `require` | How the signatures of the messages taken are checked. `verify` rejects wrong signatures and unknown keys and takes unsigned messages; `require` also rejects unsigned ones. Needs `EVENT_TRUSTED_KEYS_FILE` unless `off` |
| `EVENT_TRUSTED_KEYS_FILE` | Empty | `subscriber` | Path of a JSON file `{"keys": [{"name", "public_key", "types"}]}` | The public keys trusted to sign, each optionally limited to some message types (`file-manager.*`, `captioning.caption_file`) |
| `EVENT_ENCRYPTION_KEY_FILE` | Empty | `subscriber` | Path of a file with one or more X25519 private keys in PEM | Opens the fields sealed for this service, such as `grant.url` of `read_grant_issued`. Several keys allow a rotation |
| `EVENT_ENCRYPTION_CHECK` | `off` | `subscriber` | `off`, `require` | `require` rejects a `read_grant_issued` whose `grant.url` came in clear. Needs `EVENT_ENCRYPTION_KEY_FILE` |
| `EVENT_RECIPIENT_KEYS_FILE` | Empty | `worker` | Path of a JSON file `{"keys": [{"namespace", "public_key"}]}` | The X25519 public keys of the receivers, by namespace. With an entry for `TRANSCRIPTION_EVENT_NAMESPACE`, `media.url` of `transcribe_media` is sealed for the transcription service |

## Worker

| Variable | Default | Read by | Values | What it does |
|---|---|---|---|---|
| `WORKER_POLL_MIN_MS` | `500` | `worker` | Whole number, at least 50 | The first wait after the queue empties |
| `WORKER_POLL_MAX_MS` | `5000` | `worker` | Whole number, at least 100 | The longest wait between looks at an empty queue; the wait doubles from the minimum up to it |
| `WORKER_MAX_ATTEMPTS` | `10` | `worker` | 1 to 50 | Attempts a job gets; the attempt that reaches it ends the job `FAILED`. With 10, the random waits between attempts go up to 2, 4, 8 … 512 seconds, about 8.5 minutes in all on average and 17 at most. Raise it to ride out longer outages of the other services |
| `WORKER_CONCURRENCY` | `8` | `worker` | 1 to 256 | Polls of transcriptions, polls of translations, publications of tracks, retranslations and remote cancellations that one worker runs at once, each kind on its own |
| `WORKER_PLAN_CONCURRENCY` | `2` | `worker` | 1 to 64 | Start jobs (`CAPTIONING_START`) and media provision jobs (`MEDIA_PROVISION`) one worker runs at once, each kind on its own |
| `SWEEP_INTERVAL_MS` | `60000` | `worker` | 1000 or more | How often the worker looks for captionings past their deadline, results whose parts are complete and orders nobody took |

## Retention

| Variable | Default | Read by | Values | What it does |
|---|---|---|---|---|
| `RETENTION_INTERVAL_MS` | `3600000` | `worker` | Whole number, at least 1000 | How often the worker deletes what passed its retention, one hour by default |
| `RETENTION_REQUEST_DAYS` | `30` | `worker` | Whole number, at least 1 | Days an ended captioning, its tracks and history are kept. With `EXISTING_AUTO_CAPTIONS=keep`, also how long the service remembers that a file was captioned |
| `RETENTION_TOMBSTONE_DAYS` | `365` | `worker` | Whole number, at least 1 | Days the `uuid` of a removed captioning is remembered, so that its order delivered again starts nothing |
| `RETENTION_FINISHED_JOB_DAYS` | `7` | `worker` | Whole number, at least 1 | Days a job completed, canceled or skipped is kept |
| `RETENTION_FAILED_JOB_DAYS` | `30` | `worker` | Whole number, at least 1 | Days a failed job is kept |
| `RETENTION_SERVICE_CALL_DAYS` | `30` | `worker` | Whole number, at least 1 | Days the log of calls to other services is kept |
| `RETENTION_AUDIT_DAYS` | `365` | `worker` | Whole number, at least 1 | Days the audit log is kept |
| `RETENTION_MESSAGE_DAYS` | `7` | `worker` | Whole number, at least 1 | Days the messages sent and received are kept |
| `RETENTION_METRIC_DAYS` | `30` | `worker` | Whole number, at least 1 | Days the messaging metrics are kept |

## Docker Compose

These are read by `docker compose` from the shell, not by the processes.

| Variable | Default | What it does |
|---|---|---|
| `POSTGRES_PASSWORD` | Required | Password of the PostgreSQL container. It must match the one inside `DATABASE_URL` |
| `RABBITMQ_PASSWORD` | `change-me` | Password of the RabbitMQ container, with the `events` profile. It must match the one inside `RABBITMQ_URL` |
| `CAPTIONING_IMAGE` | `ghcr.io/didactika/captioning-service:1.0.0` | The image of the four processes |
| `CAPTIONING_MIGRATE_IMAGE` | `ghcr.io/didactika/captioning-service:1.0.0-migrate` | The migration image |
| `CAPTIONING_ENV_FILE` | `./captioning-service.env` | The configuration file of the processes |
| `CAPTIONING_PORT` | `3000` | The port of the machine the API is published on |

## Kubernetes

The base sets these values in the config map `captioning-service-config`: `SERVICE_ENVIRONMENT=production`, `APP_PORT=3000`, `AUTH_KEYS_FILE=/run/secrets/captioning-service/keys.json`, `FILE_MANAGER_KEY_FILE`, `TRANSCRIPTION_KEY_FILE` and `TRANSLATION_KEY_FILE` under `/run/secrets/captioning-service-services/`, `EVENT_NAMESPACE=captioning`, `EVENT_EXCHANGE=events` and `ORDER_QUEUE=captioning.inbox`. The example overlay adds `PUBLIC_BASE_URL`, `EVENTS_ENABLED=true`, `TRUST_PROXY=true`, `WORKER_CONCURRENCY=4`, the three addresses of the other services and `DEFAULT_TARGET_LANGUAGES=en,fr,pt`, and takes `DATABASE_URL` and `RABBITMQ_URL` from the secret `captioning-service-env`.
