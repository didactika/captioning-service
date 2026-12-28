---
id: UC-010
name: retryLanguage
title: Reintentar un idioma
status: draft
origin: code
sourceOfTruth: code
---

# UC-010 Reintentar un idioma — realización en diseño

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/retryLanguage/README.md) | [Análisis](../../../analysis/use-cases/retryLanguage/README.md) | **Diseño** | [Implementación](../../../implementation/use-cases/retryLanguage/README.md) | [Pruebas](../../../implementation/use-cases/retryLanguage/README.md#pruebas) |

Análisis: [README](../../../analysis/use-cases/retryLanguage/README.md)

## Elementos

| Elemento de diseño | Tipo | Destino en el código |
| --- | --- | --- |
| `CaptioningsController.retry`, `language` | rutas HTTP, permisos `captionings:write` y `captionings:read` | `src/modules/captionings/captionings.controller.ts` |
| `CaptioningsService.retry`, `language`, `trackOf`, `languageCode` | servicio: el subtitulado propio del solicitante, y el resultado del ledger convertido en `202`, `404` o `409` | `src/modules/captionings/captionings.service.ts` |
| `CaptioningLedger.languageRetried` | ledger: comprueba, reabre, mueve el idioma y encola el trabajo, en una sola transacción sobre la fila bloqueada | `src/modules/captionings/captioning-ledger.ts` |
| `CaptioningLedger.retranslationSent`, `lockedByTranslation`, `runningTranslations`, `translationDone` | ledger: la orden del reintento, y los mensajes de una traducción buscados por la petición que nombra el idioma | `src/modules/captionings/captioning-ledger.ts` |
| `CaptioningLedger.moveTracks`, `stepped`, `failTracks`, `closeTracks`, `close`, `releaseText` | ledger: cada paso de un idioma con su historial y su evento; el final del subtitulado; el texto que se conserva mientras un idioma está fallido | `src/modules/captionings/captioning-ledger.ts` |
| `RetranslationRunner` | trabajo `RETRANSLATION`: la orden o la llamada con un solo destino | `src/modules/work/retranslation.runner.ts` |
| `TranslationPollRunner.requestsOf`, `poll` | trabajo `TRANSLATION_POLL`: cada petición de traducción del subtitulado que sigue en marcha | `src/modules/work/translation-poll.runner.ts` |
| `RequestUuids.language`, `retranslation` | uuid de un idioma; uuid de petición de un reintento | `src/modules/captionings/request-uuids.ts` |
| `CaptioningSweeper.resend` | reenvía un reintento encolando su `RETRANSLATION` | `src/modules/worker/captioning-sweeper.ts` |
| `RetryOutcome`, `LanguageSelection`, `LanguageView` | tipos | `src/types/captionings/` |

## Secuencia

### La petición

![Secuencia: la petición](./sequence.svg)

### Encolado y resultado

![Secuencia: encolado y resultado](./sequence-result.svg)

## Contratos

| Operación | Entrada | Salida | Errores |
| --- | --- | --- | --- |
| `GET /v1/captionings/{uuid}/languages/{language}` | uuid, language | `200` el idioma | `400`, `401`, `403`, `404` |
| `POST /v1/captionings/{uuid}/languages/{language}/retry` | uuid, language, sin cuerpo | `202` el subtitulado | `400`, `401`, `403 insufficient_scope`, `404 not_found`, `409 language_not_failed`, `409 language_not_retryable`, `409 captioning_in_progress` |
| `GET /v1/captionings?language_status=failed` | `language_status`, `language`, `reference_prefix`, … | `200` una página de subtitulados | `400`, `401`, `403` |
| `<translation>.translate_content` (enviado) | `request.uuid` del reintento, `source_language`, `target_languages: [language]`, segmentos del original | | `translation_content_too_large` cuando supera `EVENT_MAX_BYTES` |
| `<namespace>.caption_failed`, `caption_published` (publicados) | | `captioning`, `file`, `track {uuid, language, kind, status}`, `failure` | |
| `<namespace>.captioning_completed` (publicado de nuevo) | | `languages[]` con el resultado de cada uno | |

## Datos que toca

| Tabla o entidad | Operación |
| --- | --- |
| `captioning.captioning` | `status` de vuelta a `TRANSLATION_REQUESTED` o `PUBLISHING`, `finished_at` y `failure` vaciados, paso en el historial, plazo nuevo; después se vuelve a cerrar |
| `captioning.track` | de `FAILED` a `PENDING` (o `READY`): `attempts` + 1, `translation_uuid` del reintento, `failure`, texto, clave y `stored_at` vaciados, `store_attempts` a 0, paso `retry_requested` en el historial |
| `captioning.result_part` | se borran las partes del idioma |
| `operations.process_queue` | `RETRANSLATION` o `TRACK_PUBLICATION`; `TRANSLATION_POLL` por la API |
| `operations.audit_log` | `retry_language` |
| `resilientmq.outbox_events` | `translate_content` (bus), después los eventos del idioma y el final del subtitulado |
