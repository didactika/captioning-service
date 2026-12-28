---
id: UC-003
name: orderCaptioning
title: Order a captioning on the bus
status: draft
origin: code
sourceOfTruth: code
---

# UC-003 Order a captioning on the bus — analysis realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/orderCaptioning/README.md) | **Analysis** | [Design](../../../design/use-cases/orderCaptioning/README.md) | [Implementation](../../../implementation/use-cases/orderCaptioning/README.md) | [Tests](../../../implementation/use-cases/orderCaptioning/README.md#tests) |

Requirements: [README](../../../requirements/use-cases/orderCaptioning/README.md)

## Participating classes

| Class | Stereotype | Responsibility |
| --- | --- | --- |
| Order consumer | boundary | Takes the orders and the events of the other services. |
| Message guard | control | Checks signatures and opens sealed fields. |
| CaptioningController | control | Stores the captioning, or fails it. |
| Event outbox, Event relay | control | Save every event with its change and send it later. |
| Captioning, Message | entity | The captioning and the messages. |

## Collaboration

![Collaboration](./collaboration.svg)

## Notes

The service is also an ordering service itself: it sends orders to the file manager, transcription and translation services through the same outbox.
