---
id: UC-002
name: requestCaptioning
title: Ask for a captioning
actor: Requester
package: Captionings
status: draft
origin: code
sourceOfTruth: code
requirement: RF-002
includes: captionFile
extends: 
---

# UC-002 Ask for a captioning

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | **Requirements** | [Analysis](../../../analysis/use-cases/requestCaptioning/README.md) | [Design](../../../design/use-cases/requestCaptioning/README.md) | [Implementation](../../../implementation/use-cases/requestCaptioning/README.md) | [Tests](../../../implementation/use-cases/requestCaptioning/README.md#tests) |

## Use-case information

| Field | Value |
| --- | --- |
| Actor | Requester |
| Package | Captionings |
| Goal | Have one file captioned when it is needed, in the languages chosen. |
| Type | Primary, essential |
| Level | User goal |
| Requirement | RF-002 |
| Domain entities | Captioning, Job |

## Context

An integrator needs the captions of one file now, or in other languages than the defaults. It names the file and, optionally, the language of the speech, the target languages and a priority.

## Preconditions

- The requester holds `captionings:write`.
- The file exists in the file manager.

## Postconditions

- Success: A captioning exists in `waiting` with its start queued; or the captioning already stored under the same `request.uuid` is returned.
- Failure: Nothing is stored; the answer says why.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 | Sends `POST /v1/captionings` with `file.uuid` and, optionally, `request` (`uuid`, `reference`, `priority`), `source_language`, `target_languages` and `force`. | Checks the body and counts each target language once; without languages it takes `DEFAULT_TARGET_LANGUAGES`. |
| 2 |  | Refuses more than `MAX_TARGETS` languages, a file with a captioning in progress and, with `EXISTING_AUTO_CAPTIONS=keep` and no `force`, a file with automatic captions. |
| 3 |  | Stores the captioning, its `CAPTIONING_START`, `captioning_started` and the audit entry, in one transaction. |
| 4 | Receives `201` with the captioning. | Continues with [Caption a file](../captionFile/README.md). |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 2 | More than `MAX_TARGETS` languages. | Answers `422 too_many_languages`. | End |
| A2 | 2 | The file has a captioning in progress, or automatic captions the service keeps. | Answers `409 captioning_in_progress` or `409 auto_captions_exist`. | End |
| A3 | 3 | The same requester already sent this `request.uuid`; or another requester used it. | Answers `200` with the stored captioning; or `409 request_uuid_taken`. | End |

## Business rules

| ID | Rule |
| --- | --- |
| RN-002 | A repeated `request.uuid` creates no new work; one used by another requester is refused, unless the caller sees every captioning. |
| RN-003 | A file never has two captionings in progress. |
| RN-004 | The target languages are those asked for, or `DEFAULT_TARGET_LANGUAGES`, counted once each and at most `MAX_TARGETS`. |
| RN-005 | With `EXISTING_AUTO_CAPTIONS=keep`, a file with automatic captions of the service is captioned again only with `force`. |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)
