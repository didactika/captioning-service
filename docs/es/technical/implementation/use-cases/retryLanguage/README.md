---
id: UC-010
name: retryLanguage
title: Reintentar un idioma
status: draft
origin: code
sourceOfTruth: code
---

# UC-010 Reintentar un idioma — implementación

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/retryLanguage/README.md) | [Análisis](../../../analysis/use-cases/retryLanguage/README.md) | [Diseño](../../../design/use-cases/retryLanguage/README.md) | **Implementación** | [Pruebas](../../../implementation/use-cases/retryLanguage/README.md#pruebas) |

Diseño: [README](../../../design/use-cases/retryLanguage/README.md)

## Código

| Elemento | Tipo | Ubicación | Verificado |
| --- | --- | --- | --- |
| `CaptioningsController.language`, `retry` | controlador | `src/modules/captionings/captionings.controller.ts:80`, `:118` | sí |
| `CaptioningsService.retry`, `language`, `trackOf`, `languageCode` | servicio | `src/modules/captionings/captionings.service.ts:314`, `:350`, `:518`, `:534` | sí |
| `CaptioningLedger.languageRetried`, `retranslationSent`, `fileBusy` | registro | `src/modules/captionings/captioning-ledger.ts:1296`, `:1365`, `:1389` | sí |
| `CaptioningLedger.close`, `failTracks`, `closeTracks`, `moveTracks`, `stepped`, `forgetTranslations`, `releaseText` | registro | `src/modules/captionings/captioning-ledger.ts:1548`, `:1640`, `:1660`, `:1687`, `:1705`, `:1722`, `:1737` | sí |
| `CaptioningLedger.translationDone`, `runningTranslations`, `lockedByTranslation` | registro | `src/modules/captionings/captioning-ledger.ts:1781`, `:1793`, `:1866` | sí |
| `RetranslationRunner.run` | ejecutor | `src/modules/work/retranslation.runner.ts:39` | sí |
| `TranslationPollRunner.run`, `requestsOf`, `poll` | ejecutor | `src/modules/work/translation-poll.runner.ts:44`, `:88`, `:102` | sí |
| `RequestUuids.language`, `retranslation` | nombres de petición | `src/modules/captionings/request-uuids.ts:42`, `:57` | sí |
| `CaptioningViews.language` | vista | `src/modules/captionings/captioning.views.ts:55` | sí |
| Ruta, etapa y trabajo de un idioma de `RETRANSLATION` | worker | `src/modules/worker/service.worker.ts:40`, `:51`, `:119` | sí |
| `RETRANSLATION` reenviado por el barrido | worker | `src/modules/worker/captioning-sweeper.ts:172` | sí |
| Identidad de `RETRANSLATION` | cola | `src/modules/queue/process-identity.registry.ts:26` | sí |
| `uuid`, `history`, `attempts`, `translation_uuid` de un idioma; `RETRANSLATION` | esquema | `src/database/prisma/schemas/captioning.prisma`, `operations.prisma`; migration `20261217180000_language_records` | sí |
| `RetryOutcome`, `LanguageSelection`, `LanguageView` | tipos | `src/types/captionings/captioning-ledger.types.d.ts`, `captionings.types.d.ts` | sí |

## Pruebas

| Prueba | Cubre | Ubicación |
| --- | --- | --- |
| gives every language a uuid derived from the captioning and the language, and writes its history on every move | RN-026, RN-027 | `tests/integration/languages.spec.ts:130` |
| reads one language, with the visibility of its captioning | paso 2, RN-013 | `tests/integration/languages.spec.ts:158` |
| translates a failed language again from the original text, reopening the captioning, and completes it again | flujo principal, RN-028, RN-029 | `tests/integration/languages.spec.ts:172` |
| stores the original again when its store failed | A1 | `tests/integration/languages.spec.ts:200` |
| refuses what cannot be retried | E3, E4, E5, E6 | `tests/integration/languages.spec.ts:224` |
| refuses a language a review rejected | E6, RNF-010 | `tests/integration/languages.spec.ts:242` |
| translates once when the same language is retried twice at the same time | RNF-002 | `tests/integration/languages.spec.ts:252` |
| does not reopen a captioning whose file has another one in progress | E7, RN-003 | `tests/integration/languages.spec.ts:265` |
| does not hold again a language retried once a review approved the text it is translated from | A6 | `tests/integration/review.spec.ts:261` |
| asks the translation service again, through its API, for a failed language, and reads its own request | A7, A5 | `tests/integration/api-transport.spec.ts:56` |
| is a UUID version 5 of the captioning and the language; names a new translation for every attempt | RN-026 | `tests/unit/language-records.spec.ts:9`, `:17` |
| the migration gives existing languages the same uuid | RN-026 | `tests/integration/language-records-migration.spec.ts:74` |
| las rutas, los eventos y sus ejemplos siguen los contratos | contratos | `tests/contract/openapi.spec.ts`, `tests/contract/asyncapi.spec.ts` |
