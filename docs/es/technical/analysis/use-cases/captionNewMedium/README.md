---
id: UC-001
name: captionNewMedium
title: Subtitular por sí solo un medio nuevo
status: draft
origin: code
sourceOfTruth: code
---

# UC-001 Subtitular por sí solo un medio nuevo — realización de análisis

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/captionNewMedium/README.md) | **Análisis** | [Diseño](../../../design/use-cases/captionNewMedium/README.md) | [Implementación](../../../implementation/use-cases/captionNewMedium/README.md) | [Pruebas](../../../implementation/use-cases/captionNewMedium/README.md#pruebas) |

Requisitos: [README](../../../requirements/use-cases/captionNewMedium/README.md)

## Clases participantes

| Clase | Estereotipo | Responsabilidad |
| --- | --- | --- |
| Consumidor de órdenes | boundary | Toma los eventos del gestor de archivos. |
| CaptioningController | control | Decide si el archivo cumple las condiciones y guarda el subtitulado. |
| Captioning, Job | entity | El subtitulado y el trabajo que lo inicia. |

## Colaboración

![Colaboración](./collaboration.svg)

## Notas

El consumidor nunca llama a la red: guarda lo que llega y encola trabajos. El permiso de lectura del audio lo pide después el worker, justo antes de la transcripción.
