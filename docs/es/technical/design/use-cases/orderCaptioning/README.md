---
id: UC-003
name: orderCaptioning
title: Pedir un subtitulado por el bus
status: draft
origin: code
sourceOfTruth: code
---

# UC-003 Pedir un subtitulado por el bus — realización de diseño

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/orderCaptioning/README.md) | [Análisis](../../../analysis/use-cases/orderCaptioning/README.md) | **Diseño** | [Implementación](../../../implementation/use-cases/orderCaptioning/README.md) | [Pruebas](../../../implementation/use-cases/orderCaptioning/README.md#pruebas) |

Análisis: [README](../../../analysis/use-cases/orderCaptioning/README.md)

## Elementos

| Elemento de diseño | Tipo | Destino en el código |
| --- | --- | --- |
| `OrderSubscriberService` | consumidor | `src/modules/orders/order-subscriber.service.ts` |
| `MessageGuard` | seguridad | `src/modules/events/security/message-guard.ts` |
| `CaptioningsService.submitOrder` | servicio | `src/modules/captionings/captionings.service.ts` |
| `EventOutbox`, `EventPublisherService` | bandeja de salida, reenvío | `src/modules/events/` |

## Secuencia

![Secuencia](./sequence.svg)

## Contratos

| Operación | Entrada | Salida | Errores |
| --- | --- | --- | --- |
| `<namespace>.caption_file` | `uuid`, `fired_at`, `request` (`uuid` obligatorio), `file.uuid`, `source_language`, `target_languages`, `force` | los eventos siguientes | confirmada sin efecto: fuera de esquema, firma incorrecta, repetida |
| `<namespace>.captioning_started` | `captioning`, `file`, `targets` |  |  |
| `<namespace>.caption_published` | `captioning`, `file`, `track` (`language`, `kind`, `key`, `status`) |  |  |
| `<namespace>.captioning_completed` | `captioning`, `file`, `language`, `tracks` (idioma, tipo, estado) |  |  |
| `<namespace>.captioning_failed` | `captioning`, `file`, `failure` |  |  |

## Datos que toca

| Tabla o entidad | Operación |
| --- | --- |
| `resilientmq.inbox_events` | inserta |
| `captioning.captioning` | inserta |
| `operations.process_queue` | inserta `CAPTIONING_START` |
| `resilientmq.outbox_events` | inserta y después envía |
