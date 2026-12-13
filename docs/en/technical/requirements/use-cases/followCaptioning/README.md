---
id: UC-005
name: followCaptioning
title: Follow captionings
actor: Requester
package: Captionings
status: draft
origin: code
sourceOfTruth: code
requirement: RF-007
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
| Actor | Requester |
| Package | Captionings |
| Goal | Know where a captioning and its tracks are, and what was asked of the other services. |
| Type | Primary, essential |
| Level | User goal |
| Requirement | RF-007 |
| Domain entities | Captioning, Track |

## Context

An integrator reads a captioning with its status, tracks, history and the identifiers of the requests sent to transcription and translation, or lists its captionings by status, reference or file.

## Preconditions

- The requester holds `captionings:read`.

## Postconditions

- Success: The requester sees the captioning or the page asked for.
- Failure: A captioning of another requester answers `404`.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 | Sends `GET /v1/captionings/{uuid}`. | Finds the captioning among those the requester may see. |
| 2 |  | Answers with the status, the history, each track and the requests sent. |
| 3 | Sends `GET /v1/captionings` with `status`, `reference`, `file_uuid` or `cursor`. | Answers the newest first, one page, and the next cursor. |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 1 | The captioning does not exist or belongs to another requester. | Answers `404`. | End |
| A2 | 3 | The cursor was not written by the service. | Answers `400`. | End |

## Business rules

| ID | Rule |
| --- | --- |
| RN-013 | A requester sees only its own captionings unless it holds `captionings:read_all`. |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)
