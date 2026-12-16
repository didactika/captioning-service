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
| `CaptioningsController.cancel` | controlador | `src/modules/captionings/captionings.controller.ts:80` | sí |
| `CaptioningsService.cancel`, `cancelOrder`, `fromFileDeleted` | servicio | `src/modules/captionings/captionings.service.ts:275`, `:310`, `:249` | sí |
| `CaptioningLedger.cancel` | registro | `src/modules/captionings/captioning-ledger.ts:1072` | sí |
| `RemoteCancellationRunner` | ejecutor | `src/modules/work/remote-cancellation.runner.ts:27` | sí |

## Pruebas

| Prueba | Cubre | Ubicación |
| --- | --- | --- |
| asks for a captioning through the API, lists it and cancels it | flujo principal | `tests/integration/captionings.spec.ts:260` |
| cancels the captioning of a deleted file, and the work it had asked for | flujo principal | `tests/integration/captionings.spec.ts:207` |
| takes the order caption_file and the cancellation that arrives before it | RN-014, A2 | `tests/integration/captionings.spec.ts:232` |
| waits longer and longer when the other services cannot be told of a cancellation, and then gives up | E4 | `tests/integration/api-transport-requests.spec.ts:136` |
| raises remote_cancel_undelivered when the other services could never be told | E4 | `tests/integration/api-transport-requests.spec.ts:153` |
| records a caption stored after its captioning was canceled, and says so | A6 | `tests/integration/file-manager-bus-stores.spec.ts:147` |
| writes no order for a captioning canceled after its job read it | A5 | `tests/integration/file-manager-bus-stores.spec.ts:165` |
| sends revoke_read_grant in the transaction that ends the captioning | paso 3 | `tests/integration/grant-revocation-bus.spec.ts:62` |
| tells transcription through its API when a captioning is canceled | RN-014 | `tests/integration/api-transport.spec.ts:80` |
