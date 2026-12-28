---
id: UC-010
name: retryLanguage
title: Reintentar un idioma
status: draft
origin: code
sourceOfTruth: code
---

# UC-010 Reintentar un idioma — realización en análisis

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/retryLanguage/README.md) | **Análisis** | [Diseño](../../../design/use-cases/retryLanguage/README.md) | [Implementación](../../../implementation/use-cases/retryLanguage/README.md) | [Pruebas](../../../implementation/use-cases/retryLanguage/README.md#pruebas) |

Requisitos: [README](../../../requirements/use-cases/retryLanguage/README.md)

## Clases participantes

| Clase | Estereotipo | Responsabilidad |
| --- | --- | --- |
| API de subtitulados | boundary | Recibe el reintento y las lecturas de un idioma, y responde los rechazos. |
| CaptioningController | control | Busca el subtitulado como su propio solicitante, y lee un idioma. |
| Registro de subtitulados | control | Comprueba el idioma en la fila bloqueada, reabre el subtitulado, mueve el idioma con su historial y encola el trabajo. |
| Ejecutor de retraducción | control | Envía ese único idioma al servicio de traducción, desde el texto del original. |
| Ejecutor de publicación | control | Vuelve a guardar el original. |
| Consulta de traducción, Consumidor de órdenes | boundary | Traen el resultado del reintento por su propio uuid de petición. |
| Bandeja de salida de eventos | control | Guarda `translate_content`, `caption_published` o `caption_failed`, y el final del subtitulado, junto con su cambio. |
| Captioning, Track, RemoteRequest, Job | entity | Lo que el reintento lee y cambia. |

## Colaboración

### El reintento

![Colaboración: el reintento](./collaboration.svg)

### Envío y resultado

![Colaboración: envío y resultado](./collaboration-result.svg)

## Notas

- El reintento nunca transcribe: todos los idiomas comparten la única transcripción del subtitulado, cuyo texto conserva el original mientras un idioma está fallido.
- Solo el registro de subtitulados cambia un estado. Dos reintentos a la vez se encuentran en la fila bloqueada: el segundo ve que el idioma ya no está fallido.
- El resultado de una traducción reintentada se busca por su propio uuid de petición, así que una respuesta tardía de la primera traducción no cambia nada.
