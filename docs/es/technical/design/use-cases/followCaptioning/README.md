---
id: UC-005
name: followCaptioning
title: Seguir los subtitulados
status: draft
origin: code
sourceOfTruth: code
---

# UC-005 Seguir los subtitulados — realización de diseño

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/followCaptioning/README.md) | [Análisis](../../../analysis/use-cases/followCaptioning/README.md) | **Diseño** | [Implementación](../../../implementation/use-cases/followCaptioning/README.md) | [Pruebas](../../../implementation/use-cases/followCaptioning/README.md#pruebas) |

Análisis: [README](../../../analysis/use-cases/followCaptioning/README.md)

## Elementos

| Elemento de diseño | Tipo | Destino en el código |
| --- | --- | --- |
| `CaptioningsController.get`, `list` | ruta HTTP | `src/modules/captionings/captionings.controller.ts` |
| `CaptioningsService.get`, `list` | servicio | `src/modules/captionings/captionings.service.ts` |
| `CaptioningViews` | vista | `src/modules/captionings/captioning.views.ts` |

## Secuencia

![Secuencia](./sequence.svg)

## Contratos

| Operación | Entrada | Salida | Errores |
| --- | --- | --- | --- |
| `GET /v1/captionings/{uuid}` | uuid | `200` el subtitulado con sus pistas, historial, peticiones enviadas, plazo y `review` | `401`, `403`, `404`, `429` |
| `GET /v1/captionings` | `status` (también `needs_review`), `reference`, `file_uuid`, `page`, `limit`, `cursor` | `200` HAL: `data`, `pagination`, `_links` | `400`, `401`, `403`, `429` |

## Datos que toca

| Tabla o entidad | Operación |
| --- | --- |
| `captioning.captioning`, `track` | lee |
