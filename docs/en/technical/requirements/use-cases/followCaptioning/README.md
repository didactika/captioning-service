---
id: UC-005
name: followCaptioning
title: Follow captionings
actor: Requester, Reviewer
package: Captionings
status: draft
origin: code
sourceOfTruth: code
entryPoints: GET /v1/captionings, GET /v1/captionings/:uuid, GET /v1/captionings/:uuid/languages/:language, GET /v1/captionings/:uuid/languages/:language/content
requirement: RF-007, RF-015, RF-016
includes: 
extends: 
---

# UC-005 Follow captionings

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | **Requirements** | [Analysis](../../../analysis/use-cases/followCaptioning/README.md) | [Design](../../../design/use-cases/followCaptioning/README.md) | [Implementation](../../../implementation/use-cases/followCaptioning/README.md) | [Tests](../../../implementation/use-cases/followCaptioning/README.md#tests) |

## Use-case information

| Field | Value |
| --- | --- |
| Actor | Requester, Reviewer |
| Secondary actors | None |
| Package | Captionings |
| Goal | Know where a captioning and its tracks are, what was asked of the other services, and what a review must check. |
| Type | Primary, essential |
| Level | User goal |
| Trigger | `GET /v1/captionings/{uuid}` or `GET /v1/captionings`. |
| Requirement | RF-007, RF-015 |
| Domain entities | Captioning, Track, Review entry |

## Context

An integrator reads one captioning, or lists its captionings by status, reference or file, page by page. A reviewer lists those in `needs_review` to decide about them. The answer carries everything needed to follow the work without asking the other services: the status, what it waits on and until when, the history, each track with its status and failure, the request uuids sent to transcription and translation, and the stretches a review must check.

## Stakeholders and interests

| Stakeholder | Interest |
| --- | --- |
| Requester | Sees only its own captionings, and every detail of them, in one call. |
| Reviewer | Finds every captioning that waits for a review, whoever asked for it, with what to check. |
| Other requesters | Their captionings are never shown to someone who may not see them, not even their existence. |

## Preconditions

- The caller holds `captionings:read`. With `captionings:read_all` it sees the captionings of every requester.

## Postconditions

- Success: The caller sees the captioning or the page asked for.
- Failure: Nothing is shown; the answer says why.
- Minimal guarantee: A captioning of another requester is never revealed: it answers `404` as if it did not exist.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 | Sends `GET /v1/captionings/{uuid}`. | Checks the credential and the scope. |
| 2 |  | Finds the captioning among those the caller may see. |
| 3 |  | Answers `200` with `status`, `waiting_on` and `deadline_at`, `history` (`{status, at, reason?}`), `target_languages` and `language`, each language (`uuid`, `language`, `kind`, `status`, `key`, `model`, `failure`, `attempts`, `translation.uuid`, `content_kept`, `history`, `stored_at`), the requests sent (`transcription` with its options, `translation`), `failure` and `review`. |
| 4 | Sends `GET /v1/captionings` with `status`, `reference`, `reference_prefix`, `file_uuid`, `language`, `language_status`, and `page` and `limit` or `cursor`. | Answers `200` in HAL, newest first: `data`, `pagination` and `_links`. Every filter combines with the others and is served by an index. |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 4 | The reviewer lists `status=needs_review` with `captionings:read_all`. | Lists the captionings of every requester that wait for a review, each with its `review`. | End |
| A2 | 4 | The caller pages by `cursor`. | Answers the next page and `pagination.nextCursor`; the links hold only `self` and `next`. | End |
| A3 | 4 | A cancellation arrived before its captioning. | That placeholder is not listed. | End |
| A4 | 1 | The caller sends `GET /v1/captionings/{uuid}/languages/{language}`. | Answers the one language, with the visibility of its captioning; `404` for a language the captioning does not have. | End |
| A5 | 1 | The caller sends `GET /v1/captionings/{uuid}/languages/{language}/content`. | Answers the WebVTT while the text is kept, or `404 content_not_kept`; `captionings:review` reads any requester. | End |
| A6 | 4 | The caller lists `language_status=failed`, or a campaign with `reference_prefix`. | Answers the captionings with a language to retry, which goes on with [Retry a language](../retryLanguage/README.md). | End |

## Exception flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| E1 | 1 | No credential, or one not valid. | Answers `401 unauthorized`. | End |
| E2 | 1 | The credential lacks `captionings:read`. | Answers `403 insufficient_scope`. | End |
| E3 | 2 | The captioning does not exist or belongs to another requester. | Answers `404 not_found`. | End |
| E4 | 4 | The cursor was not written by the service, `page` comes with `cursor`, `page`/`limit` are not decimal digits, or a filter has a value it does not take (`completed_with_failures` among them). | Answers `400 invalid_request`. | End |
| E5 | 1 | More than `RATE_LIMIT_PER_MINUTE` calls in a minute. | Answers `429 rate_limited`. | End |

## Business rules

| ID | Rule |
| --- | --- |
| RN-013 | A requester sees only its own captionings unless it holds `captionings:read_all`; a captioning of another answers `404`. |
| RN-020 | The `review` of a captioning lists what the transcription and the translations reported, with stage, language and times. |
| RN-026 | Every language has a uuid derived from the captioning and the language. |
| RN-027 | Every move of a language is in its history. |
| RN-029 | The text of a language can be read while it is kept. |

## Special requirements

| Requirement | How it constrains this use case |
| --- | --- |
| RNF-006 Security | Every route needs a credential with `captionings:read`. |
| RNF-007 Traceability | The answer carries the history and the request uuids sent to the other services. |
| RNF-009 Interoperability | Lists follow the HAL shape of `@didactika/prisma-autoread`; the answers follow `docs/api/openapi.yaml`. |

## Extension points

| Point | Where | What |
| --- | --- | --- |
| Decide | After step 3, for a captioning in `needs_review` | The reviewer goes on with [Review a captioning](../reviewCaptioning/README.md). |
| Retry | After step 3 or A6, for a failed language | The requester goes on with [Retry a language](../retryLanguage/README.md). |

## Scenarios

| ID | Path | Expected outcome | Covered by |
| --- | --- | --- | --- |
| S1 | Main flow | The captioning asked for is listed and read. | `tests/integration/captionings.spec.ts:260` |
| S2 | `captionings:read_all` | Reads the captionings of others. | `tests/integration/api-hardening.spec.ts:120` |
| S3 | A3 | A cancellation that arrived first is not listed. | `tests/integration/captioning-lifecycle.spec.ts:350` |
| S4 | Deadline shown | Every move writes a deadline, shown with what it waits on. | `tests/integration/captioning-lifecycle.spec.ts:96` |
| S5 | E4 | `400` for a cursor not written by the service, and for page or limit not in decimal digits. | `tests/integration/api-hardening.spec.ts:137`, `:152` |
| S6 | A1 | A captioning in review shows its `review`. | `tests/integration/review.spec.ts:110` |
| S7 | A4 | One language read, `404` for another requester or a language it does not have. | `tests/integration/languages.spec.ts:158` |
| S8 | A5 | The held text answered; `content_not_kept` once stored. | `tests/integration/languages.spec.ts:284` |
| S9 | Step 4, A6 | Listed by target language, status of a language and prefix of the reference, combined; `completed_with_failures` refused. | `tests/integration/languages.spec.ts:306` |
| S10 | Index of every filter | The plan of each filter uses its index. | `tests/integration/languages.spec.ts:330` |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)
