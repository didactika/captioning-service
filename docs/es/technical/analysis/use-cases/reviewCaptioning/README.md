---
id: UC-009
name: reviewCaptioning
title: Revisar un subtitulado
status: draft
origin: code
sourceOfTruth: code
---

# UC-009 Revisar un subtitulado — realización en análisis

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/reviewCaptioning/README.md) | **Análisis** | [Diseño](../../../design/use-cases/reviewCaptioning/README.md) | [Implementación](../../../implementation/use-cases/reviewCaptioning/README.md) | [Pruebas](../../../implementation/use-cases/reviewCaptioning/README.md#pruebas) |

Requisitos: [README](../../../requirements/use-cases/reviewCaptioning/README.md)

## Clases participantes

| Clase | Estereotipo | Responsabilidad |
| --- | --- | --- |
| API de subtitulados | boundary | Recibe las tres decisiones, las opciones de una retranscripción y las lecturas del revisor, incluido el texto retenido. |
| Consumidor de órdenes | boundary | Toma `transcript.review` y `target.review` de los eventos de los demás servicios. |
| Ejecutores de resultados listos | control | Convierten lo informado en entradas de revisión con tiempos e idioma, y retienen las pistas afectadas. |
| CaptioningController | control | Muestra el subtitulado en revisión, con su `review`, y el texto retenido de cada idioma, a quien puede verlo. |
| Registro de subtitulados | control | Pasa el subtitulado a `needs_review` y toma cada decisión sobre la fila bloqueada: aprobar, volver a transcribir (con las opciones pedidas), rechazar (cada idioma retenido falla y después el subtitulado termina según RN-012). |
| Bandeja de salida de eventos | control | Guarda `captioning_review_required`, `caption_failed`, el final del subtitulado y la revocación de los permisos junto con su cambio. |
| Barrido de subtitulados | control | Deja en paz un subtitulado en `needs_review`: no tiene plazo. |
| Captioning, Track, ReviewEntry, Job | entity | Lo que la revisión guarda y cambia. |

## Colaboración

### La decisión

![Colaboración: la decisión](./collaboration.svg)

### Retención de las pistas

![Colaboración: retención de las pistas](./collaboration-holding.svg)

## Notas

- La revisión se reparte en dos momentos. Mientras se trabaja el subtitulado (UC-004), los ejecutores de resultados listos retienen pistas y el registro de subtitulados lo pasa a `needs_review`. Más tarde decide el revisor.
- Solo el registro de subtitulados cambia el estado, sea por una decisión o por cualquier otro paso. Por eso dos decisiones a la vez se aplican una sola vez.
