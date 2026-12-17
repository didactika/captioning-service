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
| `CaptioningsController.content`, `approve`, `retranscribe`, `reject`, `decide` | controlador | `src/modules/captionings/captionings.controller.ts:97`, `:155`, `:174`, `:194`, `:198` | sí |
| `RetranscribeBodySchema` | esquema del cuerpo opcional | `src/modules/captionings/captioning.schemas.ts:244` | sí |
| `CaptioningsService.review`, `content` | servicio | `src/modules/captionings/captionings.service.ts:294`, `:365` | sí |
| `CaptioningLedger.approved`, `rejected`, `retranscribed` | registro | `src/modules/captionings/captioning-ledger.ts:1178`, `:1208`, `:1241` | sí |
| `CaptioningLedger.trackReady`, `settle`, `close`, `reviewRequired`, `releaseGrants` | registro | `src/modules/captionings/captioning-ledger.ts:881`, `:1064`, `:1548`, `:1585`, `:1606` | sí |
| `CaptioningLedger.reviewOf`, `sorted` | registro | `src/modules/captionings/captioning-ledger.ts:1399`, `:1624` | sí |
| `options.transcript_mode`, `options.region_max_seconds` de la transcripción | ejecutor | `src/modules/work/start.runner.ts:185`, `:186` | sí |
| `TranscriptReadyRunner.run` | ejecutor | `src/modules/work/transcript-ready.runner.ts:72` | sí |
| `TranslationReadyRunner.run` | ejecutor | `src/modules/work/translation-ready.runner.ts:38` | sí |
| review guardado con cada parte de un resultado | suscriptor | `src/modules/orders/order-subscriber.service.ts:181`, `:196` | sí |
| `RequestUuids.of` | nombres de petición | `src/modules/captionings/request-uuids.ts:31` | sí |
| `TIMED_STATUSES`, `UNENDED_TRACK_STATUSES`, `TEXT_TRACK_STATUSES` | conjuntos de estados | `src/modules/captionings/captioning-statuses.ts` | sí |
| `CaptioningSweeper`, plazos | worker | `src/modules/worker/captioning-sweeper.ts:41` | sí |
| `review`, `transcription.mode`, `transcription.region_max_seconds` en la vista | vista | `src/modules/captionings/captioning.views.ts:36`, `:33` | sí |
| `NEEDS_REVIEW`, `HELD`, `review`, `retranscriptions`, `transcript_mode`, `region_max_seconds` | esquema | `src/database/prisma/schemas/captioning.prisma`; migrations `20261217120000_captioning_needs_review`, `20261217120100_one_active_captioning_per_file_in_review`, `20261217190000_captioning_transcription_options` | sí |
| `ReviewRange`, `ReviewItem`, `ReviewEntry`, `ReviewStage`, `ReviewDecision`, `TranscriptMode`, `RetranscribeOptions` | tipos | `src/types/captionings/review.types.d.ts` | sí |

## Pruebas

| Prueba | Cubre | Ubicación |
| --- | --- | --- |
| holds every track when the transcription reported a stretch, stores nothing, and stores them once approved | flujo principal, A4, RN-020, RN-021 | `tests/integration/review.spec.ts:110` |
| holds only the translation that reported pieces, with the times of their segments | A3, RN-020 | `tests/integration/review.spec.ts:146` |
| fails with review_rejected once rejected, storing nothing | A2 | `tests/integration/review.spec.ts:164` |
| transcribes again with the options a review asks for, keeps them for every later start, and keeps the default without a body | A1, E6, RN-031 | `tests/integration/review.spec.ts:180` |
| fails with transcription_option_unsupported when the model cannot write the mode asked for | E7 | `tests/integration/review.spec.ts:232` |
| fails only the held languages when rejected, and completes with the languages already stored | A2, A3, RN-012 | `tests/integration/review.spec.ts:243` |
| does not hold again a language retried once a review approved the text it is translated from | E5, UC-010 | `tests/integration/review.spec.ts:261` |
| starts again from a new transcription when sent back | A1, RN-024 | `tests/integration/review.spec.ts:285` |
| refuses a decision about a captioning that does not wait for a review, or without the scope | E2, E4, RN-022, RN-023 | `tests/integration/review.spec.ts:325` |
| reads a message without review as nothing to review | RN-025 | `tests/integration/review.spec.ts:346` |
| is never timed out, sent again nor failed by the sweeper while it waits | RN-021, RNF-010 | `tests/integration/review.spec.ts:358` |
| stores the held tracks once when it is approved twice at the same time | RN-022 | `tests/integration/review.spec.ts:371` |
| answers the text of a held language to a reviewer, and content_not_kept once it is not kept | paso 3, E8, RN-030 | `tests/integration/languages.spec.ts:284` |
| sends the transcription options of the captioning to the API of the transcription service | A1, RN-031 | `tests/integration/api-transport.spec.ts:77` |
| reads a transcription, a translation and the API answers without review as nothing to review | RN-025 | `tests/unit/review.spec.ts:9`, `:17`, `:24` |
| names the requests of a captioning sent back to the transcription anew | RN-024 | `tests/unit/review.spec.ts:30` |
| las rutas, el evento y sus ejemplos siguen los contratos | contratos | `tests/contract/openapi.spec.ts`, `tests/contract/asyncapi.spec.ts` |
