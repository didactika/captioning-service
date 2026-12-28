---
id: UC-002
name: requestCaptioning
title: Ask for a captioning
status: draft
origin: code
sourceOfTruth: code
---

# UC-002 Ask for a captioning — analysis realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/requestCaptioning/README.md) | **Analysis** | [Design](../../../design/use-cases/requestCaptioning/README.md) | [Implementation](../../../implementation/use-cases/requestCaptioning/README.md) | [Tests](../../../implementation/use-cases/requestCaptioning/README.md#tests) |

Requirements: [README](../../../requirements/use-cases/requestCaptioning/README.md)

## Participating classes

| Class | Stereotype | Responsibility |
| --- | --- | --- |
| Captionings API | boundary | Receives the request. |
| CaptioningController | control | Applies the limits and idempotence and stores. |
| Captioning, Job | entity | The captioning and its start. |

## Collaboration

![Collaboration](./collaboration.svg)

## Notes

The service never reads the file: it names it, and the file manager gives a read grant of its audio later.
