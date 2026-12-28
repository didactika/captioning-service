---
id: UC-001
name: captionNewMedium
title: Caption a new medium on its own
status: draft
origin: code
sourceOfTruth: code
---

# UC-001 Caption a new medium on its own — analysis realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/captionNewMedium/README.md) | **Analysis** | [Design](../../../design/use-cases/captionNewMedium/README.md) | [Implementation](../../../implementation/use-cases/captionNewMedium/README.md) | [Tests](../../../implementation/use-cases/captionNewMedium/README.md#tests) |

Requirements: [README](../../../requirements/use-cases/captionNewMedium/README.md)

## Participating classes

| Class | Stereotype | Responsibility |
| --- | --- | --- |
| Order consumer | boundary | Takes the events of the file manager. |
| CaptioningController | control | Decides whether the file qualifies and stores the captioning. |
| Captioning, Job | entity | The captioning and the job that starts it. |

## Collaboration

![Collaboration](./collaboration.svg)

## Notes

The subscriber never calls the network: it stores what arrives and queues jobs. The read grant of the audio is asked for later, by the worker, just before the transcription.
