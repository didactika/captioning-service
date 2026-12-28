---
id: UC-002
name: requestCaptioning
title: Ask for a captioning
actor: Requester
package: Captionings
status: draft
origin: code
sourceOfTruth: code
entryPoints: POST /v1/captionings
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
| Secondary actors | None while asking; the other services during [Caption a file](../captionFile/README.md) |
| Package | Captionings |
| Goal | Have one file captioned when it is needed, in the languages chosen. |
| Type | Primary, essential |
| Level | User goal |
| Trigger | `POST /v1/captionings`. |
| Requirement | RF-002 |
| Domain entities | Captioning, File, Job |

## Context

An integrator needs the captions of one file now, or in other languages than the defaults. It names the file and, optionally, its own request uuid and reference, a priority, the language of the speech, the target languages, and `force` to caption again a file whose automatic captions the service keeps. The answer comes at once; the work goes on in the background.

## Stakeholders and interests

| Stakeholder | Interest |
| --- | --- |
| Requester | Can send the same request again after a timeout without paying twice, and gets a clear refusal it can act on. |
| Other requesters | Their request uuids cannot be taken, and their captionings are not revealed. |
| Operator | A file is never captioned twice at once, and the number of languages is bounded. |

## Preconditions

- The requester holds `captionings:write`.
- The file exists in the file manager.

## Postconditions

- Success: A captioning exists in `waiting`, with its `CAPTIONING_START`, `captioning_started` and the audit entry stored in one transaction. Or the captioning already stored under the same `request.uuid` is returned.
- Failure: Nothing is stored; the problem says why.
- Minimal guarantee: However many identical requests arrive at once, one captioning is created.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 | Sends `POST /v1/captionings` with `file.uuid` and, optionally, `request` (`uuid`, `reference`, `priority`), `source_language`, `target_languages` and `force`. | Checks the credential before reading the body, then the scope `captionings:write`. |
| 2 |  | Checks the body against the contract: no unknown field, no NUL character or broken UTF-16, not the nil uuid. |
| 3 |  | Takes `DEFAULT_TARGET_LANGUAGES` when no languages were given and counts each language once. |
| 4 |  | Checks the limits: at most `MAX_TARGETS` languages, no captioning of the file in progress, and with `EXISTING_AUTO_CAPTIONS=keep` and no `force`, no automatic captions stored by the service. |
| 5 |  | Stores the captioning in `waiting`, its `CAPTIONING_START` with the priority, `captioning_started` and the audit entry, in one transaction. A unique index refuses a second captioning in progress of the file. |
| 6 | Receives `201` with the captioning. | Goes on with [Caption a file](../captionFile/README.md). |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 5 | The same requester already sent this `request.uuid`. | Answers `200` with the stored captioning; nothing new is created. | End |
| A2 | 5 | Several identical requests arrive at once. | One answers `201`; the others answer `200` (same requester) or `409` (another requester). | End |
| A3 | 1 | No `request.uuid` is given. | The service makes one; a repeat of the call creates a new captioning, or is refused while the first is in progress. | Step 2 |

## Exception flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| E1 | 1 | No credential, or one not valid. | Answers `401 unauthorized` before reading the body. | End |
| E2 | 1 | The credential lacks `captionings:write`. | Answers `403 insufficient_scope`. | End |
| E3 | 2 | The body is not JSON, is too large, or does not follow the contract. | Answers `415 unsupported_media_type`, `413 payload_too_large` or `400 invalid_request`. | End |
| E4 | 4 | More than `MAX_TARGETS` languages. | Answers `422 too_many_languages`. | End |
| E5 | 4 | The file has a captioning in progress, `needs_review` included. | Answers `409 captioning_in_progress`. | End |
| E6 | 4 | Automatic captions are kept and `force` was not sent. | Answers `409 auto_captions_exist`. | End |
| E7 | 5 | Another requester used this `request.uuid`. | Answers `409 request_uuid_taken`, also to `captionings:read_all`. | End |
| E8 | 1 | More than `RATE_LIMIT_PER_MINUTE` calls in a minute. | Answers `429 rate_limited`. | End |

## Business rules

| ID | Rule |
| --- | --- |
| RN-002 | A repeated `request.uuid` creates no new work; one used by another requester is refused. |
| RN-003 | A file never has two captionings in progress, `needs_review` included. |
| RN-004 | The target languages are those asked for, or `DEFAULT_TARGET_LANGUAGES`, counted once each and at most `MAX_TARGETS`. |
| RN-005 | With `EXISTING_AUTO_CAPTIONS=keep`, a file with automatic captions of the service is captioned again only with `force`. |
| RN-013 | A requester never takes the `request.uuid` of another, whatever its scopes. |

## Special requirements

| Requirement | How it constrains this use case |
| --- | --- |
| RNF-002 Reliability | The captioning, its job, its event and the audit entry are written together or not at all. |
| RNF-006 Security | Credential before body, scope `captionings:write`, rate limits per identity, body limit `BODY_LIMIT_BYTES`. |
| RNF-009 Interoperability | The body and every answer follow `docs/api/openapi.yaml`, checked by the contract tests. |

## Extension points

| Point | Where | What |
| --- | --- | --- |
| Caption | Step 6 | Includes [Caption a file](../captionFile/README.md). |

## Scenarios

| ID | Path | Expected outcome | Covered by |
| --- | --- | --- | --- |
| S1 | Main flow | `201`, then listed and read. | `tests/integration/captionings.spec.ts:260` |
| S2 | A1, A2, E7 | One `201` for concurrent requests, `200` to the same requester, `409` to another. | `tests/integration/api-hardening.spec.ts:109` |
| S3 | E1 | `401` before the body is read. | `tests/integration/api-hardening.spec.ts:61` |
| S4 | E3 | `415`, `413`, `400` for NUL, broken UTF-16 and the nil uuid. | `tests/integration/api-hardening.spec.ts:72`, `:91`, `:100`, `:130` |
| S5 | E5 | Only one of several requests at once starts; the database refuses a second captioning in progress. | `tests/integration/captioning-lifecycle.spec.ts:268`, `:276` |
| S6 | E6 | Refused without `force`, taken with it. | `tests/integration/existing-captions.spec.ts:47` |
| S7 | E4, E5 | A second captioning in progress and too many languages refused. | `tests/integration/existing-captions.spec.ts:92` |
| S8 | E8 | `429` as the contract lists it. | `tests/integration/rate-limits.spec.ts:51` |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)
