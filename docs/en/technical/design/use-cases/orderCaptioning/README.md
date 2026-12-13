---
id: UC-003
name: orderCaptioning
title: Order a captioning on the bus
status: draft
origin: code
sourceOfTruth: code
---

# UC-003 Order a captioning on the bus — design realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/orderCaptioning/README.md) | [Analysis](../../../analysis/use-cases/orderCaptioning/README.md) | **Design** | [Implementation](../../../implementation/use-cases/orderCaptioning/README.md) | [Tests](../../../implementation/use-cases/orderCaptioning/README.md#tests) |

Analysis: [README](../../../analysis/use-cases/orderCaptioning/README.md)

## Elements

| Design element | Kind | Code target |
| --- | --- | --- |
| `OrderSubscriberService` | consumer | `src/modules/orders/order-subscriber.service.ts` |
| `MessageGuard` | security | `src/modules/events/security/message-guard.ts` |
| `CaptioningsService.submitOrder` | service | `src/modules/captionings/captionings.service.ts` |
| `EventOutbox`, `EventPublisherService` | outbox, relay | `src/modules/events/` |

## Sequence

![Sequence](./sequence.svg)

## Contracts

| Operation | Input | Output | Errors |
| --- | --- | --- | --- |
| `<namespace>.caption_file` | `uuid`, `fired_at`, `request` (`uuid` required), `file.uuid`, `source_language`, `target_languages`, `force` | the events below | acknowledged without effect: off schema, bad signature, repeated |
| `<namespace>.captioning_started` | `captioning`, `file`, `targets` |  |  |
| `<namespace>.caption_published` | `captioning`, `file`, `track` (`language`, `kind`, `key`, `status`) |  |  |
| `<namespace>.captioning_completed` | `captioning`, `file`, `language`, `tracks` (language, kind, status) |  |  |
| `<namespace>.captioning_failed` | `captioning`, `file`, `failure` |  |  |

## Data touched

| Table or entity | Operation |
| --- | --- |
| `resilientmq.inbox_events` | insert |
| `captioning.captioning` | insert |
| `operations.process_queue` | insert `CAPTIONING_START` |
| `resilientmq.outbox_events` | insert, then sent |
