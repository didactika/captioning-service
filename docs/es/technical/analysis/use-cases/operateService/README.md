---
id: UC-007
name: operateService
title: Operar el servicio
status: draft
origin: code
sourceOfTruth: code
---

# UC-007 Operar el servicio — realización de análisis

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/operateService/README.md) | **Análisis** | [Diseño](../../../design/use-cases/operateService/README.md) | [Implementación](../../../implementation/use-cases/operateService/README.md) | [Pruebas](../../../implementation/use-cases/operateService/README.md#pruebas) |

Requisitos: [README](../../../requirements/use-cases/operateService/README.md)

## Clases participantes

| Clase | Estereotipo | Responsabilidad |
| --- | --- | --- |
| Operations API | boundary | Salud, cola y métricas. |
| Operations reader | control | Calcula las cifras. |
| Service worker, Retention runner | control | Ejecutan la retención y avisan de los trabajos fallidos. |
| Dead letter replay | control | Reenvía al suscriptor los mensajes de la cola muerta (`replay`). |
| Job, Call log, Captioning, Message | entity | Lo que se cuenta, se borra o se reenvía. |

## Colaboración

![Colaboración](./collaboration.svg)

## Notas

Los subtitulados solo se borran una vez terminados, por `finished_at`; uno en `needs_review` no ha terminado y nunca se borra.
