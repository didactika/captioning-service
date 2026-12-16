---
id: UC-001
name: captionNewMedium
title: Subtitular por sí solo un medio nuevo
status: draft
origin: code
sourceOfTruth: code
---

# UC-001 Subtitular por sí solo un medio nuevo — implementación

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/captionNewMedium/README.md) | [Análisis](../../../analysis/use-cases/captionNewMedium/README.md) | [Diseño](../../../design/use-cases/captionNewMedium/README.md) | **Implementación** | [Pruebas](../../../implementation/use-cases/captionNewMedium/README.md#pruebas) |

Diseño: [README](../../../design/use-cases/captionNewMedium/README.md)

## Código

| Elemento | Tipo | Ubicación | Verificado |
| --- | --- | --- | --- |
| `OrderSubscriberService.handlers` | consumidor | `src/modules/orders/order-subscriber.service.ts:140` | sí |
| `CaptioningsService.fromFileAvailable` | servicio | `src/modules/captionings/captionings.service.ts:176` | sí |
| `FileAvailableSchema` | esquema | `src/modules/captionings/captioning.schemas.ts` | sí |

## Pruebas

| Prueba | Cubre | Ubicación |
| --- | --- | --- |
| captions a new medium: transcribes it, translates it into the default languages and stores every track | flujo principal | `tests/integration/captionings.spec.ts:84` |
| ignores files it should not caption: other media types, no audio, or one already in progress | RN-001, RN-003 | `tests/integration/captionings.spec.ts:223` |
| leaves alone a medium announced again, and captions one never captioned | RN-005 | `tests/integration/existing-captions.spec.ts:79` |
