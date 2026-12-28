---
id: UC-006
name: cancelCaptioning
title: Cancel a captioning
actor: Requester, OrderingService, FileManager
package: Captionings
status: draft
origin: code
sourceOfTruth: code
entryPoints: "DELETE /v1/captionings/:uuid, {namespace}.cancel_captioning, {files}.file_deleted, REMOTE_CANCELLATION"
requirement: RF-008
includes: 
extends: 
---

# UC-006 Cancel a captioning

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | **Requirements** | [Analysis](../../../analysis/use-cases/cancelCaptioning/README.md) | [Design](../../../design/use-cases/cancelCaptioning/README.md) | [Implementation](../../../implementation/use-cases/cancelCaptioning/README.md) | [Tests](../../../implementation/use-cases/cancelCaptioning/README.md#tests) |

## Use-case information

| Field | Value |
| --- | --- |
| Actor | Requester, Ordering service, File manager |
| Secondary actors | Transcription service, Translation service (their work is canceled), File manager (its read grants are revoked) |
| Package | Captionings |
| Goal | Stop a captioning and the work it asked of the other services. |
| Type | Primary, essential |
| Level | User goal |
| Trigger | `DELETE /v1/captionings/{uuid}`, the order `cancel_captioning`, or the event `file_deleted`. |
| Requirement | RF-008 |
| Domain entities | Captioning, Track, Remote request, Read grant |

## Context

A requester cancels through the API, an ordering service by `cancel_captioning`, and the file manager by deleting the file (`file_deleted`). Whatever the stage, the transcription or translation the captioning asked for is canceled too, its read grants are revoked, and no job does anything more for it. This includes a captioning that waits for a review.

## Stakeholders and interests

| Stakeholder | Interest |
| --- | --- |
| Requester or ordering service | Stops paying for work it no longer needs, and hears `captioning_canceled`. |
| Transcription and translation services | Are told, so they drop work nobody will read. |
| File manager | Gets the read grants of the captioning revoked, and no caption for a file it deleted. |

## Preconditions

- Over HTTP, the requester holds `captionings:write` and the captioning is its own.
- By the bus, the order carries `uuid`, `fired_at` and the `request.uuid` of the captioning.

## Postconditions

- Success: The captioning is `canceled` with its open and held languages, each with `caption_canceled` and a step in its history; `captioning_canceled` is published, the other services are told and the read grants are revoked.
- Failure: A captioning that has ended stays as it is.
- Minimal guarantee: Nothing is stored for a canceled captioning. A caption that a store already in flight wrote is recorded and said, never hidden.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 | Sends `DELETE /v1/captionings/{uuid}`. | Checks the credential, the scope `captionings:write` and that the captioning is the requester's own. |
| 2 |  | Locks the captioning and, when it has not ended (`waiting` to `publishing`, or `needs_review`), moves it to `canceled` with its open and held languages, each with a step in its history and `caption_canceled`. Languages that had failed before stay failed, and may still be retried ([Retry a language](../retryLanguage/README.md)). |
| 3 |  | By the bus, writes `cancel_transcription` or `cancel_translation` (also for each translation of a retried language still running) and `revoke_read_grant` with `captioning_canceled`, in the same transaction. With the API transport, it queues `REMOTE_CANCELLATION` instead. |
| 4 |  | Records the cancellation in the audit log. |
| 5 | Receives `202` with the captioning. | Jobs still queued find the captioning canceled and are skipped. |
| 6 |  | `REMOTE_CANCELLATION` deletes the requests through the APIs; a `404` from the other service counts as canceled. |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 1 | The ordering service sends `cancel_captioning`. | Takes it once through the inbox, finds the captioning by its `request.uuid` and cancels it as in steps 2 and 3. | Step 6 |
| A2 | 1 | `cancel_captioning` arrives before its `caption_file`. | Stores a canceled placeholder; the order, when it arrives, creates no work, and the placeholder is not listed. | End |
| A3 | 1 | The file manager announces `file_deleted`. | Cancels every captioning in progress of the file, removes the file from its mirror and keeps a mark of the deletion. | Step 6 |
| A4 | 2 | The captioning has ended. | Answers with the captioning as it is; nothing changes. | End |
| A5 | 3 | A job had read the captioning before it was canceled. | Writes no order for it. | Step 5 |
| A6 | 3 | A store of the file manager was already in flight. | Records the caption stored after the cancellation and says so. | Step 5 |

## Exception flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| E1 | 1 | No credential, or one not valid. | Answers `401 unauthorized`. | End |
| E2 | 1 | The credential lacks `captionings:write`. | Answers `403 insufficient_scope`. | End |
| E3 | 1 | The captioning does not exist or is another requester's, whatever the scopes. | Answers `404 not_found`. | End |
| E4 | 6 | The other service cannot be told. | Tries again with growing waits. Once out of attempts it raises `notification_generated` (`remote_cancel_undelivered`) and leaves the captioning as it ended. | End |
| E5 | A1 | The order does not follow its schema, or its signature is wrong. | Acknowledges and logs it; nothing changes. | End |

## Business rules

| ID | Rule |
| --- | --- |
| RN-013 | A requester cancels only its own captionings, whatever its scopes. |
| RN-014 | A captioning in progress, `needs_review` included, is canceled with its open and held tracks and the remote work it asked for. A cancellation that arrives before its order leaves the captioning canceled. A captioning that has ended stays as it is. |
| RN-015 | Every message is applied once through an inbox, in any order. |
| RN-016 | A job that runs out of attempts raises `notification_generated`. |

## Special requirements

| Requirement | How it constrains this use case |
| --- | --- |
| RNF-002 Reliability | The status change, the orders and the event are written in one transaction on a locked row. |
| RNF-003 Restraint | Every read grant of the captioning is revoked. |
| RNF-006 Security | `captionings:write` over HTTP; signature checks on the bus. |

## Extension points

None.

## Scenarios

| ID | Path | Expected outcome | Covered by |
| --- | --- | --- | --- |
| S1 | Main flow | Asked for, listed and canceled through the API. | `tests/integration/captionings.spec.ts:260` |
| S2 | A3 | The captioning of a deleted file is canceled with the work it asked for. | `tests/integration/captionings.spec.ts:207` |
| S3 | A2 | The cancellation that arrives before its order wins. | `tests/integration/captionings.spec.ts:232` |
| S4 | Step 6 by the API | The transcription is told through its API. | `tests/integration/api-transport.spec.ts:80`, `tests/integration/api-transport-requests.spec.ts:76` |
| S5 | E4 | Growing waits, then `remote_cancel_undelivered`. | `tests/integration/api-transport-requests.spec.ts:136`, `:153` |
| S6 | A5 | No order for a captioning canceled after its job read it. | `tests/integration/file-manager-bus-stores.spec.ts:165` |
| S7 | A6 | A caption stored after the cancellation is recorded and said. | `tests/integration/file-manager-bus-stores.spec.ts:147` |
| S8 | E3 | `captionings:read_all` reads but never cancels another's captioning. | `tests/integration/api-hardening.spec.ts:120` |
| S9 | Grants | Grants revoked in the transaction that ends the captioning. | `tests/integration/grant-revocation-bus.spec.ts:62` |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)
