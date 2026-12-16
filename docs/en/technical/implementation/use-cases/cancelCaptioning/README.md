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
| `CaptioningsController.cancel` | controller | `src/modules/captionings/captionings.controller.ts:80` | yes |
| `CaptioningsService.cancel`, `cancelOrder`, `fromFileDeleted` | service | `src/modules/captionings/captionings.service.ts:275`, `:310`, `:249` | yes |
| `CaptioningLedger.cancel` | ledger | `src/modules/captionings/captioning-ledger.ts:1072` | yes |
| `RemoteCancellationRunner` | runner | `src/modules/work/remote-cancellation.runner.ts:27` | yes |

## Tests

| Test | Covers | Location |
| --- | --- | --- |
| asks for a captioning through the API, lists it and cancels it | main flow | `tests/integration/captionings.spec.ts:260` |
| cancels the captioning of a deleted file, and the work it had asked for | main flow | `tests/integration/captionings.spec.ts:207` |
| takes the order caption_file and the cancellation that arrives before it | RN-014, A2 | `tests/integration/captionings.spec.ts:232` |
| waits longer and longer when the other services cannot be told of a cancellation, and then gives up | E4 | `tests/integration/api-transport-requests.spec.ts:136` |
| raises remote_cancel_undelivered when the other services could never be told | E4 | `tests/integration/api-transport-requests.spec.ts:153` |
| records a caption stored after its captioning was canceled, and says so | A6 | `tests/integration/file-manager-bus-stores.spec.ts:147` |
| writes no order for a captioning canceled after its job read it | A5 | `tests/integration/file-manager-bus-stores.spec.ts:165` |
| sends revoke_read_grant in the transaction that ends the captioning | step 3 | `tests/integration/grant-revocation-bus.spec.ts:62` |
| tells transcription through its API when a captioning is canceled | RN-014 | `tests/integration/api-transport.spec.ts:80` |
