---
id: UC-003
name: orderCaptioning
title: Order a captioning on the bus
actor: Ordering service
package: Messaging
status: draft
origin: code
sourceOfTruth: code
requirement: RF-003, RF-009
includes: captionFile
extends: 
---

# UC-003 Order a captioning on the bus

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | **Requirements** | [Analysis](../../../analysis/use-cases/orderCaptioning/README.md) | [Design](../../../design/use-cases/orderCaptioning/README.md) | [Implementation](../../../implementation/use-cases/orderCaptioning/README.md) | [Tests](../../../implementation/use-cases/orderCaptioning/README.md#tests) |

## Use-case information

| Field | Value |
| --- | --- |
| Actor | Ordering service |
| Package | Messaging |
| Goal | Ask for a captioning with a message and hear what happens as events. |
| Type | Primary, essential |
| Level | User goal |
| Requirement | RF-003, RF-009 |
| Domain entities | Captioning, Message |

## Context

Another service works on the message bus. It sends `caption_file` and listens to `captioning_started`, one `caption_published` per track and `captioning_completed` or `captioning_failed`.

## Preconditions

- The service runs the `subscriber` and the `publisher`, with `EVENTS_ENABLED=true`.
- The order carries `uuid`, `fired_at`, `request.uuid` and `file.uuid`.
- When the service checks signatures, the order is signed by a trusted key.

## Postconditions

- Success: The captioning is stored once and every change is announced by an event saved with it.
- Failure: An unreadable order is acknowledged and logged, never retried; an order the service must refuse stores a failed captioning and publishes `captioning_failed`.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 | Publishes `caption_file`. | Records the order in the inbox, so that a repeated delivery does nothing. |
| 2 |  | Checks the signature, as `EVENT_SIGNATURE_CHECK` says. |
| 3 |  | Stores the captioning as in [Ask for a captioning](../requestCaptioning/README.md) and continues with [Caption a file](../captionFile/README.md). |
| 4 | Receives `captioning_started`, `caption_published` per track, and `captioning_completed` or `captioning_failed`. | The `publisher` sends the saved events with their routing key, signed when a signing key is set. |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 1 | The order does not follow its schema, its signature is missing or wrong, or it was seen before. | Acknowledges it and logs why; nothing changes. | End |
| A2 | 3 | The file has a captioning in progress, the order asks for too many languages, or automatic captions are kept. | Stores the captioning as failed with `request_captioning_in_progress`, `request_too_many_languages` or `request_auto_captions_exist` and publishes `captioning_failed`. | End |

## Business rules

| ID | Rule |
| --- | --- |
| RN-002 | A repeated `request.uuid` creates no new work. |
| RN-015 | Every message taken is applied once through an inbox; every message sent is written to an outbox in the transaction of its change. |
| RN-017 | With signature checks on, an unsigned, altered or foreign message is rejected. |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)
