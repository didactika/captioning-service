---
id: UC-009
name: reviewCaptioning
title: Review a captioning
actor: Reviewer
package: Captionings
status: draft
origin: code
sourceOfTruth: code
entryPoints: POST /v1/captionings/:uuid/approve, POST /v1/captionings/:uuid/retranscribe, POST /v1/captionings/:uuid/reject
requirement: RF-014, RF-015, RF-009, RF-016
includes: 
extends: captionFile
---

# UC-009 Review a captioning

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | **Requirements** | [Analysis](../../../analysis/use-cases/reviewCaptioning/README.md) | [Design](../../../design/use-cases/reviewCaptioning/README.md) | [Implementation](../../../implementation/use-cases/reviewCaptioning/README.md) | [Tests](../../../implementation/use-cases/reviewCaptioning/README.md#tests) |

## Use-case information

| Field | Value |
| --- | --- |
| Actor | Reviewer |
| Secondary actors | File manager (stores the approved tracks), Transcription service (transcribes again), Translation service (translates again) |
| Package | Captionings |
| Goal | Decide about a captioning whose transcription or translation reported stretches it could not do well, before any held track is stored. |
| Type | Primary, essential |
| Level | User goal |
| Trigger | The event `captioning_review_required`, or a captioning found with `GET /v1/captionings?status=needs_review`. |
| Requirement | RF-014, RF-015, RF-009, RF-016 |
| Domain entities | Captioning, Language (track), Review entry, Remote request |

## Context

A speech model can fall into a loop and write the same word for seconds, and a translation model can return a piece it could not translate. The transcription and translation services cut those stretches and report them instead of failing the whole job. The captioning service then keeps what they reported and holds the tracks concerned, so that no doubtful caption reaches the people who watch the video. A person reads what was reported and decides: publish as it is, transcribe the medium again, or give the captioning up. These cases are rare. The decision may take as long as it needs, because a captioning in review has no deadline.

## Stakeholders and interests

| Stakeholder | Interest |
| --- | --- |
| People who watch the video | Never see a caption with a stretch the services themselves flagged, unless a person accepted it. |
| Reviewer | Sees exactly what to check (stage, language, times, reason), reads the held text itself, and decides once, without races with another reviewer; can ask for a clean transcript or shorter regions when a loop comes back. |
| Requester or ordering service | Gets an ending it can act on: `completed` when a language was stored, or `failed` with `review_rejected`, announced by the usual events, and each held language rejected told by `caption_failed`. |
| Operator | No captioning waiting for a person holds a read grant or a deadline, and no job keeps moving it. |

## Preconditions

- The reviewer holds `captionings:review`. It also needs `captionings:read_all` to list and read the captionings of every requester. A decision itself acts on any requester's captioning.
- The captioning is in `needs_review` (`waiting_on` `captioning.review`). Every text is ready, at least one track is `held`, and every other track has ended.

## Postconditions

- Success, approve: the captioning moves to `publishing` and every held language is queued for its store. It then ends as in [Caption a file](../captionFile/README.md).
- Success, retranscribe: the captioning is back in `waiting` with the same uuid, targets and priority, and the transcription options asked for, if any (`transcript_mode`, `region_max_seconds`). Its languages, result parts and review are discarded, and `retranscriptions` grows by one. It starts again through [Caption a file](../captionFile/README.md), with new request uuids.
- Success, reject: each held language is failed with `review_rejected` and `caption_failed`; the captioning ends `completed` when a language had been stored before the review, `failed` with `review_rejected` and `captioning_failed` when none was. Languages stored before the review stay stored.
- Failure: nothing changes. The answer says why.
- Minimal guarantee: a held track is stored only after `approve`, and two decisions at once take effect once.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 | Hears `captioning_review_required`, or sends `GET /v1/captionings?status=needs_review`. | Gives the captioning, its file, the language of the speech and the `review` list. The list holds `{stage, language, start_ms, end_ms, reason}`, transcription first, then each language by start. |
| 2 | Sends `GET /v1/captionings/{uuid}`. | Answers with the status `needs_review`, the languages (`held` and ended ones, `content_kept`), the history and `review`. |
| 3 | Sends `GET /v1/captionings/{uuid}/languages/{language}/content` for each held language, and watches the stretches of the medium the review names. | Answers the WebVTT of the held text (`text/vtt`), with `captionings:review` for the captioning of any requester. |
| 4 | Sends `POST /v1/captionings/{uuid}/approve`. | Checks the scope `captionings:review` and that the captioning exists. |
| 5 |  | Locks the row and checks it is still in `needs_review`. Moves it to `publishing` with `review_approved` in the history, sets the held tracks to `ready` and queues one `TRACK_PUBLICATION` each. |
| 6 |  | Records `approve_captioning` in the audit log. |
| 7 | Receives `202` with the captioning in `publishing`. | Stores each track as in [Caption a file](../captionFile/README.md), step 9. A caption of a person is still never replaced. |
| 8 | Hears `caption_published` per track, then `captioning_completed`. | Closes the captioning with its last track. |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 4 | The reviewer sends `POST /v1/captionings/{uuid}/retranscribe`, with no body or with `{"transcript_mode": "verbatim" \| "clean", "region_max_seconds": n}` (`0 < n ≤ 600`), for example `clean` when a loop comes back. | Locks the row in `needs_review` and moves it to `waiting`. The history says how many languages were discarded and which options were asked for. Keeps the options asked for on the captioning (`transcription.mode`, `transcription.region_max_seconds`); an option left out keeps the one it had. Deletes its languages and result parts, empties `review`, `language`, the request uuids and the grant renewals, adds one to `retranscriptions` and queues `CAPTIONING_START`, which sends the options in `options` of the transcription, by the bus and through the API. Records `retranscribe_captioning` and answers `202` in `waiting`. | [Caption a file](../captionFile/README.md), step 1 |
| A2 | 4 | The reviewer sends `POST /v1/captionings/{uuid}/reject`. | Locks the row in `needs_review` and fails each held language with `review_rejected` (`caption_failed`); nothing more is stored. The captioning ends by RN-012: `completed` when a language had been stored, `failed` with `review_rejected` (`captioning_failed`) when none was. Records `reject_captioning` and answers `200`. | End |
| A3 | 1 | Only a translation reported pieces. | Only that language is held; the original and the other translations were stored before the review. Approving stores the held one; rejecting fails it and the captioning completes with what was stored. | Step 2 |
| A4 | 1 | The transcription reported stretches. | Every track is held, because every translation comes from that text; nothing is stored before the decision. | Step 2 |
| A5 | 1 | The transcription left out every word for review. | The empty original track is held and nothing was translated; it is not taken for a medium without speech. | Step 2 |
| A6 | 3 | The requester, the ordering service or the file manager cancels the captioning in the meantime. | It is canceled with its held tracks, as in [Cancel a captioning](../cancelCaptioning/README.md). Any decision afterwards answers `409 not_in_review`. | End |

## Exception flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| E1 | 4 | No credential, or one not valid. | Answers `401 unauthorized`. | End |
| E2 | 4 | The credential lacks `captionings:review`. | Answers `403 insufficient_scope`. | End |
| E3 | 4 | The captioning does not exist. | Answers `404 not_found`. | End |
| E4 | 5 | The captioning is not in `needs_review`, or another decision moved it first. | Answers `409 not_in_review`; nothing changes. | End |
| E5 | 7 | A held language cannot be stored after approval. | It fails as any other language (RN-010, RN-016), with `caption_failed`, and may be retried (UC-010). The captioning ends `completed`, or `failed` when no language was stored or kept. | End |
| E6 | 4 | The body of `retranscribe` has another mode, a `region_max_seconds` not above 0 or above 600, or another field. | Answers `400 invalid_request`; nothing changes. | End |
| E7 | A1 | The model of the transcription service cannot honour an option asked for. | The transcription fails with `option_unsupported`, and the captioning with `transcription_option_unsupported` (UC-004). | End |
| E8 | 3 | The text of the language is no longer kept. | Answers `404 content_not_kept`. | Step 4 |

## Business rules

| ID | Rule |
| --- | --- |
| RN-020 | What the transcription or a translation reports is kept in `review`, and the tracks it concerns are held instead of stored: every track for the transcription, only its own for a translation. |
| RN-021 | With every text ready, some tracks held and every other track ended, the captioning waits in `needs_review`. It has no deadline and no read grants, and `captioning_review_required` is published. |
| RN-022 | Only a captioning in `needs_review` can be decided, on its locked row; otherwise `409 not_in_review`. |
| RN-023 | A decision needs `captionings:review`, acts on the captioning of any requester and is audited. |
| RN-024 | Request uuids count the retranscriptions, so a retranscription gets new work from the other services. |
| RN-025 | A message without `review` means nothing to check. A transcript whose every word was left out is held, not taken for silence. |
| RN-011 | A caption of a person is never replaced, approved or not. |
| RN-014 | A captioning in `needs_review` can be canceled like any other in progress. |
| RN-012 | A captioning ends `completed` with at least one language stored or kept, `failed` with none. |
| RN-030 | The held text is read by a reviewer, or by the requester, while it is kept. |
| RN-031 | The transcription options a review asked for are sent with every later transcription. |

## Special requirements

| Requirement | How it constrains this use case |
| --- | --- |
| RNF-010 Safety of published captions | Held tracks are queued for their store only by `approve`; `needs_review` has no deadline, and neither the sweeper nor the resend of undelivered orders touches it. |
| RNF-006 Security | The three decisions need `captionings:review`, a scope separate from `captionings:write`. The list of every requester's captionings needs `captionings:read_all`. |
| RNF-007 Traceability | Each decision is in the history of the captioning and in the audit log, with the identity that took it. |
| RNF-003 Restraint | Entering review revokes the read grants. A retranscription asks for new ones. |
| RNF-002 Reliability | The decision and its effects (tracks, jobs, events) are written in one transaction on a locked row. |

## Extension points

| Point | Where | What |
| --- | --- | --- |
| Extends: Held for review | [Caption a file](../captionFile/README.md), step 10, alternative flow A14 | When some tracks are held and every other track ended, this use case takes over until a person decides. |
| Back to the transcription | Alternative flow A1 | Continues with [Caption a file](../captionFile/README.md) from its first step. |
| Retry a rejected or failed language | Alternative flow A2, E5 | A language a review rejected cannot be retried; one that failed after approval can, by [Retry a language](../retryLanguage/README.md). |

## Scenarios

| ID | Path | Expected outcome | Covered by |
| --- | --- | --- | --- |
| S1 | Main flow, after A4 | Every language held, nothing stored; once approved, every language stored and `completed`. | `tests/integration/review.spec.ts:110` |
| S2 | Main flow, after A3 | Only the translation held, with the times of its segments; the others stored at once; approved, it is stored too. | `tests/integration/review.spec.ts:146` |
| S3 | A2, nothing stored | `failed` with `review_rejected`, nothing more stored, `caption_failed` for the held language. | `tests/integration/review.spec.ts:164` |
| S4 | A2, after A3 | The held translation fails with `review_rejected`; the captioning completes with the languages already stored. | `tests/integration/review.spec.ts:243` |
| S5 | A1 | Back to `waiting` with the same uuid, held languages and review discarded, a new transcription asked with a new request uuid. | `tests/integration/review.spec.ts:285` |
| S6 | A1 with options, E6 | `clean` and `region_max_seconds` kept, shown and sent with every later transcription; invalid values answer `400`. | `tests/integration/review.spec.ts:180`, `tests/integration/api-transport.spec.ts:77` |
| S7 | E7 | `transcription_option_unsupported`. | `tests/integration/review.spec.ts:232` |
| S8 | Step 3, E8 | The held text answered as WebVTT to a reviewer of any requester; `404 content_not_kept` once stored. | `tests/integration/languages.spec.ts:284` |
| S9 | E2, E4 | `403` without the scope; `409 not_in_review` for a captioning that does not wait for a review. | `tests/integration/review.spec.ts:325` |
| S10 | Message without `review` | Nothing held; the captioning goes on as before. | `tests/integration/review.spec.ts:346` |
| S11 | Waiting past every deadline | Never timed out, sent again or failed by the sweeper. | `tests/integration/review.spec.ts:358` |
| S12 | Two approvals at once | The held languages are queued once. | `tests/integration/review.spec.ts:371` |
| S13 | A6 | Canceled with its held tracks. | not covered by a test of its own (the cancellation path is shared, `tests/integration/captionings.spec.ts:260`) |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)
