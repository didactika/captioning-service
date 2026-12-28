---
id: UC-010
name: retryLanguage
title: Retry a language
status: draft
origin: code
sourceOfTruth: code
---

# UC-010 Retry a language — analysis realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/retryLanguage/README.md) | **Analysis** | [Design](../../../design/use-cases/retryLanguage/README.md) | [Implementation](../../../implementation/use-cases/retryLanguage/README.md) | [Tests](../../../implementation/use-cases/retryLanguage/README.md#tests) |

Requirements: [README](../../../requirements/use-cases/retryLanguage/README.md)

## Participating classes

| Class | Stereotype | Responsibility |
| --- | --- | --- |
| Captionings API | boundary | Receives the retry and the reads of one language, and answers the refusals. |
| CaptioningController | control | Finds the captioning as its own requester, and reads one language. |
| Captioning ledger | control | Checks the language on the locked row, reopens the captioning, moves the language with its history and queues the job. |
| Retranslation runner | control | Sends the one language to the translation service, from the text of the original. |
| Publication runner | control | Stores the original again. |
| Translation poll, Order consumer | boundary | Bring the result of the retry by its own request uuid. |
| Event outbox | control | Saves `translate_content`, `caption_published` or `caption_failed`, and the end of the captioning, with their change. |
| Captioning, Track, RemoteRequest, Job | entity | What the retry reads and changes. |

## Collaboration

### The retry

![Collaboration: the retry](./collaboration.svg)

### Sending and result

![Collaboration: sending and result](./collaboration-result.svg)

## Notes

- The retry never transcribes: every language shares the one transcription of the captioning, whose text the original keeps while a language is failed.
- Only the ledger changes a status. Two retries at once meet on the locked row: the second finds the language no longer failed.
- The result of a retried translation is matched by its own request uuid, so a late answer of the first translation changes nothing.
