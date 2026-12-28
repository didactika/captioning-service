---
id: UC-010
name: retryLanguage
title: Retry a language
actor: Requester
package: Captionings
status: draft
origin: code
sourceOfTruth: code
entryPoints: POST /v1/captionings/:uuid/languages/:language/retry, RETRANSLATION
requirement: RF-017, RF-016, RF-009
includes: 
extends: 
---

# UC-010 Retry a language

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | **Requirements** | [Analysis](../../../analysis/use-cases/retryLanguage/README.md) | [Design](../../../design/use-cases/retryLanguage/README.md) | [Implementation](../../../implementation/use-cases/retryLanguage/README.md) | [Tests](../../../implementation/use-cases/retryLanguage/README.md#tests) |

## Use-case information

| Field | Value |
| --- | --- |
| Actor | Requester |
| Secondary actors | Translation service (translates the language again), File manager (stores the original again) |
| Package | Captionings |
| Goal | Get a language that failed, without asking again for the whole captioning nor paying again for its transcription. |
| Type | Primary, essential |
| Level | User goal |
| Trigger | `POST /v1/captionings/{uuid}/languages/{language}/retry`, usually after `caption_failed`, or after finding the captioning with `GET /v1/captionings?language_status=failed`. |
| Requirement | RF-017, RF-016, RF-009 |
| Domain entities | Captioning, Language (track), Remote request, Job |

## Context

A captioning has one transcription, shared by all its languages, and each language then goes its own way: a translation engine may be down for one language, or a store may be refused. The captioning still completes with the languages that were stored, and each failed language keeps its own failure. Once the cause is fixed, the requester asks again for that one language: the service translates it again from the text of the speech it kept, or stores the original again, and reopens the captioning until that language ends.

## Stakeholders and interests

| Stakeholder | Interest |
| --- | --- |
| Requester | Gets the missing language without a new captioning, a new transcription or a second translation of the same retry; reads the outcome as before, by the captioning and its events. |
| People who watch the video | Get the caption in their language once the cause is fixed. |
| Translation service | Receives one request per retry, with one target language, never the same retry twice. |
| Operator | Can find every language to retry (`language_status=failed`) and see each attempt in the history of the language. |
| Reviewer | A text a review rejected is never stored through a retry. |

## Preconditions

- The requester holds `captionings:write` and is the requester of the captioning (whatever its other scopes).
- The captioning has a record of the language, and the language is `failed`.
- The text of the original language is kept (RN-029): some language of the captioning is failed.

## Postconditions

- Success, translation: the language is `pending`, with `attempts` one higher, a new `translation.uuid` and `retry_requested` in its history; a `RETRANSLATION` job is queued. The captioning is in `translation_requested` (reopened when it had ended or waited for a review) and ends again by RN-012 once its languages end.
- Success, original: the language is `ready`, with `attempts` one higher and `retry_requested` in its history; a `TRACK_PUBLICATION` job is queued; the captioning is in `publishing` (or goes on in the translation).
- Failure: nothing changes; the answer says why.
- Minimal guarantee: a retry sent twice at once translates once, and a reopened captioning never gives its file two captionings in progress.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 | Hears `caption_failed`, or sends `GET /v1/captionings?language_status=failed`. | Gives the failed language with its `uuid`, its failure and the captioning. |
| 2 | Sends `GET /v1/captionings/{uuid}/languages/{language}`. | Answers the language: `status: failed`, `failure`, `attempts`, `translation.uuid` and `history`. |
| 3 | Sends `POST /v1/captionings/{uuid}/languages/{language}/retry`. | Checks the scope `captionings:write` and that the captioning is the requester's own. |
| 4 |  | Locks the row of the captioning, reads its languages and checks that this one is `failed`, not rejected by a review, and that the text of the original is kept. |
| 5 |  | The language is a translation and the captioning had ended: checks that its file has no other captioning in progress, and moves it to `translation_requested` with `reopened: language <code> retried` in its history, `finished_at` and `failure` emptied, and a new deadline. |
| 6 |  | Moves the language to `pending` with `retry_requested`, `attempts` + 1, a new `translation.uuid` named after the captioning, the language and the attempt, its failure and text emptied; queues `RETRANSLATION`. |
| 7 |  | Records `retry_language` in the audit log. |
| 8 | Receives `202` with the captioning. | |
| 9 |  | `RETRANSLATION` sends `translate_content` (bus) or `POST /v1/translations` (API) with the text of the original, its language as source and only this language as target. |
| 10 | Hears `caption_published` for the language, then `captioning_completed`. | Takes the result as for any translation (UC-004), stores the language and closes the captioning again. |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 5 | The language is the original, whose store failed. | Moves the captioning to `publishing` (reopened when it had ended), the language to `ready` with `retry_requested` and `attempts` + 1, and queues `TRACK_PUBLICATION`; the store goes as in UC-004. | Step 7 |
| A2 | 5 | The captioning is still translating. | It stays in its status; the retry is noted in its history and its deadline starts again. | Step 6 |
| A3 | 5 | The captioning is in `publishing` and a translation is retried. | It moves back to `translation_requested`, with the reason in its history. | Step 6 |
| A4 | 5 | The captioning waits for a review. | It moves to `translation_requested` (or `publishing` for the original); once the retried language ends and held languages remain, it waits in `needs_review` again. | Step 6 |
| A5 | 10 | The translation of the language fails again. | The language fails again, with `caption_failed`; the captioning ends again by RN-012 and may be retried once more. | End |
| A6 | 10 | The captioning had been approved after a review of its transcription. | The language translated again is not held for that review. | Step 10 |
| A7 | 9 | The translation service is reached through its API. | The poll of the captioning reads this request too, by its own `request.uuid`, until it ends. | Step 10 |

## Exception flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| E1 | 3 | No credential, or one not valid. | Answers `401 unauthorized`. | End |
| E2 | 3 | The credential lacks `captionings:write`. | Answers `403 insufficient_scope`. | End |
| E3 | 3 | The captioning does not exist or belongs to another requester. | Answers `404 not_found`. | End |
| E4 | 4 | The captioning has no such language and did not ask for it. | Answers `404 not_found`. | End |
| E5 | 4 | The language is not `failed`, or a retry sent at the same time took it first. | Answers `409 language_not_failed`; nothing changes. | End |
| E6 | 4 | A review rejected the language or its original, the text of the speech is no longer kept, or the captioning failed before that text existed (its transcription failed). | Answers `409 language_not_retryable`: the captioning is asked for again as a whole. | End |
| E7 | 5 | The file has another captioning in progress. | Answers `409 captioning_in_progress`; nothing changes. | End |
| E8 | 9 | The order would be larger than `EVENT_MAX_BYTES`, or the API refuses it. | The language fails again (`translation_content_too_large`, `translation_<code>`), with `caption_failed`. | End |

## Business rules

| ID | Rule |
| --- | --- |
| RN-026 | The uuid of a language is derived from the captioning and the language: the same on every retry and in every event. |
| RN-027 | Every move of a language is written in its history and told by its own event. |
| RN-028 | Only a failed language is retried, on the locked row, translated again from the original or stored again; the captioning is reopened and ends again. |
| RN-029 | The text of the original is kept while any language is failed. |
| RN-012 | The captioning ends `completed` with at least one language stored or kept, `failed` with none. |
| RN-003 | A file never has two captionings in progress, also when one is reopened. |
| RN-013 | Only its own requester acts on a captioning. |

## Special requirements

| Requirement | How it constrains this use case |
| --- | --- |
| RNF-002 Reliability | The checks, the moves, the job and the history are written in one transaction on the locked row; the request uuid of the retry is derived, so a job that runs again sends the same request, taken once by the translation service. |
| RNF-006 Security | Needs `captionings:write`; `captionings:read_all` does not let a requester retry the captioning of another. |
| RNF-007 Traceability | `attempts`, `translation.uuid` and the history of the language, and the history of the captioning, say what was retried and when; the audit log says who. |
| RNF-010 Safety of published captions | A language a review rejected is never retried. |

## Extension points

| Point | Where | What |
| --- | --- | --- |
| Back to the translation | Step 9 | Continues as the translation of [Caption a file](../captionFile/README.md), step 7, for one language. |
| Back to the store | Alternative flow A1 | Continues as the store of [Caption a file](../captionFile/README.md), step 9. |

## Scenarios

| ID | Path | Expected outcome | Covered by |
| --- | --- | --- | --- |
| S1 | Main flow | The failed translation is sent again with a new request, stored, and the captioning completes again. | `tests/integration/languages.spec.ts:172` |
| S2 | A1 | The original whose store failed is stored again and the failed captioning completes. | `tests/integration/languages.spec.ts:200` |
| S3 | E3, E4, E5, E6 | `404` for another requester or an unknown language, `409 language_not_failed`, `409 language_not_retryable` after a failed transcription. | `tests/integration/languages.spec.ts:224` |
| S4 | E6, rejected | `409 language_not_retryable` for a language a review rejected. | `tests/integration/languages.spec.ts:242` |
| S5 | Two retries at once | One `202`, one `409`, one `RETRANSLATION`, one order. | `tests/integration/languages.spec.ts:252` |
| S6 | E7 | `409 captioning_in_progress`; the language stays failed. | `tests/integration/languages.spec.ts:265` |
| S7 | A6 | After an approved review, the language translated again is stored, not held. | `tests/integration/review.spec.ts:261` |
| S8 | A7, A5 | Through the API: a request of its own with one target; it fails again and the captioning completes again. | `tests/integration/api-transport.spec.ts:56` |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)
