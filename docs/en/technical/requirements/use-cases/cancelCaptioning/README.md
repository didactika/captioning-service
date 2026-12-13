---
id: UC-006
name: cancelCaptioning
title: Cancel a captioning
actor: Requester, Ordering service, File manager
package: Captionings
status: draft
origin: code
sourceOfTruth: code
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
| Package | Captionings |
| Goal | Stop a captioning and the work it asked of the other services. |
| Type | Primary, essential |
| Level | User goal |
| Requirement | RF-008 |
| Domain entities | Captioning, Track |

## Context

A requester cancels through the API, an ordering service by `cancel_captioning`, and the file manager by deleting the file (`file_deleted`). The transcription or translation in progress is canceled too.

## Preconditions

- Over HTTP, the requester holds `captionings:write` and may see the captioning.

## Postconditions

- Success: The captioning is `canceled` with its open tracks, `captioning_canceled` is published and the other services are told.
- Failure: A captioning that has ended stays as it is.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 | Sends `DELETE /v1/captionings/{uuid}`, the order `cancel_captioning`, or the event `file_deleted`. | Moves the captioning from `waiting`, `transcribing` or `translating` to `canceled`, with its open tracks. |
| 2 |  | By the bus, writes `cancel_transcription` or `cancel_translation`; with the API transport, queues `REMOTE_CANCELLATION`. |
| 3 | Receives `202` with the captioning, or `captioning_canceled`. | Jobs still queued find the captioning canceled and are skipped. |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 1 | The captioning has ended. | Answers with the captioning as it is. | End |
| A2 | 1 | `cancel_captioning` arrives before its `caption_file`. | Stores the captioning as canceled; the order, when it arrives, creates no work. | End |

## Business rules

| ID | Rule |
| --- | --- |
| RN-014 | A captioning in progress is canceled with its open tracks and the remote work it asked for; a cancellation that arrives before its order leaves the captioning canceled; a captioning that has ended stays as it is. |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)
