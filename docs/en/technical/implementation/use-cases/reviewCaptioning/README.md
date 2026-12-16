---
id: UC-009
name: reviewCaptioning
title: Review a captioning
status: draft
origin: code
sourceOfTruth: code
---

# UC-009 Review a captioning — implementation

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/reviewCaptioning/README.md) | [Analysis](../../../analysis/use-cases/reviewCaptioning/README.md) | [Design](../../../design/use-cases/reviewCaptioning/README.md) | **Implementation** | [Tests](../../../implementation/use-cases/reviewCaptioning/README.md#tests) |

Design: [README](../../../design/use-cases/reviewCaptioning/README.md)

## Code

| Element | Kind | Location | Verified |
| --- | --- | --- | --- |
| `CaptioningsController.approve`, `retranscribe`, `reject`, `decide` | controller | `src/modules/captionings/captionings.controller.ts:99`, `:114`, `:129`, `:133` | yes |
| `CaptioningsService.review` | service | `src/modules/captionings/captionings.service.ts:293` | yes |
| `CaptioningLedger.approved`, `rejected`, `retranscribed` | ledger | `src/modules/captionings/captioning-ledger.ts:1126`, `:1155`, `:1174` | yes |
| `CaptioningLedger.trackReady`, `settle`, `reviewRequired`, `releaseGrants` | ledger | `src/modules/captionings/captioning-ledger.ts:844`, `:1015`, `:1384`, `:1405` | yes |
| `CaptioningLedger.reviewOf`, `sorted` | ledger | `src/modules/captionings/captioning-ledger.ts:1209`, `:1423` | yes |
| `TranscriptReadyRunner.run` | runner | `src/modules/work/transcript-ready.runner.ts:70` | yes |
| `TranslationReadyRunner.run` | runner | `src/modules/work/translation-ready.runner.ts:38` | yes |
| review kept with each part of a result | subscriber | `src/modules/orders/order-subscriber.service.ts:181`, `:196` | yes |
| `RequestUuids.of` | request names | `src/modules/captionings/request-uuids.ts:26` | yes |
| `TIMED_STATUSES`, `UNENDED_TRACK_STATUSES` | status sets | `src/modules/captionings/captioning-statuses.ts` | yes |
| `CaptioningSweeper` deadlines | worker | `src/modules/worker/captioning-sweeper.ts:41` | yes |
| `review` in the view | view | `src/modules/captionings/captioning.views.ts:44` | yes |
| `NEEDS_REVIEW`, `HELD`, `review`, `retranscriptions` | schema | `src/database/prisma/schemas/captioning.prisma`; migrations `20261217120000_captioning_needs_review`, `20261217120100_one_active_captioning_per_file_in_review` | yes |
| `ReviewRange`, `ReviewItem`, `ReviewEntry`, `ReviewStage`, `ReviewDecision` | types | `src/types/captionings/review.types.d.ts` | yes |

## Tests

| Test | Covers | Location |
| --- | --- | --- |
| holds every track when the transcription reported a stretch, stores nothing, and stores them once approved | main flow, A4, RN-020, RN-021 | `tests/integration/review.spec.ts:108` |
| holds only the translation that reported pieces, with the times of their segments | A3, RN-020 | `tests/integration/review.spec.ts:144` |
| fails with review_rejected once rejected, storing nothing | A2 | `tests/integration/review.spec.ts:162` |
| starts again from a new transcription when sent back | A1, RN-024 | `tests/integration/review.spec.ts:178` |
| refuses a decision about a captioning that does not wait for a review, or without the scope | E2, E4, RN-022, RN-023 | `tests/integration/review.spec.ts:218` |
| reads a message without review as nothing to review | RN-025 | `tests/integration/review.spec.ts:239` |
| is never timed out, sent again nor failed by the sweeper while it waits | RN-021, RNF-010 | `tests/integration/review.spec.ts:251` |
| stores the held tracks once when it is approved twice at the same time | RN-022 | `tests/integration/review.spec.ts:264` |
| reads a transcription, a translation and the API answers without review as nothing to review | RN-025 | `tests/unit/review.spec.ts:9`, `:9`, `:9` |
| names the requests of a captioning sent back to the transcription anew | RN-024 | `tests/unit/review.spec.ts:30` |
| the routes, the event and their examples follow the contracts | contracts | `tests/contract/openapi.spec.ts`, `tests/contract/asyncapi.spec.ts` |
