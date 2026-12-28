---
id: UC-009
name: reviewCaptioning
title: Review a captioning
status: draft
origin: code
sourceOfTruth: code
---

# UC-009 Review a captioning — design realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/reviewCaptioning/README.md) | [Analysis](../../../analysis/use-cases/reviewCaptioning/README.md) | **Design** | [Implementation](../../../implementation/use-cases/reviewCaptioning/README.md) | [Tests](../../../implementation/use-cases/reviewCaptioning/README.md#tests) |

Analysis: [README](../../../analysis/use-cases/reviewCaptioning/README.md)

## Elements

| Design element | Kind | Code target |
| --- | --- | --- |
| `CaptioningsController.approve`, `retranscribe`, `reject`, `content` | HTTP routes, scope `captionings:review` (`content` also `captionings:read`); `RetranscribeBodySchema` for the optional body | `src/modules/captionings/captionings.controller.ts`, `captioning.schemas.ts` |
| `CaptioningsService.review`, `content` | service: finds the captioning as a reviewer that sees every requester, asks the ledger, answers `409 not_in_review`; answers the held text or `404 content_not_kept` | `src/modules/captionings/captionings.service.ts` |
| `CaptioningLedger.approved`, `retranscribed`, `rejected`, `close` | ledger: one transaction each on the row locked in `NEEDS_REVIEW`; `retranscribed` keeps the transcription options; `rejected` fails the held languages and closes by RN-012 | `src/modules/captionings/captioning-ledger.ts` |
| `CaptioningLedger.trackReady`, `settle`, `reviewRequired`, `releaseGrants`, `reviewOf`, `sorted` | ledger: holds tracks, keeps the review sorted, enters `NEEDS_REVIEW` | `src/modules/captionings/captioning-ledger.ts` |
| `TranscriptReadyRunner`, `TranslationReadyRunner` | job runners: turn `transcript.review` and `target.review` into review entries | `src/modules/work/` |
| `OrderSubscriberService` | subscriber: keeps `review` with each part of a result | `src/modules/orders/order-subscriber.service.ts` |
| `RequestUuids.of` | request names with the retranscriptions | `src/modules/captionings/request-uuids.ts` |
| `StartRunner.send` | sends `options.transcript_mode` and `options.region_max_seconds` of the captioning, by the bus and through the API | `src/modules/work/start.runner.ts` |
| `TIMED_STATUSES`, `UNENDED_TRACK_STATUSES` | status sets: `NEEDS_REVIEW` has no deadline, `HELD` has not ended | `src/modules/captionings/captioning-statuses.ts` |
| `CaptioningSweeper` | sweeps only `TIMED_STATUSES` | `src/modules/worker/captioning-sweeper.ts` |
| `ReviewRange`, `ReviewItem`, `ReviewEntry`, `ReviewDecision`, `TranscriptMode`, `RetranscribeOptions` | types | `src/types/captionings/review.types.d.ts` |

## Sequence

### The decision

![Sequence: the decision](./sequence.svg)

### Holding the tracks

![Sequence: holding the tracks](./sequence-holding.svg)

## Contracts

| Operation | Input | Output | Errors |
| --- | --- | --- | --- |
| `GET /v1/captionings?status=needs_review` | `status`, `cursor`, `limit` | `200` a page of captionings, each with `review` | `400`, `401`, `403` |
| `GET /v1/captionings/{uuid}` | uuid | `200` the captioning with `review` and its `held` languages | `401`, `403`, `404` |
| `GET /v1/captionings/{uuid}/languages/{language}/content` | uuid, language | `200` `text/vtt`, the held text | `401`, `403`, `404 not_found`, `404 content_not_kept` |
| `POST /v1/captionings/{uuid}/approve` | uuid | `202` the captioning in `publishing` | `401`, `403 insufficient_scope`, `404`, `409 not_in_review` |
| `POST /v1/captionings/{uuid}/retranscribe` | uuid; optional `{transcript_mode?, region_max_seconds?}` | `202` the captioning in `waiting`, with `transcription.mode` and `transcription.region_max_seconds` | `400 invalid_request`, `401`, `403 insufficient_scope`, `404`, `409 not_in_review` |
| `POST /v1/captionings/{uuid}/reject` | uuid | `200` the captioning, `completed` or `failed` with `review_rejected` | `401`, `403 insufficient_scope`, `404`, `409 not_in_review` |
| `<transcription>.transcribe_media` (sent after a retranscription) | `options.transcript_mode`, `options.region_max_seconds` when asked for | | `transcription_failed` with `option_unsupported`: `transcription_option_unsupported` |
| `<namespace>.caption_failed` (published on reject) | | `track`, `failure` `review_rejected` | |
| `<namespace>.captioning_review_required` (published) | | `captioning`, `file.uuid`, `language`, `review` [`{stage, language, start_ms, end_ms, reason}`] | |
| `transcription_completed` (heard) | `transcript.review` [`{start_ms, end_ms, reason}`] | parts kept with their review | missing or `null`: nothing to review |
| `translation_completed` (heard) | `target.review` [`{index, reason}`] | parts kept with their review | missing: nothing to review |

## Data touched

| Table or entity | Operation |
| --- | --- |
| `captioning.captioning` | `review` written when a part reports something; `status` to `NEEDS_REVIEW` with `deadline_at` null and `grants` emptied; then to `PUBLISHING`, `WAITING` (`retranscriptions` + 1, request uuids, `language`, `review` emptied, `transcript_mode` and `region_max_seconds` when asked for), `COMPLETED` or `FAILED` |
| `captioning.track` | `HELD` instead of `READY`; `HELD` to `READY` on approve, to `FAILED` (`review_rejected`) on reject, each with a step in its history; deleted on retranscribe |
| `captioning.result_part` | `payload.reviewRanges` / `reviewItems` kept; deleted on entering review and on retranscribe |
| `operations.process_queue` | `TRACK_PUBLICATION` per held track on approve; `CAPTIONING_START` on retranscribe |
| `operations.audit_log` | `approve_captioning`, `retranscribe_captioning`, `reject_captioning` |
| `resilientmq.outbox_events` | `captioning_review_required`, `revoke_read_grant` (bus); on reject `caption_failed` per held language and `captioning_completed` or `captioning_failed` |
