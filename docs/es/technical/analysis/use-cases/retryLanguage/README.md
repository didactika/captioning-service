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
| Captionings API | boundary | Recibe el reintento y las lecturas de un idioma, y responde los rechazos. |
| Captioning reader | control | Busca el subtitulado como su propio solicitante, y lee un idioma. |
| Captioning ledger | control | Comprueba el idioma en la fila bloqueada, reabre el subtitulado, mueve el idioma con su historial y encola el trabajo. |
| Retranslation runner | control | Envía ese único idioma al servicio de traducción, desde el texto del original. |
| Publication runner | control | Vuelve a guardar el original. |
| Translation poll, Order consumer | boundary | Traen el resultado del reintento por su propio uuid de petición. |
| Event outbox | control | Guarda `translate_content`, `caption_published` o `caption_failed`, y el final del subtitulado, junto con su cambio. |
| Captioning, Language, Remote request, Job | entity | Lo que el reintento lee y cambia. |

## Colaboración

![Colaboración](./collaboration.svg)

## Notas

- El reintento nunca transcribe: todos los idiomas comparten la única transcripción del subtitulado, cuyo texto conserva el original mientras un idioma está fallido.
- Solo el ledger cambia un estado. Dos reintentos a la vez se encuentran en la fila bloqueada: el segundo ve que el idioma ya no está fallido.
- El resultado de una traducción reintentada se busca por su propio uuid de petición, así que una respuesta tardía de la primera traducción no cambia nada.
