---
id: UC-005
name: followCaptioning
title: Seguir los subtitulados
status: draft
origin: code
sourceOfTruth: code
---

# UC-005 Seguir los subtitulados — implementación

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/followCaptioning/README.md) | [Análisis](../../../analysis/use-cases/followCaptioning/README.md) | [Diseño](../../../design/use-cases/followCaptioning/README.md) | **Implementación** | [Pruebas](../../../implementation/use-cases/followCaptioning/README.md#pruebas) |

Diseño: [README](../../../design/use-cases/followCaptioning/README.md)

## Código

| Elemento | Tipo | Ubicación | Verificado |
| --- | --- | --- | --- |
| `CaptioningsController.get`, `list` | controlador | `src/modules/captionings/captionings.controller.ts:60`, `:47` | sí |
| `CaptioningsService.get`, `list` | servicio | `src/modules/captionings/captionings.service.ts:262`, `:275` | sí |
| `CaptioningViews` | vista | `src/modules/captionings/captioning.views.ts:7` | sí |

## Pruebas

| Prueba | Cubre | Ubicación |
| --- | --- | --- |
| asks for a captioning through the API, lists it and cancels it | flujo principal | `tests/integration/captionings.spec.ts:258` |
| writes and reads cursors and refuses foreign ones | A2 | `tests/unit/shared.spec.ts:56` |
| has every route of the service and no route the service lacks | contrato | `tests/contract/openapi.spec.ts:68` |
