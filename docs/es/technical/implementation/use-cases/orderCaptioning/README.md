---
id: UC-003
name: orderCaptioning
title: Pedir un subtitulado por el bus
status: draft
origin: code
sourceOfTruth: code
---

# UC-003 Pedir un subtitulado por el bus — implementación

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/orderCaptioning/README.md) | [Análisis](../../../analysis/use-cases/orderCaptioning/README.md) | [Diseño](../../../design/use-cases/orderCaptioning/README.md) | **Implementación** | [Pruebas](../../../implementation/use-cases/orderCaptioning/README.md#pruebas) |

Diseño: [README](../../../design/use-cases/orderCaptioning/README.md)

## Código

| Elemento | Tipo | Ubicación | Verificado |
| --- | --- | --- | --- |
| `OrderSubscriberService` | consumidor | `src/modules/orders/order-subscriber.service.ts:58` | sí |
| `MessageGuard` | seguridad | `src/modules/events/security/message-guard.ts:24` | sí |
| `CaptioningsService.submitOrder` | servicio | `src/modules/captionings/captionings.service.ts:131` | sí |
| `EventOutbox` | bandeja de salida | `src/modules/events/event-outbox.ts:29` | sí |
| `EventPublisherService` | reenvío | `src/modules/events/event-publisher.service.ts:16` | sí |

## Pruebas

| Prueba | Cubre | Ubicación |
| --- | --- | --- |
| takes the order caption_file and the cancellation that arrives before it | flujo principal, RN-014 | `tests/integration/captionings.spec.ts:232` |
| ends an order without force in captioning_failed, and starts one with force | RN-005, A2 | `tests/integration/existing-captions.spec.ts:61` |
| binds its own orders and the events of the file manager, and applies each once | RN-015 | `tests/integration/orders.spec.ts:87` |
| acknowledges and ignores a message that does not follow its schema | A1 | `tests/integration/orders.spec.ts:100` |
| sends the facts of the outbox to the exchange with their routing key, once, signed | RN-015 | `tests/integration/publisher.spec.ts:33` |
| rejects an altered, unsigned or foreign message when signatures are required, and only the first two when verified | RN-017 | `tests/unit/message-security.spec.ts:46` |
| describes every message it sends, as it sends it | contrato | `tests/contract/asyncapi.spec.ts:104` |
