---
id: UC-009
name: reviewCaptioning
title: Review a captioning
actor: Reviewer
package: Captionings
status: draft
origin: code
sourceOfTruth: code
requirement: RF-014, RF-015, RF-009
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
| Requirement | RF-014, RF-015, RF-009 |
| Domain entities | Captioning, Track, Review entry, Remote request |

## Context

A speech model can fall into a loop and write the same word for seconds, and a translation model can return a piece it could not translate. The transcription and translation services cut those stretches and report them instead of failing the whole job. The captioning service then keeps what they reported and holds the tracks concerned, so that no doubtful caption reaches the people who watch the video. A person reads what was reported and decides: publish as it is, transcribe the medium again, or give the captioning up. These cases are rare. The decision may take as long as it needs, because a captioning in review has no deadline.

## Stakeholders and interests

| Stakeholder | Interest |
| --- | --- |
| People who watch the video | Never see a caption with a stretch the services themselves flagged, unless a person accepted it. |
| Reviewer | Sees exactly what to check (stage, language, times, reason) and decides once, without races with another reviewer. |
| Requester or ordering service | Gets an ending it can act on: `completed`, `completed_with_failures` or `failed` with `review_rejected`, announced by the usual events. |
| Operator | No captioning waiting for a person holds a read grant or a deadline, and no job keeps moving it. |

## Preconditions

- The reviewer holds `captionings:review`. It also needs `captionings:read_all` to list and read the captionings of every requester. A decision itself acts on any requester's captioning.
- The captioning is in `needs_review` (`waiting_on` `captioning.review`). Every text is ready, at least one track is `held`, and every other track has ended.

## Postconditions

- Success, approve: the captioning moves to `publishing` and every held track is queued for its store. It then ends as in [Caption a file](../captionFile/README.md): `completed` or `completed_with_failures`.
- Success, retranscribe: the captioning is back in `waiting` with the same uuid, targets and priority. Its tracks, result parts and review are discarded, and `retranscriptions` grows by one. It starts again through [Caption a file](../captionFile/README.md), with new request uuids.
- Success, reject: the captioning is `failed` with `review_rejected`, its held tracks are failed, and `captioning_failed` is published. Tracks stored before the review stay stored.
- Failure: nothing changes. The answer says why.
- Minimal guarantee: a held track is stored only after `approve`, and two decisions at once take effect once.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 | Hears `captioning_review_required`, or sends `GET /v1/captionings?status=needs_review`. | Gives the captioning, its file, the language of the speech and the `review` list. The list holds `{stage, language, start_ms, end_ms, reason}`, transcription first, then each language by start. |
| 2 | Sends `GET /v1/captionings/{uuid}`. | Answers with the status `needs_review`, the tracks (`held` and ended ones), the history and `review`. |
| 3 | Watches the stretches of the medium the review names. | |
| 4 | Sends `POST /v1/captionings/{uuid}/approve`. | Checks the scope `captionings:review` and that the captioning exists. |
| 5 |  | Locks the row and checks it is still in `needs_review`. Moves it to `publishing` with `review_approved` in the history, sets the held tracks to `ready` and queues one `TRACK_PUBLICATION` each. |
| 6 |  | Records `approve_captioning` in the audit log. |
| 7 | Receives `202` with the captioning in `publishing`. | Stores each track as in [Caption a file](../captionFile/README.md), step 9. A caption of a person is still never replaced. |
| 8 | Hears `caption_published` per track, then `captioning_completed`. | Closes the captioning with its last track. |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 4 | The reviewer sends `POST /v1/captionings/{uuid}/retranscribe`. | Locks the row in `needs_review` and moves it to `waiting`. The history says how many tracks were discarded. Deletes its tracks and result parts, empties `review`, `language`, the request uuids and the grant renewals, adds one to `retranscriptions` and queues `CAPTIONING_START`. Records `retranscribe_captioning` and answers `202` in `waiting`. | [Caption a file](../captionFile/README.md), step 1 |
| A2 | 4 | The reviewer sends `POST /v1/captionings/{uuid}/reject`. | Locks the row in `needs_review` and fails it with `review_rejected`; its held tracks fail with it and nothing more is stored. Publishes `captioning_failed`, records `reject_captioning` and answers `200` in `failed`. | End |
| A3 | 1 | Only a translation reported pieces. | Only that track is held; the original and the other translations were stored before the review. Approving stores the held one; rejecting fails the captioning but keeps what was stored. | Step 2 |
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
| E5 | 7 | A held track cannot be stored after approval. | It fails as any other track (RN-010, RN-016). The captioning ends `completed_with_failures`, or `failed` when no track was stored or kept. | End |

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

## Scenarios

| ID | Path | Expected outcome | Covered by |
| --- | --- | --- | --- |
| S1 | Main flow, after A4 | Every track held, nothing stored; once approved, every track stored and `completed`. | `tests/integration/review.spec.ts:108` |
| S2 | Main flow, after A3 | Only the translation held, with the times of its segments; the others stored at once; approved, it is stored too. | `tests/integration/review.spec.ts:144` |
| S3 | A2 | `failed` with `review_rejected`, nothing more stored. | `tests/integration/review.spec.ts:162` |
| S4 | A1 | Back to `waiting` with the same uuid, held tracks and review discarded, a new transcription asked with a new request uuid. | `tests/integration/review.spec.ts:178` |
| S5 | E2, E4 | `403` without the scope; `409 not_in_review` for a captioning that does not wait for a review. | `tests/integration/review.spec.ts:218` |
| S6 | Message without `review` | Nothing held; the captioning goes on as before. | `tests/integration/review.spec.ts:239` |
| S7 | Waiting past every deadline | Never timed out, sent again or failed by the sweeper. | `tests/integration/review.spec.ts:251` |
| S8 | Two approvals at once | The held tracks are queued once. | `tests/integration/review.spec.ts:264` |
| S9 | A6 | Canceled with its held tracks. | not covered by a test of its own (the cancellation path is shared, `tests/integration/captionings.spec.ts:260`) |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)
