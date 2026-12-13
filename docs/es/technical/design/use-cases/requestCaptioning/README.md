---
id: UC-002
name: requestCaptioning
title: Pedir un subtitulado
status: draft
origin: code
sourceOfTruth: code
---

# UC-002 Pedir un subtitulado — realización de diseño

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/requestCaptioning/README.md) | [Análisis](../../../analysis/use-cases/requestCaptioning/README.md) | **Diseño** | [Implementación](../../../implementation/use-cases/requestCaptioning/README.md) | [Pruebas](../../../implementation/use-cases/requestCaptioning/README.md#pruebas) |

Análisis: [README](../../../analysis/use-cases/requestCaptioning/README.md)

## Elementos

| Elemento de diseño | Tipo | Destino en el código |
| --- | --- | --- |
| `CaptioningsController.create` | ruta HTTP | `src/modules/captionings/captionings.controller.ts` |
| `CaptioningsService.submit` | servicio | `src/modules/captionings/captionings.service.ts` |
| `CaptioningBodySchema` | esquema | `src/modules/captionings/captioning.schemas.ts` |

## Secuencia

![Secuencia](./sequence.svg)

## Contratos

| Operación | Entrada | Salida | Errores |
| --- | --- | --- | --- |
| `POST /v1/captionings` | `request` (`uuid`, `reference`, `priority`), `file.uuid`, `source_language`, `target_languages`, `force` | `201` nuevo o `200` repetido, con el subtitulado | `400`, `401`, `403`, `409 captioning_in_progress`, `409 auto_captions_exist`, `409 request_uuid_taken`, `422 too_many_languages` |

## Datos que toca

| Tabla o entidad | Operación |
| --- | --- |
| `captioning.captioning` | inserta o lee |
| `operations.process_queue` | inserta `CAPTIONING_START` |
| `operations.audit_log` | inserta |
| `resilientmq.outbox_events` | inserta `captioning_started` |
