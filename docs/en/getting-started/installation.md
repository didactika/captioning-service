---
title: Installation
summary: What the service needs, how to start it with Docker Compose step by step, how to check that it runs, how to deploy it on Kubernetes and how to update it.
order: 20
---

This page installs the service from its repository. The first part uses Docker Compose on one machine; the second uses Kubernetes. Both use the files under `etc/` of the repository. The service is of little use alone: once it runs, [Connect the three services](page:guides/connect-the-three-services) wires it to the file manager, transcription and translation services.

## Requirements

| What | Why | Notes |
|---|---|---|
| Docker with the Compose plugin | Runs the containers | The Compose file is `etc/compose/docker-compose.yaml` |
| PostgreSQL | Stores captionings, tracks, the queue and the messages | The Compose file starts PostgreSQL 17. Any deployment needs one database for the service |
| RabbitMQ | Carries orders and events | Needed for automatic captioning and whenever `SERVICES_TRANSPORT` or `FILE_MANAGER_TRANSPORT` use the bus, which they do by default. The Compose file starts RabbitMQ 4 with the `events` profile. To talk to the other services by the bus, all of them must use the same broker and exchange |
| The three other services | They do the work | A file manager, a transcription service and a translation service, reachable by the bus, by their HTTP API, or both |
| Memory | Each process holds little | A study measured 78 to 96 MiB per process after captioning ten audios at once on a 32-core workstation; see [Performance](page:studies/performance). The Kubernetes base asks for 128 to 256 MiB per process |
| Keys of the other services | Only for the transports that use their APIs | A file with the service key each service gave to the captioning service |

## The images

| Image | Built from | What it holds |
|---|---|---|
| `ghcr.io/didactika/captioning-service:1.0.0` | `Dockerfile`, target `runtime` | The four processes and the `keys` command |
| `ghcr.io/didactika/captioning-service:1.0.0-migrate` | `Dockerfile`, target `migrate` | The database migrations, applied with `prisma migrate deploy` |

Both run as the user `node`, not as root. The runtime image starts the API by default (`node dist/main.api.js`); each process is chosen by its command.

> [!IMPORTANT]
> This documentation describes the `main` branch of the repository, which holds changes that the published `1.0.0` images do not have. To run what is described here, build the images from the repository: add `--build` to the `docker compose up` commands below. See [Compatibility](page:reference/compatibility).

## Docker Compose

### 1. Prepare the configuration

```bash
cd etc/compose
cp captioning-service.env.example captioning-service.env
```

`captioning-service.env` is read by `migrate`, `api`, `worker`, `subscriber` and `publisher`. The example:

| Variable | Example value | Meaning |
|---|---|---|
| `DATABASE_URL` | `postgresql://captioning:change-me@postgres:5432/captioning` | The PostgreSQL container of the Compose file |
| `PUBLIC_BASE_URL` | `http://localhost:3000` | The address of the API, used in error answers |
| `AUTH_KEYS_FILE` | `/run/secrets/captioning-service/keys.json` | The file of service keys, created in step 3 |
| `EVENTS_ENABLED`, `EVENT_NAMESPACE` | `true`, `captioning` | Events and orders on the bus |
| `RABBITMQ_URL` | `amqp://captioning:change-me@rabbitmq:5672` | The RabbitMQ container of the Compose file |
| `SERVICES_TRANSPORT`, `FILE_MANAGER_TRANSPORT` | `bus`, `bus` | Every other service is reached by orders on the bus |
| `FILE_MANAGER_REVOKES_BY_BUS` | `true` | Revoke the read grants of an ended captioning by the order `revoke_read_grant`. Set it to `false` while the file manager does not take that order |
| `FILE_MANAGER_URL`, `TRANSCRIPTION_URL`, `TRANSLATION_URL` | `https://files.example.org` and so on | The APIs of the other services. The last two are not used with `bus`; the first serves only to revoke grants when `FILE_MANAGER_REVOKES_BY_BUS` is `false`. Replace them with your addresses |
| `FILE_MANAGER_KEY_FILE`, `TRANSCRIPTION_KEY_FILE`, `TRANSLATION_KEY_FILE` | Files under `/run/secrets/captioning-service/` | The keys the other services gave you |
| `DEFAULT_TARGET_LANGUAGES` | `en,fr,pt` | Every file is captioned into English, French and Portuguese besides the language of its speech |

