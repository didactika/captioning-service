---
id: UC-002
name: requestCaptioning
title: Pedir un subtitulado
status: draft
origin: code
sourceOfTruth: code
---

# UC-002 Pedir un subtitulado — realización de análisis

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/requestCaptioning/README.md) | **Análisis** | [Diseño](../../../design/use-cases/requestCaptioning/README.md) | [Implementación](../../../implementation/use-cases/requestCaptioning/README.md) | [Pruebas](../../../implementation/use-cases/requestCaptioning/README.md#pruebas) |

Requisitos: [README](../../../requirements/use-cases/requestCaptioning/README.md)

## Clases participantes

| Clase | Estereotipo | Responsabilidad |
| --- | --- | --- |
| API de subtitulados | boundary | Recibe la petición. |
| CaptioningController | control | Aplica los límites y la idempotencia y guarda. |
| Captioning, Job | entity | El subtitulado y su inicio. |

## Colaboración

![Colaboración](./collaboration.svg)

## Notas

El servicio nunca lee el archivo: lo nombra, y el gestor de archivos da después un permiso de lectura de su audio.
