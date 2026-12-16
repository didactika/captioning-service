---
id: UC-006
name: cancelCaptioning
title: Cancelar un subtitulado
status: draft
origin: code
sourceOfTruth: code
---

# UC-006 Cancelar un subtitulado — realización de diseño

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/cancelCaptioning/README.md) | [Análisis](../../../analysis/use-cases/cancelCaptioning/README.md) | **Diseño** | [Implementación](../../../implementation/use-cases/cancelCaptioning/README.md) | [Pruebas](../../../implementation/use-cases/cancelCaptioning/README.md#pruebas) |

Análisis: [README](../../../analysis/use-cases/cancelCaptioning/README.md)

## Elementos

| Elemento de diseño | Tipo | Destino en el código |
| --- | --- | --- |
| `CaptioningsController.cancel` | ruta HTTP | `src/modules/captionings/captionings.controller.ts` |
| `CaptioningsService.cancel`, `cancelOrder`, `fromFileDeleted` | servicio | `src/modules/captionings/captionings.service.ts` |
| `CaptioningLedger.cancel` | registro | `src/modules/captionings/captioning-ledger.ts` |
| `RemoteCancellationRunner` | ejecutor | `src/modules/work/remote-cancellation.runner.ts` |

## Secuencia

![Secuencia](./sequence.svg)

## Contratos

| Operación | Entrada | Salida | Errores |
| --- | --- | --- | --- |
| `DELETE /v1/captionings/{uuid}` | uuid | `202` el subtitulado | `401`, `403`, `404` |
| `<namespace>.cancel_captioning` | `uuid`, `fired_at`, `request.uuid` | `captioning_canceled` | confirmada sin efecto: fuera de esquema, repetida |
| `<namespace del gestor de archivos>.file_deleted` | `file.uuid` | cada subtitulado en curso del archivo, cancelado |  |

## Datos que toca

| Tabla o entidad | Operación |
| --- | --- |
| `captioning.captioning` | actualiza a `CANCELED` |
| `captioning.track` | actualiza las abiertas y las retenidas a `CANCELED` |
| `operations.process_queue` | inserta `REMOTE_CANCELLATION` |
| `resilientmq.outbox_events` | inserta `captioning_canceled`, las órdenes de cancelación y `revoke_read_grant` |
| `operations.audit_log` | inserta la cancelación hecha por la API |
