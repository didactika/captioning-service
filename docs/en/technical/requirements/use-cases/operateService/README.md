---
id: UC-007
name: operateService
title: Operate the service
actor: Operator
package: Operations
status: draft
origin: code
sourceOfTruth: code
entryPoints: main.api, main.worker, main.subscriber, main.publisher, main.replay, GET /v1/openapi.json, GET /v1/openapi.yaml, GET /v1/asyncapi.json, GET /v1/asyncapi.yaml, GET /v1/operations/queue, GET /v1/operations/metrics, GET /health/live, GET /health/ready, RETENTION_CLEANUP
requirement: RF-011, RF-012
includes: 
extends: 
---

# UC-007 Operate the service

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | **Requirements** | [Analysis](../../../analysis/use-cases/operateService/README.md) | [Design](../../../design/use-cases/operateService/README.md) | [Implementation](../../../implementation/use-cases/operateService/README.md) | [Tests](../../../implementation/use-cases/operateService/README.md#tests) |

## Use-case information

| Field | Value |
| --- | --- |
| Actor | Operator |
| Secondary actors | Monitoring (Prometheus or a probe of Kubernetes), message broker |
| Package | Operations |
| Goal | Watch health, the queue and the metrics, hear the alerts, keep data within its retention and recover messages set aside. |
| Type | Primary, supporting |
| Level | User goal |
| Trigger | A probe or a person reads the routes of health and operations; the worker runs the retention every `RETENTION_INTERVAL_MS`; a job runs out of attempts; the operator runs `replay`. |
| Requirement | RF-011, RF-012 |
| Domain entities | Job, Call log, Captioning, Message |

## Context

Whoever runs the service checks that it is alive and ready, how much work waits, and how long it takes. The service deletes old data by itself and raises an alert when work fails for good. Messages that could not be stored wait in a dead queue until the operator sends them back. Captionings in `needs_review` have no deadline, so the operator watches how many wait for a person.

## Stakeholders and interests

| Stakeholder | Interest |
| --- | --- |
| Operator | Sees a problem before the requesters do, and can recover from it without editing the database. |
| Requesters | Their failed work is reported, not silently dropped. |
| Data protection | Nothing is kept past its retention. |

## Preconditions

- For the operations routes, a credential with `operations:read`. The health routes are open.

## Postconditions

- Success: The operator has the figures; old data is deleted; failed work is reported as `notification_generated`.
- Failure: A database that does not answer makes `/health/ready` answer `503`.
- Minimal guarantee: The health routes never need a credential and are never rate limited.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 | Reads `/health/live`. | Answers `200` while the process lives. |
| 2 | Reads `/health/ready`. | Answers `200` when the database answers. |
| 3 | Reads `/v1/operations/queue`. | Counts the jobs by type and status, with the age of the oldest pending one. |
| 4 | Reads `/v1/operations/metrics`, in JSON or with `Accept: text/plain`. | Answers the figures of the last hour: messages, jobs and calls to the other services. With `text/plain` it uses the Prometheus format. |
| 5 | Lists `GET /v1/captionings?status=needs_review`. | Shows how many captionings wait for a review ([Follow captionings](../followCaptioning/README.md)). |
| 6 |  | Every `RETENTION_INTERVAL_MS`, deletes what passed its retention in batches of 5,000, each kind of record by its own job. |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 6 | A job ends in `FAILED`. | Fails its track (one-track jobs) or its captioning, and publishes `notification_generated` (`captioning_job_failed`) in the same transaction. | End |
| A2 | 6 | The other services could never be told of a cancellation. | Publishes `notification_generated` (`remote_cancel_undelivered`). | End |
| A3 | 6 | Another service does not accept the key of this one. | The job waits without failing, and the operators are told once. | End |
| A4 | 1 | Messages wait in `ORDER_DEAD_LETTER_QUEUE` and their cause is fixed. | The operator runs `replay` (`--limit`, `--type`). The messages go back to `ORDER_QUEUE`, their inbox lines are reopened, and they are applied. | End |

## Exception flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| E1 | 2 | The database does not answer. | Answers `503 {"status": "unavailable", ...}`. | End |
| E2 | 3 | No credential, or one without `operations:read`. | Answers `401` or `403`. | End |

## Business rules

| ID | Rule |
| --- | --- |
| RN-016 | A job that runs out of attempts fails its track or its captioning and raises `notification_generated` in the same transaction. |
| RN-021 | A captioning in `needs_review` has no deadline; only a person moves it. |

## Special requirements

| Requirement | How it constrains this use case |
| --- | --- |
| RNF-008 Operability | Each process validates only its variables and stops at start with every problem listed. |
| RNF-006 Security | `operations:read` for the operations routes; the health routes are open. |
| RNF-002 Reliability | Leases and attempts by the database clock; a lost run counts as an attempt. |

## Extension points

None.

## Scenarios

| ID | Path | Expected outcome | Covered by |
| --- | --- | --- | --- |
| S1 | Step 6 | Removes what passed its retention. | `tests/integration/worker.spec.ts:28` |
| S2 | A1 | A track fails when its publication runs out of attempts; the whole captioning when its start does. | `tests/integration/worker.spec.ts:62`, `:78` |
| S3 | A1 | A job that keeps asking to be tried again is given up at the ceiling. | `tests/integration/worker.spec.ts:90` |
| S4 | A2 | `remote_cancel_undelivered` once the other services could never be told. | `tests/integration/api-transport-requests.spec.ts:153` |
| S5 | A3 | Waits without failing and tells the operators once. | `tests/integration/api-transport-requests.spec.ts:90` |
| S6 | A4 | A message that failed every attempt is applied once replayed. | `tests/integration/dead-letter-replay.spec.ts:81` |
| S7 | Steps 1, 2 | Health routes open without a credential and never limited. | `tests/integration/api-hardening.spec.ts:169`, `tests/integration/rate-limits.spec.ts:51` |
| S8 | Leases | A lost run counts as an attempt, by the database clock. | `tests/integration/queue-leases.spec.ts:51` |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)
