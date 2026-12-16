---
id: UC-007
name: operateService
title: Operar el servicio
status: draft
origin: code
sourceOfTruth: code
---

# UC-007 Operar el servicio — implementación

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/operateService/README.md) | [Análisis](../../../analysis/use-cases/operateService/README.md) | [Diseño](../../../design/use-cases/operateService/README.md) | **Implementación** | [Pruebas](../../../implementation/use-cases/operateService/README.md#pruebas) |

Diseño: [README](../../../design/use-cases/operateService/README.md)

## Código

| Elemento | Tipo | Ubicación | Verificado |
| --- | --- | --- | --- |
| `OperationsController` | controlador | `src/modules/operations/operations.controller.ts:10` | sí |
| `OperationsService` | servicio | `src/modules/operations/operations.service.ts:19` | sí |
| `ServiceWorker` | worker | `src/modules/worker/service.worker.ts:68` | sí |
| `RetentionRunner` | ejecutor | `src/modules/worker/runners/retention.runner.ts:21` | sí |
| `ProcessQueueService` | cola | `src/modules/queue/process-queue.service.ts:25` | sí |

## Pruebas

| Prueba | Cubre | Ubicación |
| --- | --- | --- |
| removes what passed its retention | flujo principal | `tests/integration/worker.spec.ts:28` |
| fails one track when its publication runs out of attempts, and closes the captioning | RN-016 | `tests/integration/worker.spec.ts:62` |
| fails the whole captioning when its start runs out of attempts | RN-016 | `tests/integration/worker.spec.ts:78` |
| gives up on a job that keeps asking to be tried again once it reaches the attempt ceiling | RN-016 | `tests/integration/worker.spec.ts:90` |
| waits longer after each failed attempt, up to a ceiling | flujo principal | `tests/unit/shared.spec.ts:72` |
| asks each runtime only for what it uses | flujo principal | `tests/unit/shared.spec.ts:52` |
