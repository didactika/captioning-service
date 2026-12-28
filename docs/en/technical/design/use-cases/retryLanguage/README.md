---
id: UC-010
name: retryLanguage
title: Retry a language
status: draft
origin: code
sourceOfTruth: code
---

# UC-010 Retry a language — design realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/retryLanguage/README.md) | [Analysis](../../../analysis/use-cases/retryLanguage/README.md) | **Design** | [Implementation](../../../implementation/use-cases/retryLanguage/README.md) | [Tests](../../../implementation/use-cases/retryLanguage/README.md#tests) |

Analysis: [README](../../../analysis/use-cases/retryLanguage/README.md)

## Elements

| Design element | Kind | Code target |
| --- | --- | --- |
| `CaptioningsController.retry`, `language` | HTTP routes, scopes `captionings:write` and `captionings:read` | `src/modules/captionings/captionings.controller.ts` |
| `CaptioningsService.retry`, `language`, `trackOf`, `languageCode` | service: the requester's own captioning, the outcome of the ledger turned into `202`, `404` or `409` | `src/modules/captionings/captionings.service.ts` |
| `CaptioningLedger.languageRetried` | ledger: checks, reopens, moves the language and queues the job, in one transaction on the locked row | `src/modules/captionings/captioning-ledger.ts` |
| `CaptioningLedger.retranslationSent`, `lockedByTranslation`, `runningTranslations`, `translationDone` | ledger: the order of the retry, and the messages of a translation matched by the request named on the language | `src/modules/captionings/captioning-ledger.ts` |
| `CaptioningLedger.moveTracks`, `stepped`, `failTracks`, `closeTracks`, `close`, `releaseText` | ledger: every move of a language with its history and its event; the end of the captioning; the text kept while a language is failed | `src/modules/captionings/captioning-ledger.ts` |
| `RetranslationRunner` | job `RETRANSLATION`: the order or the call with one target | `src/modules/work/retranslation.runner.ts` |
| `TranslationPollRunner.requestsOf`, `poll` | job `TRANSLATION_POLL`: every translation request of the captioning still running | `src/modules/work/translation-poll.runner.ts` |
| `RequestUuids.language`, `retranslation` | uuid of a language; request uuid of a retry | `src/modules/captionings/request-uuids.ts` |
| `CaptioningSweeper.resend` | sends a retry again by queueing its `RETRANSLATION` | `src/modules/worker/captioning-sweeper.ts` |
| `RetryOutcome`, `LanguageSelection`, `LanguageView` | types | `src/types/captionings/` |

## Sequence

### The request

![Sequence: the request](./sequence.svg)

### Queuing and result

![Sequence: queuing and result](./sequence-result.svg)

## Contracts

| Operation | Input | Output | Errors |
| --- | --- | --- | --- |
| `GET /v1/captionings/{uuid}/languages/{language}` | uuid, language | `200` the language | `400`, `401`, `403`, `404` |
| `POST /v1/captionings/{uuid}/languages/{language}/retry` | uuid, language, no body | `202` the captioning | `400`, `401`, `403 insufficient_scope`, `404 not_found`, `409 language_not_failed`, `409 language_not_retryable`, `409 captioning_in_progress` |
| `GET /v1/captionings?language_status=failed` | `language_status`, `language`, `reference_prefix`, … | `200` a page of captionings | `400`, `401`, `403` |
| `<translation>.translate_content` (sent) | `request.uuid` of the retry, `source_language`, `target_languages: [language]`, segments of the original | | `translation_content_too_large` when over `EVENT_MAX_BYTES` |
| `<namespace>.caption_failed`, `caption_published` (published) | | `captioning`, `file`, `track {uuid, language, kind, status}`, `failure` | |
| `<namespace>.captioning_completed` (published again) | | `languages[]` with the outcome of each | |

## Data touched

| Table or entity | Operation |
| --- | --- |
| `captioning.captioning` | `status` back to `TRANSLATION_REQUESTED` or `PUBLISHING`, `finished_at` and `failure` emptied, history step, new deadline; later closed again |
| `captioning.track` | `FAILED` to `PENDING` (or `READY`): `attempts` + 1, `translation_uuid` of the retry, `failure`, text, key and `stored_at` emptied, `store_attempts` 0, history step `retry_requested` |
| `captioning.result_part` | parts of the language deleted |
| `operations.process_queue` | `RETRANSLATION` or `TRACK_PUBLICATION`; `TRANSLATION_POLL` through the API |
| `operations.audit_log` | `retry_language` |
| `resilientmq.outbox_events` | `translate_content` (bus), then the events of the language and the end of the captioning |
