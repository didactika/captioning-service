---
id: UC-006
name: cancelCaptioning
title: Cancel a captioning
status: draft
origin: code
sourceOfTruth: code
---

# UC-006 Cancel a captioning — design realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/cancelCaptioning/README.md) | [Analysis](../../../analysis/use-cases/cancelCaptioning/README.md) | **Design** | [Implementation](../../../implementation/use-cases/cancelCaptioning/README.md) | [Tests](../../../implementation/use-cases/cancelCaptioning/README.md#tests) |

Analysis: [README](../../../analysis/use-cases/cancelCaptioning/README.md)

## Elements

| Design element | Kind | Code target |
| --- | --- | --- |
| `CaptioningsController.cancel` | HTTP route | `src/modules/captionings/captionings.controller.ts` |
| `CaptioningsService.cancel`, `cancelOrder`, `fromFileDeleted` | service | `src/modules/captionings/captionings.service.ts` |
| `CaptioningLedger.cancel` | ledger | `src/modules/captionings/captioning-ledger.ts` |
| `RemoteCancellationRunner` | job runner | `src/modules/work/remote-cancellation.runner.ts` |

## Sequence

![Sequence](./sequence.svg)

## Contracts

| Operation | Input | Output | Errors |
| --- | --- | --- | --- |
| `DELETE /v1/captionings/{uuid}` | uuid | `202` the captioning | `401`, `403`, `404` |
| `<namespace>.cancel_captioning` | `uuid`, `fired_at`, `request.uuid` | `captioning_canceled` | acknowledged without effect: off schema, repeated |
| `<file manager namespace>.file_deleted` | `file.uuid` | every captioning in progress of the file canceled |  |

## Data touched

| Table or entity | Operation |
| --- | --- |
| `captioning.captioning` | update to `CANCELED` |
| `captioning.track` | update open and held ones to `CANCELED` |
| `operations.process_queue` | insert `REMOTE_CANCELLATION` |
| `resilientmq.outbox_events` | insert `captioning_canceled`, cancel orders and `revoke_read_grant` |
| `operations.audit_log` | insert the cancellation through the API |
