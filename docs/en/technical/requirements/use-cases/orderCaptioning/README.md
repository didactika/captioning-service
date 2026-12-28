---
id: UC-003
name: orderCaptioning
title: Order a captioning on the bus
actor: OrderingService
package: Messaging
status: draft
origin: code
sourceOfTruth: code
entryPoints: "{namespace}.caption_file"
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
| Secondary actors | None while taking the order; the other services during [Caption a file](../captionFile/README.md) |
| Package | Messaging |
| Goal | Ask for a captioning with a message and hear what happens as events. |
| Type | Primary, essential |
| Level | User goal |
| Trigger | The order `<namespace>.caption_file` on the topic exchange. |
| Requirement | RF-003, RF-009 |
| Domain entities | Captioning, Message |

## Context

Another service works on the message bus. It sends `caption_file` with the same fields as the HTTP request. It then listens to:

- `captioning_started`;
- one `caption_published` per track;
- `captioning_review_required` when a person must decide;
- the end: `captioning_completed`, `captioning_failed` or `captioning_canceled`.

The subscriber applies each message once and never calls the network. The publisher sends what was saved with each change.

## Stakeholders and interests

| Stakeholder | Interest |
| --- | --- |
| Ordering service | Can deliver an order twice, or out of order with its cancellation, and still get one captioning and one ending. |
| Operator | A message that cannot be applied is set aside, not retried for ever, and can be replayed. |
| Security | An order not signed by a trusted key is refused when checks are on. |

## Preconditions

- The service runs the `subscriber` and the `publisher`, with `EVENTS_ENABLED=true`.
- The order carries `uuid`, `fired_at`, `request.uuid` and `file.uuid`, and optionally `request.reference`, `request.priority`, `source_language`, `target_languages` and `force`.
- When the service checks signatures, the order is signed by a trusted key.

## Postconditions

- Success: The captioning is stored once, and every change is announced by an event saved in the same transaction.
- Failure: An unreadable order is acknowledged and logged, never retried. An order the service must refuse stores a failed captioning and publishes `captioning_failed`.
- Minimal guarantee: A repeated delivery, even after the retention removed the captioning, starts nothing new.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 | Publishes `caption_file`. | The subscriber, bound with one exact routing key, takes it. |
| 2 |  | Checks the signature, as `EVENT_SIGNATURE_CHECK` says, and opens sealed fields. |
| 3 |  | Reads the order tolerantly: a field this version does not know is dropped. Records it in the inbox, so that a repeated delivery does nothing. |
| 4 |  | Applies the same checks as [Ask for a captioning](../requestCaptioning/README.md). Stores the captioning in `waiting` with its `CAPTIONING_START` and `captioning_started`, in one transaction. |
| 5 |  | Goes on with [Caption a file](../captionFile/README.md). |
| 6 | Hears `captioning_started`, `caption_published` per track, and `captioning_completed`. | The publisher sends the saved events in order of creation, with their routing key, signed when a signing key is set. |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 3 | The order was seen before, or its captioning was removed by the retention. | Does nothing: the inbox or the tombstone of the captioning stops it. | End |
| A2 | 3 | Its `cancel_captioning` arrived first. | The order creates no work; the captioning stays canceled. | End |
| A3 | 6 | Some tracks are held for a review. | Hears `captioning_review_required`, and the end once a reviewer decides ([Review a captioning](../reviewCaptioning/README.md)). | End |
| A4 | 6 | Nobody listens to an event. | It counts as published and is not sent again. | End |

## Exception flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| E1 | 2 | The signature is missing, wrong or of an unknown key; or a field expected sealed is in clear. | Acknowledges it and logs why; nothing changes. | End |
| E2 | 3 | The order does not follow its schema. | Acknowledges it and logs why; nothing changes. | End |
| E3 | 3 | The database cannot store the message, such as a NUL character. | Sets it aside without retrying; it can be replayed later. | End |
| E4 | 4 | The file has a captioning in progress, too many languages are asked, or automatic captions are kept and `force` was not sent. | Stores the captioning as `failed` with `request_captioning_in_progress`, `request_too_many_languages` or `request_auto_captions_exist`, and publishes `captioning_failed`. | End |
| E5 | 6 | An order of this service to another one finds no queue. | After `OUTBOX_ORDER_MAX_ATTEMPTS` it is given up and the stage fails with `<stage>_order_undelivered`. | End |

## Business rules

| ID | Rule |
| --- | --- |
| RN-002 | A repeated `request.uuid` creates no new work. |
| RN-003 | A file never has two captionings in progress. |
| RN-004 | At most `MAX_TARGETS` languages. |
| RN-005 | Automatic captions kept unless `force`. |
| RN-015 | Every message taken is applied once through an inbox; every message sent is written to an outbox in the transaction of its change. |
| RN-017 | With signature checks on, an unsigned, altered or foreign message is rejected. |

## Special requirements

| Requirement | How it constrains this use case |
| --- | --- |
| RNF-002 Reliability | Inbox and outbox; any order of arrival reaches the same state. |
| RNF-006 Security | Signatures and sealed fields as `EVENT_SIGNATURE_CHECK` and `EVENT_ENCRYPTION_CHECK` say. |
| RNF-009 Interoperability | Every message follows `docs/api/asyncapi.yaml`, checked by the contract tests. |

## Extension points

| Point | Where | What |
| --- | --- | --- |
| Caption | Step 5 | Includes [Caption a file](../captionFile/README.md). |

## Scenarios

| ID | Path | Expected outcome | Covered by |
| --- | --- | --- | --- |
| S1 | Main flow | Binds its orders and applies each once. | `tests/integration/orders.spec.ts:87` |
| S2 | A2 | The cancellation that arrives first wins. | `tests/integration/captionings.spec.ts:232` |
| S3 | A1 | Nothing starts when an order is delivered again after the retention. | `tests/integration/captioning-lifecycle.spec.ts:330` |
| S4 | E2 | An order off its schema is acknowledged and ignored. | `tests/integration/orders.spec.ts:100` |
| S5 | E3 | Messages the database cannot store are set aside; a failed one can be replayed. | `tests/integration/bus-hardening.spec.ts:42`, `tests/integration/dead-letter-replay.spec.ts:81` |
| S6 | Step 3 | Unknown fields are dropped at any level. | `tests/integration/bus-hardening.spec.ts:149` |
| S7 | E4 | An order without `force` ends in `captioning_failed`; with `force` it starts. | `tests/integration/existing-captions.spec.ts:61` |
| S8 | Step 6, A4, E5 | Sent once, signed; unheard events count as published; undelivered orders are given up. | `tests/integration/publisher.spec.ts:33`, `:73`, `:94` |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)
