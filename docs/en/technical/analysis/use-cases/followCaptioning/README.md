---
id: UC-005
name: followCaptioning
title: Follow captionings
status: draft
origin: code
sourceOfTruth: code
---

# UC-005 Follow captionings — analysis realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/followCaptioning/README.md) | **Analysis** | [Design](../../../design/use-cases/followCaptioning/README.md) | [Implementation](../../../implementation/use-cases/followCaptioning/README.md) | [Tests](../../../implementation/use-cases/followCaptioning/README.md#tests) |

Requirements: [README](../../../requirements/use-cases/followCaptioning/README.md)

## Participating classes

| Class | Stereotype | Responsibility |
| --- | --- | --- |
| Captionings API | boundary | Reads one captioning or a page. |
| CaptioningController | control | Applies visibility and pagination. |
| Captioning views | control | Turns stored rows into what the API shows. |
| Captioning, Track, ReviewEntry | entity | The captioning, its tracks and what a review must check. |

## Collaboration

![Collaboration](./collaboration.svg)

## Notes

Captionings started by `file_available` belong to the service itself; a requester sees them with `captionings:read_all`. A reviewer lists `status=needs_review` with `captionings:read_all` to find every captioning that waits for a review.
