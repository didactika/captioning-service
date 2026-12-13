---
id: UC-007
name: operateService
title: Operate the service
actor: Operator
package: Operations
status: draft
origin: code
sourceOfTruth: code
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
| Package | Operations |
| Goal | Watch health, the queue and the metrics, and keep data within its retention. |
| Type | Primary, supporting |
| Level | User goal |
| Requirement | RF-011, RF-012 |
| Domain entities | Job, Call log, Captioning |

## Context

Whoever runs the service checks that it is alive and ready, how much work waits and how long it takes. The service deletes old data by itself and raises an alert when work fails for good.

## Preconditions

- For the operations routes, a credential with `operations:read`. The health routes are open.

## Postconditions

- Success: The operator has the figures; old data is deleted; failed work is reported.
- Failure: A database that does not answer makes `/health/ready` answer `503`.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 | Reads `/health/live` and `/health/ready`. | Answers whether the process lives and whether the database answers. |
| 2 | Reads `/v1/operations/queue` and `/v1/operations/metrics`. | Counts the jobs by type and status and the durations of the last hour, as JSON or Prometheus text. |
| 3 |  | Every `RETENTION_INTERVAL_MS` deletes what passed its retention, in batches of 5,000. |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 1 | The database does not answer. | Answers `503`. | End |
| A2 | 3 | A job ends in `FAILED`. | Fails its track (one-track jobs) or its captioning, and publishes `notification_generated`. | End |

## Business rules

| ID | Rule |
| --- | --- |
| RN-016 | A job that runs out of attempts fails its track or its captioning and raises `notification_generated` in the same transaction. |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)
