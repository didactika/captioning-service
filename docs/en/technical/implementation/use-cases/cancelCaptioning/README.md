---
id: UC-006
name: cancelCaptioning
title: Cancel a captioning
status: draft
origin: code
sourceOfTruth: code
---

# UC-006 Cancel a captioning — implementation

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/cancelCaptioning/README.md) | [Analysis](../../../analysis/use-cases/cancelCaptioning/README.md) | [Design](../../../design/use-cases/cancelCaptioning/README.md) | **Implementation** | [Tests](../../../implementation/use-cases/cancelCaptioning/README.md#tests) |

Design: [README](../../../design/use-cases/cancelCaptioning/README.md)

## Code

| Element | Kind | Location | Verified |
| --- | --- | --- | --- |
| `CaptioningsController.cancel` | controller | `src/modules/captionings/captionings.controller.ts:74` | yes |
| `CaptioningsService.cancel`, `cancelOrder`, `fromFileDeleted` | service | `src/modules/captionings/captionings.service.ts:213`, `:227`, `:197` | yes |
| `CaptioningLedger.cancel` | ledger | `src/modules/captionings/captioning-ledger.ts:113` | yes |
| `RemoteCancellationRunner` | runner | `src/modules/work/remote-cancellation.runner.ts:15` | yes |

## Tests

| Test | Covers | Location |
| --- | --- | --- |
| asks for a captioning through the API, lists it and cancels it | main flow | `tests/integration/captionings.spec.ts:258` |
| cancels the captioning of a deleted file, and the work it had asked for | main flow | `tests/integration/captionings.spec.ts:205` |
| takes the order caption_file and the cancellation that arrives before it | RN-014, A2 | `tests/integration/captionings.spec.ts:230` |
| tells transcription through its API when a captioning is canceled | RN-014 | `tests/integration/api-transport.spec.ts:61` |
