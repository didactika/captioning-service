---
id: UC-007
name: operateService
title: Operate the service
status: draft
origin: code
sourceOfTruth: code
---

# UC-007 Operate the service — analysis realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/operateService/README.md) | **Analysis** | [Design](../../../design/use-cases/operateService/README.md) | [Implementation](../../../implementation/use-cases/operateService/README.md) | [Tests](../../../implementation/use-cases/operateService/README.md#tests) |

Requirements: [README](../../../requirements/use-cases/operateService/README.md)

## Participating classes

| Class | Stereotype | Responsibility |
| --- | --- | --- |
| Operations API | boundary | Health, queue and metrics. |
| Worker | boundary | Takes the jobs of the queue. |
| OperateServiceController | control | Computes the figures. |
| Service worker, Retention runner | control | Run the retention and report failed jobs. |
| Captioning ledger | control | Fails the track or the captioning of a job that failed. |
| Dead letter replay | control | Sends the messages of the dead queue back to the subscriber (`replay`). |
| Job, Call log, Captioning, Message | entity | What is counted, deleted or replayed. |

## Collaboration

![Collaboration](./collaboration.svg)

## Notes

Captionings are deleted only once ended, by `finished_at`; one in `needs_review` has not ended and is never deleted.
