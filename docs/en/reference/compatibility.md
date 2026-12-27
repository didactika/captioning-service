---
title: Compatibility
summary: The versions of Node.js, PostgreSQL, RabbitMQ and the API and message contracts the service works with, what it needs from the other services, and how to upgrade.
order: 50
---

This page describes the `main` branch of the repository. The latest release, `1.0.0`, and its published images do not have the changes listed as unreleased in `CHANGELOG.md`.

## Runtime and infrastructure

| Component | Version | Notes |
|---|---|---|
| Node.js | 20.19 or later | The images use `node:24-alpine`, and the continuous integration runs on Node.js 24 |
| PostgreSQL | 17 | The version of the Compose file and of the tests |
| RabbitMQ | 4 | The version of the Compose file and of the tests. Not needed when both transports are `api` and events are off |

## Contracts

| Contract | Version | File |
|---|---|---|
| HTTP API, under `/v1` | OpenAPI 3.1.0, contract version 1.0.0 | [OpenAPI document](asset:api/openapi.yaml) |
| Messages | AsyncAPI 3.0.0, contract version 1.0.0 | [AsyncAPI document](asset:api/asyncapi.yaml) |

The contract version does not change with the unreleased breaking changes: read `CHANGELOG.md` before upgrading a client.

## The other services

The repository names no version of the file manager, transcription and translation services. What it requires is what each one must be able to do:

| Service | Must take | Otherwise |
|---|---|---|
| File manager | The rendition `audio` in a read grant through its API | A read grant through its API cannot be asked for |
| File manager | Libraries named as `{provider, external_id}` in its events and API | `file.library` cannot be read |
| File manager | The order `read_attachment`, with the file manager on the bus and `EXISTING_MANUAL_CAPTIONS=use` | Set `EXISTING_MANUAL_CAPTIONS=ignore` |
| File manager | The order `revoke_read_grant`, with `FILE_MANAGER_REVOKES_BY_BUS=true` | Set it to `false` |
| Transcription | The order `provide_media`, by the bus | Set `TRANSCRIPTION_MEDIA_ON_DEMAND=false` |
| Transcription | The options `transcript_mode` and `region_max_seconds` | A retranscription that asks for them fails with `transcription_option_unsupported` |

For translation the repository states no requirement beyond its contract.

## Upgrade from 1.0.0

1. Read the `Unreleased` section of `CHANGELOG.md`.
2. Adapt the clients of the API and the consumers of the events. Among the breaking changes: `completed_with_failures` is gone, `tracks` is renamed `languages`, `GET /v1/captionings` answers a HAL page (`data`, `pagination`, `_links`), `file.library` is an object, the failure codes are now `<stage>_<cause>`, there are new statuses, and canceling a captioning requires owning it.
3. Update the configuration:

   | Before | Now |
   |---|---|
   | `TRANSCRIPTION_MAX_IN_FLIGHT`, `TRANSLATION_MAX_IN_FLIGHT` | Removed |
   | `RETENTION_DELETED_RECORD_DAYS` | Removed |
   | `RETENTION_OUTBOUND_CALL_DAYS` | `RETENTION_SERVICE_CALL_DAYS` |
   | Metric `outbound_calls` | `service_calls` |

4. Stop the `subscriber` and the `worker`: the migration `20261216235000_mirror_deleted_record` renames a column they write.
5. Run the migration image of the new version. `1.0.0` has two migrations and `main` adds 19.
6. Start the new processes.

Two migrations can stop, and say why:

| Migration | Stops when | What to do |
|---|---|---|
| `20261215100000_drop_deleted_record` | `operations.deleted_record` holds rows | Find out where they came from before running it again |
| `20261216100100_one_active_captioning_per_file` | A file has two captionings in progress | Cancel the extra ones and run it again |

Expected result: the migration ends without errors, and `GET /health/ready` answers `200`.
