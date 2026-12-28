---
id: UC-004
name: captionFile
title: Subtitular un archivo
status: draft
origin: code
sourceOfTruth: code
---

# UC-004 Subtitular un archivo — realización de análisis

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/captionFile/README.md) | **Análisis** | [Diseño](../../../design/use-cases/captionFile/README.md) | [Implementación](../../../implementation/use-cases/captionFile/README.md) | [Pruebas](../../../implementation/use-cases/captionFile/README.md#pruebas) |

Requisitos: [README](../../../requirements/use-cases/captionFile/README.md)

## Clases participantes

| Clase | Estereotipo | Responsabilidad |
| --- | --- | --- |
| Worker | boundary | Toma los trabajos de la cola. |
| CaptionFileController | control | Toma los trabajos del subtitulado y entrega cada uno a su ejecutor. |
| Ejecutor de inicio | control | Consigue el permiso y pide la transcripción. |
| Dispatcher | control | Envía trabajo a transcripción y traducción por el bus, la API o ambos. |
| Recepción | control | Recoge lo que dicen los demás servicios, sin llamar a la red. |
| Ejecutor de transcripción lista, Ejecutor de traducción lista | control | Unen las partes, escriben las pistas y las retienen, con las entradas de revisión, cuando el otro servicio informó de tramos. |
| Ejecutor de entrega del medio | control | Da al servicio de transcripción un permiso de lectura corto cuando pide el medio. |
| Ejecutor de publicación de pistas | control | Guarda una pista con una condición. |
| Registro de subtitulados | control | Mueve, hace fallar o cierra el subtitulado, o lo deja esperando en `needs_review` cuando hay pistas retenidas. |
| Barrido de subtitulados | control | Vuelve a enviar la orden de una etapa pasado su plazo, y la hace fallar pasado el siguiente. |
| Gestor de archivos, Servicio de transcripción, Servicio de traducción | boundary | Los servicios que hacen cada paso. |
| Captioning, Track, ResultPart, ReviewEntry | entity | Lo que se guarda en cada paso. |

## Colaboración

### Permiso y transcripción

![Colaboración: permiso y transcripción](./collaboration.svg)

### Traducción y publicación

![Colaboración: traducción y publicación](./collaboration-publication.svg)

## Notas

Una respuesta tardía se asocia por el `request.uuid` que envió el subtitulado, o por su `request.reference` en el caso del gestor de archivos, y se ignora si el subtitulado ya avanzó. El servicio nunca lee el medio él mismo. Lo que pasa cuando un subtitulado entra en `needs_review` se realiza en [Revisar un subtitulado](../reviewCaptioning/README.md).
