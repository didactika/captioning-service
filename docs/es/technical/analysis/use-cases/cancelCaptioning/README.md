---
id: UC-006
name: cancelCaptioning
title: Cancelar un subtitulado
status: draft
origin: code
sourceOfTruth: code
---

# UC-006 Cancelar un subtitulado — realización de análisis

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/cancelCaptioning/README.md) | **Análisis** | [Diseño](../../../design/use-cases/cancelCaptioning/README.md) | [Implementación](../../../implementation/use-cases/cancelCaptioning/README.md) | [Pruebas](../../../implementation/use-cases/cancelCaptioning/README.md#pruebas) |

Requisitos: [README](../../../requirements/use-cases/cancelCaptioning/README.md)

## Clases participantes

| Clase | Estereotipo | Responsabilidad |
| --- | --- | --- |
| API de subtitulados, Consumidor de órdenes | boundary | Reciben la cancelación. |
| CaptioningController | control | Comprueba que el solicitante puede ver el subtitulado y pide al registro de subtitulados que lo cancele. |
| Registro de subtitulados | control | El único sitio que cambia el estado de un subtitulado. |
| Ejecutor de cancelación remota | control | Cancela las peticiones remotas por su API. |
| Bandeja de salida de eventos | control | Guarda `captioning_canceled`, las órdenes de cancelación y `revoke_read_grant` con el cambio. |
| Captioning, Track | entity | Lo que cambia la cancelación; se cancelan las pistas abiertas y las retenidas. |

## Colaboración

![Colaboración](./collaboration.svg)

## Notas

Un `404` del otro servicio cuenta como cancelado. Un subtitulado en `needs_review` se cancela como cualquier otro en curso.
