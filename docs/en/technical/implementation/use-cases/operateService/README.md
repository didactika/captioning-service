---
id: UC-007
name: operateService
title: Operate the service
status: draft
origin: code
sourceOfTruth: code
---

# UC-007 Operate the service — implementation

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/operateService/README.md) | [Analysis](../../../analysis/use-cases/operateService/README.md) | [Design](../../../design/use-cases/operateService/README.md) | **Implementation** | [Tests](../../../implementation/use-cases/operateService/README.md#tests) |

Design: [README](../../../design/use-cases/operateService/README.md)

## Code

| Element | Kind | Location | Verified |
| --- | --- | --- | --- |
| `OperationsController` | controller | `src/modules/operations/operations.controller.ts:10` | yes |
| `OperationsService` | service | `src/modules/operations/operations.service.ts:13` | yes |
| `ServiceWorker` | worker | `src/modules/worker/service.worker.ts:44` | yes |
| `RetentionRunner` | runner | `src/modules/worker/runners/retention.runner.ts:17` | yes |
| `ProcessQueueService` | queue | `src/modules/queue/process-queue.service.ts:24` | yes |

## Tests

| Test | Covers | Location |
| --- | --- | --- |
| removes what passed its retention | main flow | `tests/integration/worker.spec.ts:28` |
| fails one track when its publication runs out of attempts, and closes the captioning | RN-016 | `tests/integration/worker.spec.ts:56` |
| fails the whole captioning when its start runs out of attempts | RN-016 | `tests/integration/worker.spec.ts:72` |
| gives up on a job that keeps asking to be tried again once it reaches the attempt ceiling | RN-016 | `tests/integration/worker.spec.ts:84` |
| waits longer after each failed attempt, up to a ceiling | main flow | `tests/unit/shared.spec.ts:63` |
| asks each runtime only for what it uses | main flow | `tests/unit/shared.spec.ts:45` |
