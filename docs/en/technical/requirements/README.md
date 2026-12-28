---
id: REQ
status: draft
origin: code
sourceOfTruth: code
---

# Requirements

## Index

- [Actors](./actors.md)
- [Requirements catalogue](./requirements.md)

## Use cases

<!-- use-cases:start -->

10 use cases, 7 actors.

| ID | Use case | Actor | Package | Requirement | Analysis | Design | Implementation | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| UC-001 | [Caption a new medium on its own](./use-cases/captionNewMedium/README.md) | [File manager](./context-file-manager.svg) | Automatic | RF-001, RF-005 | [card](../analysis/use-cases/captionNewMedium/README.md) | [card](../design/use-cases/captionNewMedium/README.md) | [card](../implementation/use-cases/captionNewMedium/README.md) | draft |
| UC-002 | [Ask for a captioning](./use-cases/requestCaptioning/README.md) | [Requester](./context-requester.svg) | Captionings | RF-002 | [card](../analysis/use-cases/requestCaptioning/README.md) | [card](../design/use-cases/requestCaptioning/README.md) | [card](../implementation/use-cases/requestCaptioning/README.md) | draft |
| UC-003 | [Order a captioning on the bus](./use-cases/orderCaptioning/README.md) | [Ordering service](./context-ordering-service.svg) | Messaging | RF-003, RF-009 | [card](../analysis/use-cases/orderCaptioning/README.md) | [card](../design/use-cases/orderCaptioning/README.md) | [card](../implementation/use-cases/orderCaptioning/README.md) | draft |
| UC-004 | [Caption a file](./use-cases/captionFile/README.md) | [File manager](./context-file-manager.svg), [Transcription service](./context-transcription-service.svg), [Translation service](./context-translation-service.svg) | Captioning | RF-004, RF-005, RF-006, RF-010, RF-014 | [card](../analysis/use-cases/captionFile/README.md) | [card](../design/use-cases/captionFile/README.md) | [card](../implementation/use-cases/captionFile/README.md) | draft |
| UC-005 | [Follow captionings](./use-cases/followCaptioning/README.md) | [Requester](./context-requester.svg), [Reviewer](./context-reviewer.svg) | Captionings | RF-007, RF-015, RF-016 | [card](../analysis/use-cases/followCaptioning/README.md) | [card](../design/use-cases/followCaptioning/README.md) | [card](../implementation/use-cases/followCaptioning/README.md) | draft |
| UC-006 | [Cancel a captioning](./use-cases/cancelCaptioning/README.md) | [Requester](./context-requester.svg), [Ordering service](./context-ordering-service.svg), [File manager](./context-file-manager.svg) | Captionings | RF-008 | [card](../analysis/use-cases/cancelCaptioning/README.md) | [card](../design/use-cases/cancelCaptioning/README.md) | [card](../implementation/use-cases/cancelCaptioning/README.md) | draft |
| UC-007 | [Operate the service](./use-cases/operateService/README.md) | [Operator](./context-operator.svg) | Operations | RF-011, RF-012 | [card](../analysis/use-cases/operateService/README.md) | [card](../design/use-cases/operateService/README.md) | [card](../implementation/use-cases/operateService/README.md) | draft |
| UC-008 | [Create keys](./use-cases/createKeys/README.md) | [Operator](./context-operator.svg) | Operations | RF-013 | [card](../analysis/use-cases/createKeys/README.md) | [card](../design/use-cases/createKeys/README.md) | [card](../implementation/use-cases/createKeys/README.md) | draft |
| UC-009 | [Review a captioning](./use-cases/reviewCaptioning/README.md) | [Reviewer](./context-reviewer.svg) | Captionings | RF-014, RF-015, RF-009, RF-016 | [card](../analysis/use-cases/reviewCaptioning/README.md) | [card](../design/use-cases/reviewCaptioning/README.md) | [card](../implementation/use-cases/reviewCaptioning/README.md) | draft |
| UC-010 | [Retry a language](./use-cases/retryLanguage/README.md) | [Requester](./context-requester.svg) | Captionings | RF-017, RF-016, RF-009 | [card](../analysis/use-cases/retryLanguage/README.md) | [card](../design/use-cases/retryLanguage/README.md) | [card](../implementation/use-cases/retryLanguage/README.md) | draft |

### Use-case diagram

![Use cases](./use-case-overview.svg)

### By actor

#### File manager

![File manager](./use-cases-filemanager.svg)

#### Operator

![Operator](./use-cases-operator.svg)

#### Ordering service

![Ordering service](./use-cases-orderingservice.svg)

#### Requester

![Requester](./use-cases-requester.svg)

#### Reviewer

![Reviewer](./use-cases-reviewer.svg)

#### Transcription service

![Transcription service](./use-cases-transcriptionservice.svg)

#### Translation service

![Translation service](./use-cases-translationservice.svg)

<!-- use-cases:end -->

### Context diagrams

The situations each actor passes through, and the use case that leads from one to the next.

#### Requester

![Context - Requester](./context-requester.svg)

#### Ordering service

![Context - Ordering service](./context-ordering-service.svg)

#### File manager

![Context - File manager](./context-file-manager.svg)

#### Transcription service

![Context - Transcription service](./context-transcription-service.svg)

#### Translation service

![Context - Translation service](./context-translation-service.svg)

#### Operator

![Context - Operator](./context-operator.svg)

#### Reviewer

![Context - Reviewer](./context-reviewer.svg)

The index and its diagrams are generated from the use-case cards by the `index` command. Edit the cards (front matter: `actor`, `package`, `includes`, `extends`), not this block.

## Conventions

- `specification.puml` is the behavioural source of truth of a use case: a statechart with the Actor/System conversation.
- The interface of the service is its HTTP API and the message bus, so the use cases have no wireframes.
- Each use-case folder holds `README.md` and `specification.puml`.