Every variable is described in [Environment variables](page:reference/environment-variables).

### 2. Place the keys of the other services

```bash
mkdir -p secrets
echo "svk_captioning.…" > secrets/file-manager-key
echo "svk_captioning.…" > secrets/transcription-key
echo "svk_captioning.…" > secrets/translation-key
```

The folder `secrets` is mounted read-only into every container at `/run/secrets/captioning-service`. Each file holds the service key that the file manager, the transcription service and the translation service created for the captioning service.

The worker reads the keys of transcription and translation only when `SERVICES_TRANSPORT` is `api` or `both`. It reads the key of the file manager whenever `FILE_MANAGER_URL` is set, as in the example, so keep that file or remove `FILE_MANAGER_URL` and `FILE_MANAGER_KEY_FILE` from the configuration.

### 3. Create a service key for the API

```bash
docker compose run --rm --no-deps --entrypoint node api dist/main.keys.js \
  --id admin --scopes captionings:read,captionings:write,captionings:read_all,captionings:review,operations:read
```

| Part | Meaning |
|---|---|
| `docker compose run --rm --no-deps` | Runs one container of the `api` service once, without starting the database, and removes it afterwards |
| `--entrypoint node api dist/main.keys.js` | Runs the `keys` command of the image instead of the API |
| `--id admin` | The name of the key. It becomes part of the key and identifies who made each request |
| `--scopes …` | What the key may do. These five scopes allow every call of the guides: `captionings:read_all` reads the captionings of every requester, and `captionings:review` decides about a captioning that waits for a review |

The command prints two things:

```text
Key (shown once, give it to whoever will use it):
svk_admin.…

Entry for AUTH_KEYS_FILE:
{
  "id": "admin",
  "hash": "$argon2id$…",
  "scopes": ["captionings:read", "captionings:write", "captionings:read_all", "captionings:review", "operations:read"]
}
```

Keep the key: it is not stored anywhere and cannot be shown again. Write the entry into `secrets/keys.json`, inside a list named `keys`:

```json
{
  "keys": [
    {
      "id": "admin",
      "hash": "$argon2id$…",
      "scopes": ["captionings:read", "captionings:write", "captionings:read_all", "captionings:review", "operations:read"]
    }
  ]
}
```

The file holds only the fingerprint of the key, never the key itself. [Authentication](page:guides/authentication) explains how to add, rotate and revoke keys.

### 4. Start

```bash
POSTGRES_PASSWORD=change-me docker compose --profile events up -d
```

`POSTGRES_PASSWORD` is the password of the PostgreSQL container; it must match the password inside `DATABASE_URL`. The RabbitMQ container uses `RABBITMQ_PASSWORD` (`change-me` by default), which must match the one inside `RABBITMQ_URL`. Use your own passwords in both places.

Docker Compose then:

1. starts PostgreSQL and waits until it answers;
2. runs `migrate` once, which creates the schemas and tables;
3. starts `api` and `worker` once the migration has ended;
4. with the profile `events`, starts RabbitMQ, the `subscriber` and the `publisher`.

The API listens on port 3000 of the machine (`CAPTIONING_PORT` changes it). No other process publishes a port.

> [!IMPORTANT]
> With the example configuration every other service is reached by orders on the bus, so the profile `events` is required: without the `publisher`, the orders stay in the outbox and every captioning stays `waiting`. The RabbitMQ container of the Compose file is a broker of its own; to work with the other services, point `RABBITMQ_URL` at the broker they share, and run the Compose file without that container if you wish.

To run without any message bus, both transports must use the APIs: set `SERVICES_TRANSPORT=api`, `FILE_MANAGER_TRANSPORT=api`, `EVENTS_ENABLED=false` and `AUTO_CAPTION=false`, give the three addresses and keys, and start without the profile. The worker refuses `EVENTS_ENABLED=false` with any transport on the bus, and an API transport without its address.

```bash
POSTGRES_PASSWORD=change-me docker compose up -d
```

Captionings are then asked for only through the API. See [Transports](page:concepts/transports).

### 5. Check

```bash
curl http://localhost:3000/health/ready
```

```json
{ "status": "ok", "checks": { "database": "ok" } }
```

Then check that the key works:

```bash
curl -H "authorization: Bearer svk_admin.…" http://localhost:3000/v1/operations/queue
```

