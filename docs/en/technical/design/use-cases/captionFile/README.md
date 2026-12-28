---
id: UC-004
name: captionFile
title: Caption a file
status: draft
origin: code
sourceOfTruth: code
---

# UC-004 Caption a file — design realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/captionFile/README.md) | [Analysis](../../../analysis/use-cases/captionFile/README.md) | **Design** | [Implementation](../../../implementation/use-cases/captionFile/README.md) | [Tests](../../../implementation/use-cases/captionFile/README.md#tests) |

Analysis: [README](../../../analysis/use-cases/captionFile/README.md)

## Elements

| Design element | Kind | Code target |
| --- | --- | --- |
| `StartRunner`, `MediaProvisionRunner` | job runner | `src/modules/work/` |
| `Dispatcher`, `FileManagerOrders` | service | `src/modules/work/` |
| `InboundService` | service | `src/modules/captionings/inbound.service.ts` |
| `TranscriptReadyRunner`, `TranslationReadyRunner`, `TrackPublicationRunner` | job runner | `src/modules/work/` |
| `CaptioningLedger`, `AdmissionPolicy` | ledger | `src/modules/captionings/` |
| `CaptioningSweeper` | worker | `src/modules/worker/captioning-sweeper.ts` |
| `RequestUuids` | request names | `src/modules/captionings/request-uuids.ts` |
| `FileManagerClient`, `TranscriptionClient`, `TranslationClient` | client | `src/modules/clients/` |

## Sequence

### Start and transcription

![Sequence: start and transcription](./sequence.svg)

### Transcript

![Sequence: transcript](./sequence-transcript.svg)

### Translation

![Sequence: translation](./sequence-translation.svg)

### Publication and end

![Sequence: publication and end](./sequence-publication.svg)

## Contracts

| Operation | Input | Output | Errors |
| --- | --- | --- | --- |
| File manager | `issue_read_grant`, `store_attachment`; or `POST /v1/files/{uuid}/grants`, `GET`/`PUT /v1/files/{uuid}/attachments/caption/{key}` | `read_grant_issued`, `attachment_stored`; or the API answers | `read_grant_refused`, `attachment_refused`; `404`, `409`, `412` |
| Transcription service | `transcribe_media`, `provide_media`, `cancel_transcription`; or `POST /v1/transcriptions` | `media_requested`, `transcription_started`, `language_detected`, `transcription_completed` with `transcript.review`; or `GET /v1/transcriptions/{uuid}/result` | `transcription_failed` |
| Translation service | `translate_content`, `cancel_translation`; or `POST /v1/translations` | `translation_started`, `translation_completed` with `target.review`, `translation_request_completed`; or `GET .../targets/{language}/result` | `translation_failed` |
| Events of this service | | `captioning_started`, `caption_published`, `captioning_review_required`, `captioning_completed`, `captioning_failed` | |

## Data touched

| Table or entity | Operation |
| --- | --- |
| `captioning.captioning` | update status, history, requests sent, `review`; `NEEDS_REVIEW` without a deadline |
| `captioning.track` | insert and update; `HELD` instead of `READY` when a review must check it |
| `captioning.result_part` | insert, delete once joined |
| `operations.process_queue` | insert and update jobs |
| `operations.service_call` | insert one row per call |
| `resilientmq.outbox_events` | insert orders and events |
