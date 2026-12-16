---
id: UC-009
name: reviewCaptioning
title: Revisar un subtitulado
status: draft
origin: code
sourceOfTruth: code
---

# UC-009 Revisar un subtitulado — implementación

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/reviewCaptioning/README.md) | [Análisis](../../../analysis/use-cases/reviewCaptioning/README.md) | [Diseño](../../../design/use-cases/reviewCaptioning/README.md) | **Implementación** | [Pruebas](../../../implementation/use-cases/reviewCaptioning/README.md#pruebas) |

Diseño: [README](../../../design/use-cases/reviewCaptioning/README.md)

## Código

| Elemento | Tipo | Ubicación | Verificado |
| --- | --- | --- | --- |
| `CaptioningsController.approve`, `retranscribe`, `reject`, `decide` | controlador | `src/modules/captionings/captionings.controller.ts:99`, `:114`, `:129`, `:133` | sí |
| `CaptioningsService.review` | servicio | `src/modules/captionings/captionings.service.ts:293` | sí |
| `CaptioningLedger.approved`, `rejected`, `retranscribed` | registro | `src/modules/captionings/captioning-ledger.ts:1126`, `:1155`, `:1174` | sí |
| `CaptioningLedger.trackReady`, `settle`, `reviewRequired`, `releaseGrants` | registro | `src/modules/captionings/captioning-ledger.ts:844`, `:1015`, `:1384`, `:1405` | sí |
| `CaptioningLedger.reviewOf`, `sorted` | registro | `src/modules/captionings/captioning-ledger.ts:1209`, `:1423` | sí |
| `TranscriptReadyRunner.run` | ejecutor | `src/modules/work/transcript-ready.runner.ts:70` | sí |
| `TranslationReadyRunner.run` | ejecutor | `src/modules/work/translation-ready.runner.ts:38` | sí |
| review guardado con cada parte de un resultado | suscriptor | `src/modules/orders/order-subscriber.service.ts:181`, `:196` | sí |
| `RequestUuids.of` | nombres de petición | `src/modules/captionings/request-uuids.ts:26` | sí |
| `TIMED_STATUSES`, `UNENDED_TRACK_STATUSES` | conjuntos de estados | `src/modules/captionings/captioning-statuses.ts` | sí |
| `CaptioningSweeper`, plazos | worker | `src/modules/worker/captioning-sweeper.ts:41` | sí |
| `review` en la vista | vista | `src/modules/captionings/captioning.views.ts:44` | sí |
| `NEEDS_REVIEW`, `HELD`, `review`, `retranscriptions` | esquema | `src/database/prisma/schemas/captioning.prisma`; migrations `20261217120000_captioning_needs_review`, `20261217120100_one_active_captioning_per_file_in_review` | sí |
| `ReviewRange`, `ReviewItem`, `ReviewEntry`, `ReviewStage`, `ReviewDecision` | tipos | `src/types/captionings/review.types.d.ts` | sí |

## Pruebas

| Prueba | Cubre | Ubicación |
| --- | --- | --- |
| holds every track when the transcription reported a stretch, stores nothing, and stores them once approved | flujo principal, A4, RN-020, RN-021 | `tests/integration/review.spec.ts:108` |
| holds only the translation that reported pieces, with the times of their segments | A3, RN-020 | `tests/integration/review.spec.ts:144` |
| fails with review_rejected once rejected, storing nothing | A2 | `tests/integration/review.spec.ts:162` |
| starts again from a new transcription when sent back | A1, RN-024 | `tests/integration/review.spec.ts:178` |
| refuses a decision about a captioning that does not wait for a review, or without the scope | E2, E4, RN-022, RN-023 | `tests/integration/review.spec.ts:218` |
| reads a message without review as nothing to review | RN-025 | `tests/integration/review.spec.ts:239` |
| is never timed out, sent again nor failed by the sweeper while it waits | RN-021, RNF-010 | `tests/integration/review.spec.ts:251` |
| stores the held tracks once when it is approved twice at the same time | RN-022 | `tests/integration/review.spec.ts:264` |
| reads a transcription without review, a translation without review and the answers of the API the same way | RN-025 | `tests/unit/review.spec.ts:9`, `:9`, `:9` |
| names the requests of a captioning sent back to the transcription anew | RN-024 | `tests/unit/review.spec.ts:30` |
| las rutas, el evento y sus ejemplos siguen los contratos | contratos | `tests/contract/openapi.spec.ts`, `tests/contract/asyncapi.spec.ts` |
