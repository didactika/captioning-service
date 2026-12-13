---
id: UC-006
name: cancelCaptioning
title: Cancelar un subtitulado
status: draft
origin: code
sourceOfTruth: code
---

# UC-006 Cancelar un subtitulado — implementación

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/cancelCaptioning/README.md) | [Análisis](../../../analysis/use-cases/cancelCaptioning/README.md) | [Diseño](../../../design/use-cases/cancelCaptioning/README.md) | **Implementación** | [Pruebas](../../../implementation/use-cases/cancelCaptioning/README.md#pruebas) |

Diseño: [README](../../../design/use-cases/cancelCaptioning/README.md)

## Código

| Elemento | Tipo | Ubicación | Verificado |
| --- | --- | --- | --- |
| `CaptioningsController.cancel` | controlador | `src/modules/captionings/captionings.controller.ts:74` | sí |
| `CaptioningsService.cancel`, `cancelOrder`, `fromFileDeleted` | servicio | `src/modules/captionings/captionings.service.ts:213`, `:227`, `:197` | sí |
| `CaptioningLedger.cancel` | registro | `src/modules/captionings/captioning-ledger.ts:113` | sí |
| `RemoteCancellationRunner` | ejecutor | `src/modules/work/remote-cancellation.runner.ts:15` | sí |

## Pruebas

| Prueba | Cubre | Ubicación |
| --- | --- | --- |
| asks for a captioning through the API, lists it and cancels it | flujo principal | `tests/integration/captionings.spec.ts:258` |
| cancels the captioning of a deleted file, and the work it had asked for | flujo principal | `tests/integration/captionings.spec.ts:205` |
| takes the order caption_file and the cancellation that arrives before it | RN-014, A2 | `tests/integration/captionings.spec.ts:230` |
| tells transcription through its API when a captioning is canceled | RN-014 | `tests/integration/api-transport.spec.ts:61` |
