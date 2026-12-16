---
id: UC-003
name: orderCaptioning
title: Order a captioning on the bus
status: draft
origin: code
sourceOfTruth: code
---

# UC-003 Order a captioning on the bus — implementation

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/orderCaptioning/README.md) | [Analysis](../../../analysis/use-cases/orderCaptioning/README.md) | [Design](../../../design/use-cases/orderCaptioning/README.md) | **Implementation** | [Tests](../../../implementation/use-cases/orderCaptioning/README.md#tests) |

Design: [README](../../../design/use-cases/orderCaptioning/README.md)

## Code

| Element | Kind | Location | Verified |
| --- | --- | --- | --- |
| `OrderSubscriberService` | consumer | `src/modules/orders/order-subscriber.service.ts:58` | yes |
| `MessageGuard` | security | `src/modules/events/security/message-guard.ts:24` | yes |
| `CaptioningsService.submitOrder` | service | `src/modules/captionings/captionings.service.ts:131` | yes |
| `EventOutbox` | outbox | `src/modules/events/event-outbox.ts:29` | yes |
| `EventPublisherService` | relay | `src/modules/events/event-publisher.service.ts:16` | yes |

## Tests

| Test | Covers | Location |
| --- | --- | --- |
| takes the order caption_file and the cancellation that arrives before it | main flow, RN-014 | `tests/integration/captionings.spec.ts:232` |
| ends an order without force in captioning_failed, and starts one with force | RN-005, A2 | `tests/integration/existing-captions.spec.ts:61` |
| binds its own orders and the events of the file manager, and applies each once | RN-015 | `tests/integration/orders.spec.ts:87` |
| acknowledges and ignores a message that does not follow its schema | A1 | `tests/integration/orders.spec.ts:100` |
| sends the facts of the outbox to the exchange with their routing key, once, signed | RN-015 | `tests/integration/publisher.spec.ts:33` |
| rejects an altered, unsigned or foreign message when signatures are required, and only the first two when verified | RN-017 | `tests/unit/message-security.spec.ts:46` |
| describes every message it sends, as it sends it | contract | `tests/contract/asyncapi.spec.ts:104` |
