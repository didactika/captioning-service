---
id: UC-005
name: followCaptioning
title: Seguir los subtitulados
status: draft
origin: code
sourceOfTruth: code
---

# UC-005 Seguir los subtitulados — realización de análisis

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/followCaptioning/README.md) | **Análisis** | [Diseño](../../../design/use-cases/followCaptioning/README.md) | [Implementación](../../../implementation/use-cases/followCaptioning/README.md) | [Pruebas](../../../implementation/use-cases/followCaptioning/README.md#pruebas) |

Requisitos: [README](../../../requirements/use-cases/followCaptioning/README.md)

## Clases participantes

| Clase | Estereotipo | Responsabilidad |
| --- | --- | --- |
| API de subtitulados | boundary | Lee un subtitulado o una página. |
| CaptioningController | control | Aplica la visibilidad y la paginación. |
| Vistas del subtitulado | control | Convierte las filas guardadas en lo que muestra la API. |
| Captioning, Track, ReviewEntry | entity | El subtitulado, sus pistas y lo que debe comprobar una revisión. |

## Colaboración

![Colaboración](./collaboration.svg)

## Notas

Los subtitulados que inicia `file_available` pertenecen al propio servicio; un solicitante los ve con `captionings:read_all`. Un revisor lista `status=needs_review` con `captionings:read_all` para encontrar todos los subtitulados que esperan una revisión.
