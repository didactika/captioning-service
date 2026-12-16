---
id: UC-001
name: captionNewMedium
title: Caption a new medium on its own
status: draft
origin: code
sourceOfTruth: code
---

# UC-001 Caption a new medium on its own — implementation

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/captionNewMedium/README.md) | [Analysis](../../../analysis/use-cases/captionNewMedium/README.md) | [Design](../../../design/use-cases/captionNewMedium/README.md) | **Implementation** | [Tests](../../../implementation/use-cases/captionNewMedium/README.md#tests) |

Design: [README](../../../design/use-cases/captionNewMedium/README.md)

## Code

| Element | Kind | Location | Verified |
| --- | --- | --- | --- |
| `OrderSubscriberService.handlers` | consumer | `src/modules/orders/order-subscriber.service.ts:140` | yes |
| `CaptioningsService.fromFileAvailable` | service | `src/modules/captionings/captionings.service.ts:176` | yes |
| `FileAvailableSchema` | schema | `src/modules/captionings/captioning.schemas.ts` | yes |

## Tests

| Test | Covers | Location |
| --- | --- | --- |
| captions a new medium: transcribes it, translates it into the default languages and stores every track | main flow | `tests/integration/captionings.spec.ts:84` |
| ignores files it should not caption: other media types, no audio, or one already in progress | RN-001, RN-003 | `tests/integration/captionings.spec.ts:223` |
| leaves alone a medium announced again, and captions one never captioned | RN-005 | `tests/integration/existing-captions.spec.ts:79` |
