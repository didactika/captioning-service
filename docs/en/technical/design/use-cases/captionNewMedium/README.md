---
id: UC-001
name: captionNewMedium
title: Caption a new medium on its own
status: draft
origin: code
sourceOfTruth: code
---

# UC-001 Caption a new medium on its own — design realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/captionNewMedium/README.md) | [Analysis](../../../analysis/use-cases/captionNewMedium/README.md) | **Design** | [Implementation](../../../implementation/use-cases/captionNewMedium/README.md) | [Tests](../../../implementation/use-cases/captionNewMedium/README.md#tests) |

Analysis: [README](../../../analysis/use-cases/captionNewMedium/README.md)

## Elements

| Design element | Kind | Code target |
| --- | --- | --- |
| `OrderSubscriberService.handlers` | consumer | `src/modules/orders/order-subscriber.service.ts` |
| `CaptioningsService.fromFileAvailable` | service | `src/modules/captionings/captionings.service.ts` |
| `FileAvailableSchema` | schema | `src/modules/captionings/captioning.schemas.ts` |

## Sequence

![Sequence](./sequence.svg)

## Contracts

| Operation | Input | Output | Errors |
| --- | --- | --- | --- |
| `<file manager namespace>.file_available` | `file` (`uuid`, `library`, `name`, `media_type`, `languages`), `renditions` (`key`, `kind`, `has_audio`, `has_video`) | `captioning_started` | acknowledged without effect: off schema, repeated, not qualifying |

## Data touched

| Table or entity | Operation |
| --- | --- |
| `resilientmq.inbox_events` | insert |
| `captioning.captioning` | insert |
| `operations.process_queue` | insert `CAPTIONING_START` |
| `resilientmq.outbox_events` | insert `captioning_started` |
