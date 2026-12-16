---
id: UC-009
name: reviewCaptioning
title: Revisar un subtitulado
status: draft
origin: code
sourceOfTruth: code
---

# UC-009 Revisar un subtitulado — realización en diseño

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/reviewCaptioning/README.md) | [Análisis](../../../analysis/use-cases/reviewCaptioning/README.md) | **Diseño** | [Implementación](../../../implementation/use-cases/reviewCaptioning/README.md) | [Pruebas](../../../implementation/use-cases/reviewCaptioning/README.md#pruebas) |

Análisis: [README](../../../analysis/use-cases/reviewCaptioning/README.md)

## Elementos

| Elemento de diseño | Tipo | Destino en el código |
| --- | --- | --- |
| `CaptioningsController.approve`, `retranscribe`, `reject` | rutas HTTP, permiso `captionings:review` | `src/modules/captionings/captionings.controller.ts` |
| `CaptioningsService.review` | servicio: busca el subtitulado como un revisor que ve a todos los solicitantes, pregunta al ledger y responde `409 not_in_review` | `src/modules/captionings/captionings.service.ts` |
| `CaptioningLedger.approved`, `retranscribed`, `rejected` | ledger: una transacción cada una sobre la fila bloqueada en `NEEDS_REVIEW` | `src/modules/captionings/captioning-ledger.ts` |
| `CaptioningLedger.trackReady`, `settle`, `reviewRequired`, `releaseGrants`, `reviewOf`, `sorted` | ledger: retiene pistas, mantiene la revisión ordenada y entra en `NEEDS_REVIEW` | `src/modules/captionings/captioning-ledger.ts` |
| `TranscriptReadyRunner`, `TranslationReadyRunner` | ejecutores de trabajos: convierten `transcript.review` y `target.review` en entradas de revisión | `src/modules/work/` |
| `OrderSubscriberService` | suscriptor: guarda `review` con cada parte de un resultado | `src/modules/orders/order-subscriber.service.ts` |
| `RequestUuids.of` | nombres de petición con las retranscripciones | `src/modules/captionings/request-uuids.ts` |
| `TIMED_STATUSES`, `UNENDED_TRACK_STATUSES` | conjuntos de estados: `NEEDS_REVIEW` no tiene plazo, `HELD` no ha terminado | `src/modules/captionings/captioning-statuses.ts` |
| `CaptioningSweeper` | barre solo `TIMED_STATUSES` | `src/modules/worker/captioning-sweeper.ts` |
| `ReviewRange`, `ReviewItem`, `ReviewEntry`, `ReviewDecision` | tipos | `src/types/captionings/review.types.d.ts` |

## Secuencia

![Secuencia](./sequence.svg)

## Contratos

| Operación | Entrada | Salida | Errores |
| --- | --- | --- | --- |
| `GET /v1/captionings?status=needs_review` | `status`, `cursor`, `limit` | `200` una página de subtitulados, cada uno con `review` | `400`, `401`, `403` |
| `GET /v1/captionings/{uuid}` | uuid | `200` el subtitulado con `review` y sus pistas `held` | `401`, `403`, `404` |
| `POST /v1/captionings/{uuid}/approve` | uuid | `202` el subtitulado en `publishing` | `401`, `403 insufficient_scope`, `404`, `409 not_in_review` |
| `POST /v1/captionings/{uuid}/retranscribe` | uuid | `202` el subtitulado en `waiting` | `401`, `403 insufficient_scope`, `404`, `409 not_in_review` |
| `POST /v1/captionings/{uuid}/reject` | uuid | `200` el subtitulado en `failed`, `review_rejected` | `401`, `403 insufficient_scope`, `404`, `409 not_in_review` |
| `<namespace>.captioning_review_required` (publicado) | | `captioning`, `file.uuid`, `language`, `review` [`{stage, language, start_ms, end_ms, reason}`] | |
| `transcription_completed` (escuchado) | `transcript.review` [`{start_ms, end_ms, reason}`] | partes guardadas con su revisión | ausente o `null`: nada que revisar |
| `translation_completed` (escuchado) | `target.review` [`{index, reason}`] | partes guardadas con su revisión | ausente: nada que revisar |

## Datos que toca

| Tabla o entidad | Operación |
| --- | --- |
| `captioning.captioning` | `review` se escribe cuando una parte informa de algo; `status` a `NEEDS_REVIEW` con `deadline_at` nulo y `grants` vacío; después a `PUBLISHING`, `WAITING` (`retranscriptions` + 1, uuids de petición, `language` y `review` vaciados) o `FAILED` |
| `captioning.track` | `HELD` en vez de `READY`; de `HELD` a `READY` al aprobar y a `FAILED` al rechazar; se borran al volver a transcribir |
| `captioning.result_part` | se guardan `payload.reviewRanges` / `reviewItems`; se borran al entrar en revisión y al volver a transcribir |
| `operations.process_queue` | un `TRACK_PUBLICATION` por pista retenida al aprobar; `CAPTIONING_START` al volver a transcribir |
| `operations.audit_log` | `approve_captioning`, `retranscribe_captioning`, `reject_captioning` |
| `resilientmq.outbox_events` | `captioning_review_required`, `revoke_read_grant` (bus), y `captioning_failed` y órdenes de cancelación al rechazar |
