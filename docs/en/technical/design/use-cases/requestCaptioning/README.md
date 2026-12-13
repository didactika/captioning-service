---
id: UC-002
name: requestCaptioning
title: Ask for a captioning
status: draft
origin: code
sourceOfTruth: code
---

# UC-002 Ask for a captioning — design realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/requestCaptioning/README.md) | [Analysis](../../../analysis/use-cases/requestCaptioning/README.md) | **Design** | [Implementation](../../../implementation/use-cases/requestCaptioning/README.md) | [Tests](../../../implementation/use-cases/requestCaptioning/README.md#tests) |

Analysis: [README](../../../analysis/use-cases/requestCaptioning/README.md)

## Elements

| Design element | Kind | Code target |
| --- | --- | --- |
| `CaptioningsController.create` | HTTP route | `src/modules/captionings/captionings.controller.ts` |
| `CaptioningsService.submit` | service | `src/modules/captionings/captionings.service.ts` |
| `CaptioningBodySchema` | schema | `src/modules/captionings/captioning.schemas.ts` |

## Sequence

![Sequence](./sequence.svg)

## Contracts

| Operation | Input | Output | Errors |
| --- | --- | --- | --- |
| `POST /v1/captionings` | `request` (`uuid`, `reference`, `priority`), `file.uuid`, `source_language`, `target_languages`, `force` | `201` new or `200` repeated, with the captioning | `400`, `401`, `403`, `409 captioning_in_progress`, `409 auto_captions_exist`, `409 request_uuid_taken`, `422 too_many_languages` |

## Data touched

| Table or entity | Operation |
| --- | --- |
| `captioning.captioning` | insert or read |
| `operations.process_queue` | insert `CAPTIONING_START` |
| `operations.audit_log` | insert |
| `resilientmq.outbox_events` | insert `captioning_started` |
