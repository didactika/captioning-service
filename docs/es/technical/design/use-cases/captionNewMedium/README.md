---
id: UC-001
name: captionNewMedium
title: Subtitular por sí solo un medio nuevo
status: draft
origin: code
sourceOfTruth: code
---

# UC-001 Subtitular por sí solo un medio nuevo — realización de diseño

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/captionNewMedium/README.md) | [Análisis](../../../analysis/use-cases/captionNewMedium/README.md) | **Diseño** | [Implementación](../../../implementation/use-cases/captionNewMedium/README.md) | [Pruebas](../../../implementation/use-cases/captionNewMedium/README.md#pruebas) |

Análisis: [README](../../../analysis/use-cases/captionNewMedium/README.md)

## Elementos

| Elemento de diseño | Tipo | Destino en el código |
| --- | --- | --- |
| `OrderSubscriberService.handlers` | consumidor | `src/modules/orders/order-subscriber.service.ts` |
| `CaptioningsService.fromFileAvailable` | servicio | `src/modules/captionings/captionings.service.ts` |
| `FileAvailableSchema` | esquema | `src/modules/captionings/captioning.schemas.ts` |

## Secuencia

![Secuencia](./sequence.svg)

## Contratos

| Operación | Entrada | Salida | Errores |
| --- | --- | --- | --- |
| `<namespace del gestor de archivos>.file_available` | `file` (`uuid`, `library`, `name`, `media_type`, `languages`), `renditions` (`key`, `kind`, `has_audio`, `has_video`) | `captioning_started` | confirmado sin efecto: fuera de esquema, repetido, no cumple las condiciones |

## Datos que toca

| Tabla o entidad | Operación |
| --- | --- |
| `resilientmq.inbox_events` | inserta |
| `captioning.captioning` | inserta |
| `operations.process_queue` | inserta `CAPTIONING_START` |
| `resilientmq.outbox_events` | inserta `captioning_started` |
