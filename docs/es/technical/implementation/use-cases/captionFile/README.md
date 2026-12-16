---
id: UC-004
name: captionFile
title: Subtitular un archivo
status: draft
origin: code
sourceOfTruth: code
---

# UC-004 Subtitular un archivo — implementación

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/captionFile/README.md) | [Análisis](../../../analysis/use-cases/captionFile/README.md) | [Diseño](../../../design/use-cases/captionFile/README.md) | **Implementación** | [Pruebas](../../../implementation/use-cases/captionFile/README.md#pruebas) |

Diseño: [README](../../../design/use-cases/captionFile/README.md)

## Código

| Elemento | Tipo | Ubicación | Verificado |
| --- | --- | --- | --- |
| `StartRunner` | ejecutor | `src/modules/work/start.runner.ts:55` | sí |
| `Dispatcher` | servicio | `src/modules/work/dispatcher.ts:21` | sí |
| `FileManagerOrders` | servicio | `src/modules/work/file-manager-orders.ts:19` | sí |
| `InboundService` | servicio | `src/modules/captionings/inbound.service.ts:29` | sí |
| `TranscriptionPollRunner`, `TranslationPollRunner` | ejecutor | `src/modules/work/transcription-poll.runner.ts:27`, `src/modules/work/translation-poll.runner.ts:26` | sí |
| `TranscriptReadyRunner` | ejecutor | `src/modules/work/transcript-ready.runner.ts:54` | sí |
| `TranslationReadyRunner` | ejecutor | `src/modules/work/translation-ready.runner.ts:25` | sí |
| `TrackPublicationRunner` | ejecutor | `src/modules/work/track-publication.runner.ts:34` | sí |
| `CaptioningLedger.trackPublished` | registro | `src/modules/captionings/captioning-ledger.ts:976` | sí |
| `MediaProvisionRunner` | ejecutor | `src/modules/work/media-provision.runner.ts` | sí |
| `CaptioningLedger.trackReady` | registro | `src/modules/captionings/captioning-ledger.ts:844` | sí |
| `CaptioningLedger.settle`, `completedWithoutSpeech` | registro | `src/modules/captionings/captioning-ledger.ts:1015`, `:1098` | sí |
| `ServiceOutcomes` | dominio | `src/modules/work/service-outcomes.ts:35` | sí |
| `SubtitleFormats`, `TrackNaming`, `SegmentFingerprint` | formatos | `src/modules/tracks/` | sí |
| `FileManagerClient`, `TranscriptionClient`, `TranslationClient` | cliente | `src/modules/clients/` | sí |

## Pruebas

| Prueba | Cubre | Ubicación |
| --- | --- | --- |
| captions a new medium: transcribes it, translates it into the default languages and stores every track | flujo principal | `tests/integration/captionings.spec.ts:84` |
| never replaces a caption put there by a person, and replaces one it generated | RN-011 | `tests/integration/captionings.spec.ts:126` |
| reaches the same end whatever the order of the events of the translation | RN-015 | `tests/integration/captionings.spec.ts:149` |
| asks for a new read grant when the address stopped working, a limited number of times | RN-006 | `tests/integration/captionings.spec.ts:177` |
| completes a medium without speech with no tracks | RN-009 | `tests/integration/captionings.spec.ts:196` |
| sends a captioning to transcription at once, however many the transcription service already has | RN-007 | `tests/integration/captionings.spec.ts:247`, `tests/integration/media-on-demand.spec.ts` |
| fails a captioning whose file no longer exists | RN-019 | `tests/integration/captionings.spec.ts:280` |
| waits while the file manager is busy | RN-019 | `tests/integration/captionings.spec.ts:287` |
| asks, polls and stores every track without a single message on the bus | RF-010 | `tests/integration/api-transport.spec.ts:37` |
| fails the captioning when the transcription service refuses it | RN-019 | `tests/integration/api-transport.spec.ts:54` |
| asks the file manager for the grant by an order, and sends the transcription with the address sealed for it | RF-010, RN-017 | `tests/integration/file-manager-bus.spec.ts:72` |
| stores the caption by an order and ends the track with the answer, keeping one put there by a person | RN-011 | `tests/integration/file-manager-bus.spec.ts:89` |
| fails the captioning when the file manager refuses the grant for good, and asks again later when the content has not arrived | RN-006 | `tests/integration/file-manager-bus.spec.ts:114` |
| publishes each track in its own job, once while it is unfinished | RN-010 | `tests/integration/worker.spec.ts:52` |
| fills the templates, the same names as before by default, and refuses a key without the language | RN-010 | `tests/unit/shared.spec.ts:11` |
| waits for a file whose content has not arrived, and starts once it is available | A1 | `tests/integration/file-lifecycle.spec.ts:75` |
| transcribes nothing when the request tells the language: it translates from that caption | A2 | `tests/integration/manual-captions.spec.ts:80` |
| asks for that caption once the transcription tells the language, and translates from it instead | A3 | `tests/integration/manual-captions.spec.ts:129` |
| sends the transcription at once without the address, gives a short grant only when asked | RN-007, paso 3 | `tests/integration/media-on-demand.spec.ts:52` |
| holds every track when the transcription reported a stretch | A9, A14, RN-020 | `tests/integration/review.spec.ts:108` |
| holds only the translation that reported pieces | A11, RN-020 | `tests/integration/review.spec.ts:144` |
| ends a partly completed translation with what was done, and names every language that failed | A12 | `tests/integration/remote-outcomes-events.spec.ts:125` |
| sends the same order again once past its deadline, and fails with transcription_timeout past the next | A6, E6 | `tests/integration/captioning-lifecycle.spec.ts:118` |
| fails the translated tracks with translation_content_too_large and still stores the original one | E7 | `tests/integration/order-size-translation.spec.ts:52` |
| fails with the reason of its strongest track when none was stored | E10 | `tests/integration/captioning-lifecycle.spec.ts:301` |
