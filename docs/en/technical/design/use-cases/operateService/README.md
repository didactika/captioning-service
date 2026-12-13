---
id: UC-007
name: operateService
title: Operate the service
status: draft
origin: code
sourceOfTruth: code
---

# UC-007 Operate the service — design realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/operateService/README.md) | [Analysis](../../../analysis/use-cases/operateService/README.md) | **Design** | [Implementation](../../../implementation/use-cases/operateService/README.md) | [Tests](../../../implementation/use-cases/operateService/README.md#tests) |

Analysis: [README](../../../analysis/use-cases/operateService/README.md)

## Elements

| Design element | Kind | Code target |
| --- | --- | --- |
| `OperationsController`, `OperationsService` | HTTP route, service | `src/modules/operations/` |
| `ServiceWorker` | worker | `src/modules/worker/service.worker.ts` |
| `RetentionRunner` | job runner | `src/modules/worker/runners/retention.runner.ts` |

## Sequence

![Sequence](./sequence.svg)

## Contracts

| Operation | Input | Output | Errors |
| --- | --- | --- | --- |
| `GET /health/live`, `GET /health/ready` |  | `200` or `503` |  |
| `GET /v1/operations/queue` |  | `200` jobs by type and status | `401`, `403` |
| `GET /v1/operations/metrics` | `Accept` | `200` JSON or Prometheus text | `401`, `403` |
| `<namespace>.notification_generated` |  | `notification` (`kind`, `severity`, `details`) |  |

## Data touched

| Table or entity | Operation |
| --- | --- |
| `operations.process_queue` | read, insert `RETENTION_CLEANUP`, delete |
| `operations.webservice_log`, `audit_log`, `deleted_record` | read, delete |
| `captioning.captioning` | delete ended ones past retention |
| `resilientmq.*` | delete past retention |
