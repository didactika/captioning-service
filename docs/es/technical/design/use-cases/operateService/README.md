---
id: UC-007
name: operateService
title: Operar el servicio
status: draft
origin: code
sourceOfTruth: code
---

# UC-007 Operar el servicio — realización de diseño

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/operateService/README.md) | [Análisis](../../../analysis/use-cases/operateService/README.md) | **Diseño** | [Implementación](../../../implementation/use-cases/operateService/README.md) | [Pruebas](../../../implementation/use-cases/operateService/README.md#pruebas) |

Análisis: [README](../../../analysis/use-cases/operateService/README.md)

## Elementos

| Elemento de diseño | Tipo | Destino en el código |
| --- | --- | --- |
| `OperationsController`, `OperationsService` | ruta HTTP, servicio | `src/modules/operations/` |
| `ServiceWorker` | worker | `src/modules/worker/service.worker.ts` |
| `RetentionRunner` | ejecutor | `src/modules/worker/runners/retention.runner.ts` |

## Secuencia

![Secuencia](./sequence.svg)

## Contratos

| Operación | Entrada | Salida | Errores |
| --- | --- | --- | --- |
| `GET /health/live`, `GET /health/ready` |  | `200` o `503` |  |
| `GET /v1/operations/queue` |  | `200` trabajos por tipo y estado | `401`, `403` |
| `GET /v1/operations/metrics` | `Accept` | `200` JSON o texto de Prometheus | `401`, `403` |
| `<namespace>.notification_generated` |  | `notification` (`kind`, `severity`, `details`) |  |

## Datos que toca

| Tabla o entidad | Operación |
| --- | --- |
| `operations.process_queue` | lee, inserta `RETENTION_CLEANUP` y borra |
| `operations.webservice_log`, `audit_log`, `deleted_record` | lee y borra |
| `captioning.captioning` | borra los terminados que superaron la retención |
| `resilientmq.*` | borra lo que superó la retención |
