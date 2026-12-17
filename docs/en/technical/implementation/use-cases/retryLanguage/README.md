---
id: UC-010
name: retryLanguage
title: Retry a language
status: draft
origin: code
sourceOfTruth: code
---

# UC-010 Retry a language — implementation

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/retryLanguage/README.md) | [Analysis](../../../analysis/use-cases/retryLanguage/README.md) | [Design](../../../design/use-cases/retryLanguage/README.md) | **Implementation** | [Tests](../../../implementation/use-cases/retryLanguage/README.md#tests) |

Design: [README](../../../design/use-cases/retryLanguage/README.md)

## Code

| Element | Kind | Location | Verified |
| --- | --- | --- | --- |
| `CaptioningsController.language`, `retry` | controller | `src/modules/captionings/captionings.controller.ts:80`, `:118` | yes |
| `CaptioningsService.retry`, `language`, `trackOf`, `languageCode` | service | `src/modules/captionings/captionings.service.ts:314`, `:350`, `:518`, `:534` | yes |
| `CaptioningLedger.languageRetried`, `retranslationSent`, `fileBusy` | ledger | `src/modules/captionings/captioning-ledger.ts:1296`, `:1365`, `:1389` | yes |
| `CaptioningLedger.close`, `failTracks`, `closeTracks`, `moveTracks`, `stepped`, `forgetTranslations`, `releaseText` | ledger | `src/modules/captionings/captioning-ledger.ts:1548`, `:1640`, `:1660`, `:1687`, `:1705`, `:1722`, `:1737` | yes |
| `CaptioningLedger.translationDone`, `runningTranslations`, `lockedByTranslation` | ledger | `src/modules/captionings/captioning-ledger.ts:1781`, `:1793`, `:1866` | yes |
| `RetranslationRunner.run` | runner | `src/modules/work/retranslation.runner.ts:39` | yes |
| `TranslationPollRunner.run`, `requestsOf`, `poll` | runner | `src/modules/work/translation-poll.runner.ts:44`, `:88`, `:102` | yes |
| `RequestUuids.language`, `retranslation` | request names | `src/modules/captionings/request-uuids.ts:42`, `:57` | yes |
| `CaptioningViews.language` | view | `src/modules/captionings/captioning.views.ts:55` | yes |
| `RETRANSLATION` route, stage and job of one language | worker | `src/modules/worker/service.worker.ts:40`, `:51`, `:119` | yes |
| `RETRANSLATION` resent by the sweeper | worker | `src/modules/worker/captioning-sweeper.ts:172` | yes |
| `RETRANSLATION` identity | queue | `src/modules/queue/process-identity.registry.ts:26` | yes |
| `uuid`, `history`, `attempts`, `translation_uuid` of a language; `RETRANSLATION` | schema | `src/database/prisma/schemas/captioning.prisma`, `operations.prisma`; migration `20261217180000_language_records` | yes |
| `RetryOutcome`, `LanguageSelection`, `LanguageView` | types | `src/types/captionings/captioning-ledger.types.d.ts`, `captionings.types.d.ts` | yes |

## Tests

| Test | Covers | Location |
| --- | --- | --- |
| gives every language a uuid derived from the captioning and the language, and writes its history on every move | RN-026, RN-027 | `tests/integration/languages.spec.ts:130` |
| reads one language, with the visibility of its captioning | step 2, RN-013 | `tests/integration/languages.spec.ts:158` |
| translates a failed language again from the original text, reopening the captioning, and completes it again | main flow, RN-028, RN-029 | `tests/integration/languages.spec.ts:172` |
| stores the original again when its store failed | A1 | `tests/integration/languages.spec.ts:200` |
| refuses what cannot be retried | E3, E4, E5, E6 | `tests/integration/languages.spec.ts:224` |
| refuses a language a review rejected | E6, RNF-010 | `tests/integration/languages.spec.ts:242` |
| translates once when the same language is retried twice at the same time | RNF-002 | `tests/integration/languages.spec.ts:252` |
| does not reopen a captioning whose file has another one in progress | E7, RN-003 | `tests/integration/languages.spec.ts:265` |
| does not hold again a language retried once a review approved the text it is translated from | A6 | `tests/integration/review.spec.ts:261` |
| asks the translation service again, through its API, for a failed language, and reads its own request | A7, A5 | `tests/integration/api-transport.spec.ts:56` |
| is a UUID version 5 of the captioning and the language; names a new translation for every attempt | RN-026 | `tests/unit/language-records.spec.ts:9`, `:17` |
| the migration gives existing languages the same uuid | RN-026 | `tests/integration/language-records-migration.spec.ts:74` |
| the routes, the events and their examples follow the contracts | contracts | `tests/contract/openapi.spec.ts`, `tests/contract/asyncapi.spec.ts` |
