---
id: UC-006
name: cancelCaptioning
title: Cancel a captioning
status: draft
origin: code
sourceOfTruth: code
---

# UC-006 Cancel a captioning — analysis realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/cancelCaptioning/README.md) | **Analysis** | [Design](../../../design/use-cases/cancelCaptioning/README.md) | [Implementation](../../../implementation/use-cases/cancelCaptioning/README.md) | [Tests](../../../implementation/use-cases/cancelCaptioning/README.md#tests) |

Requirements: [README](../../../requirements/use-cases/cancelCaptioning/README.md)

## Participating classes

| Class | Stereotype | Responsibility |
| --- | --- | --- |
| Captionings API, Order consumer | boundary | Receive the cancellation. |
| CaptioningController | control | Checks that the requester may see the captioning and asks the ledger to cancel it. |
| Captioning ledger | control | The only place that changes the status of a captioning. |
| Remote cancellation runner | control | Cancels the remote requests through their API. |
| Event outbox | control | Saves `captioning_canceled`, the cancel orders and `revoke_read_grant` with the change. |
| Captioning, Track | entity | What the cancellation changes; open and held tracks are canceled. |

## Collaboration

![Collaboration](./collaboration.svg)

## Notes

A `404` from the other service counts as canceled. A captioning in `needs_review` is canceled like any other in progress.