A `200` with a list of job types confirms that the API and the database work. `docker compose logs worker` shows one line per job the worker runs; `docker compose logs subscriber` shows `Taking orders and events from captioning.inbox on the exchange events` once it is connected to the broker.

[First request](page:getting-started/first-request) captions a first file.

### What each file is for

| File | Purpose |
|---|---|
| `etc/compose/docker-compose.yaml` | The services `migrate`, `api`, `worker`, `subscriber`, `publisher`, `postgres` and `rabbitmq`, with a read-only root file system, no Linux capabilities and no way to gain privileges |
| `etc/compose/captioning-service.env` | The configuration of the processes and of the migration |
| `etc/compose/secrets/keys.json` | The fingerprints of the service keys of the API |
| `etc/compose/secrets/*-key` | The keys of the other services |

The Compose file also reads, from the shell, `CAPTIONING_IMAGE` and `CAPTIONING_MIGRATE_IMAGE` (the images to run), `CAPTIONING_ENV_FILE` (another configuration file) and `CAPTIONING_PORT` (the port of the API on the machine).

## Kubernetes

The folder `etc/kubernetes` holds a base and an example overlay for Kustomize.

| File | What it creates |
|---|---|
| `base/service-account.yaml` | A service account without a token mounted |
| `base/migrate-job.yaml` | A job that applies the migrations |
| `base/api-deployment.yaml` | Two copies of the API, with readiness on `/health/ready` and liveness on `/health/live` |
| `base/api-service.yaml` | A service on port 80 in front of the API |
| `base/worker-deployment.yaml` | One worker, with the keys of the other services mounted at `/run/secrets/captioning-service-services` |
| `base/subscriber-deployment.yaml`, `base/publisher-deployment.yaml` | One subscriber and one publisher |
| `base/pod-disruption-budget.yaml` | At least one API pod stays up during voluntary disruptions |
| `base/network-policy.yaml` | Only the API takes traffic, from its namespace and from the namespace `ingress`; the other pods take none |
| `base/kustomization.yaml` | The config map `captioning-service-config` and the image names |
| `overlays/example/kustomization.yaml` | The namespace `captioning-service`, the addresses of the other services, the default languages and three secrets |

The base expects three secrets, which the example overlay generates from files:

| Secret | From | Holds |
|---|---|---|
| `captioning-service-env` | `captioning-service.env` | `DATABASE_URL` and `RABBITMQ_URL` |
| `captioning-service-keys` | `secrets/keys.json` | The service keys of the API, mounted at `/run/secrets/captioning-service` |
| `captioning-service-services` | `secrets/file-manager-key`, `secrets/transcription-key`, `secrets/translation-key` | The keys of the other services, mounted in the worker |

### Steps

1. Copy the overlay and write its files:

   ```bash
   cp -r etc/kubernetes/overlays/example etc/kubernetes/overlays/production
   cd etc/kubernetes/overlays/production
   cp captioning-service.env.example captioning-service.env
   mkdir -p secrets
   ```

2. Set `DATABASE_URL` and `RABBITMQ_URL` in `captioning-service.env`, write `secrets/keys.json` as in step 3 of Docker Compose, and the three files of keys of the other services.
3. In `kustomization.yaml`, set `PUBLIC_BASE_URL`, the addresses of the other services and `DEFAULT_TARGET_LANGUAGES`, and any other variable, in the config map.
4. Apply:

   ```bash
   kubectl apply -k etc/kubernetes/overlays/production
   ```

5. Check:

   ```bash
   kubectl -n captioning-service get pods
   kubectl -n captioning-service logs deploy/captioning-service-worker
   ```

The example overlay sets `TRUST_PROXY=true`, because the API is reached through an ingress, and `WORKER_CONCURRENCY=4`. Keys for signing and sealing messages are not mounted by the base; add a secret and a volume of your own when you turn them on (see [Security](page:concepts/security)).

## Updating

1. Read `CHANGELOG.md` for the version and [Compatibility](page:reference/compatibility).
2. Run the migration image of the new version before the processes of the new version start. With Docker Compose, `docker compose pull` and `docker compose --profile events up -d` do both, because every process waits for `migrate`. With Kubernetes, change the image tags in the overlay; the migration job has the same name in every version, so delete the finished job of the previous version before applying.
3. The processes stop cleanly on `SIGTERM`: the worker finishes or hands back its jobs within ten seconds, and the subscriber and publisher finish the messages they hold. Nothing that is queued is lost: jobs and messages live in the database.
