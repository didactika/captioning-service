---
id: ANA
status: draft
origin: code
sourceOfTruth: code
---

# Analysis

## Analysis classes

![Analysis classes](./class-diagram.svg)

### Requests

![Analysis classes: requests](./class-diagram-requests.svg)

### Messaging

![Analysis classes: messaging](./class-diagram-messaging.svg)

### Jobs

![Analysis classes: jobs](./class-diagram-work.svg)

### Operations and keys

![Analysis classes: operations and keys](./class-diagram-operations.svg)

Stereotypes: `<<boundary>>` interface, `<<control>>` coordination, `<<entity>>` domain information.

| Class | Stereotype | Responsibility |
| --- | --- | --- |
| Captionings API, Operations API | boundary | The HTTP routes through which requesters, reviewers and operators work. |
| Order consumer, Event relay | boundary | Take the orders and the events of the other services from the bus, and send the events and orders of the service. |
| Worker | boundary | Takes the jobs of the queue and hands each to its runner. |
| File manager, Transcription service, Translation service | boundary | The services that store the files and do each step. |
| CreateKeysCommand | boundary | Creates keys and prints them. |
| CaptioningController | control | Decides whether a file is captioned, applies limits and idempotence, stores the captioning with its start, and shows a captioning or a page of captionings to whoever may see it. |
| Captioning ledger | control | The only place that changes the status of a captioning, holds the tracks a review must check, takes the decisions of a review, closes it, fails it and tells the other services. |
| Inbound | control | Takes what the other services tell, from events or polls, without calling the network. |
| Message guard | control | Checks signatures and opens sealed fields. |
| Dispatcher | control | Sends work to transcription and translation by the bus, the API or both. |
| Start runner, Ready runners, Track publication runner | control | Carry a captioning from its grant to its stored tracks; the ready runners turn what the other services report for review into review entries. |
| Captioning sweeper | control | Moves every captioning past its deadline, except one in `needs_review`. |
| Event outbox | control | Saves each event or order in the transaction of its change. |
| CaptionFileController, Service worker | control | Claim the jobs of the queue and hand each to its runner. |
| CreateKeysController | control | Creates secrets and key pairs. |
| Captioning views | control | Turns what is stored into what the API shows. |
| OperateServiceController, Retention runner | control | Compute the figures of the service and delete what passed its retention. |
| Captioning, Track, ResultPart, ReviewEntry, RemoteRequest, Job, Message, Credential, MessageKeys | entity | The stored information. |

## Use-case realizations

| ID | Use case | Collaboration |
| --- | --- | --- |
| UC-001 | [Caption a new medium on its own](./use-cases/captionNewMedium/README.md) | [collaboration](./use-cases/captionNewMedium/collaboration.svg) |
| UC-002 | [Ask for a captioning](./use-cases/requestCaptioning/README.md) | [collaboration](./use-cases/requestCaptioning/collaboration.svg) |
| UC-003 | [Order a captioning on the bus](./use-cases/orderCaptioning/README.md) | [collaboration](./use-cases/orderCaptioning/collaboration.svg) |
| UC-004 | [Caption a file](./use-cases/captionFile/README.md) | [collaboration](./use-cases/captionFile/collaboration.svg) |
| UC-005 | [Follow captionings](./use-cases/followCaptioning/README.md) | [collaboration](./use-cases/followCaptioning/collaboration.svg) |
| UC-006 | [Cancel a captioning](./use-cases/cancelCaptioning/README.md) | [collaboration](./use-cases/cancelCaptioning/collaboration.svg) |
| UC-007 | [Operate the service](./use-cases/operateService/README.md) | [collaboration](./use-cases/operateService/collaboration.svg) |
| UC-008 | [Create keys](./use-cases/createKeys/README.md) | [collaboration](./use-cases/createKeys/collaboration.svg) |
| UC-009 | [Review a captioning](./use-cases/reviewCaptioning/README.md) | [collaboration](./use-cases/reviewCaptioning/collaboration.svg) |
| UC-010 | [Retry a language](./use-cases/retryLanguage/README.md) | [collaboration](./use-cases/retryLanguage/collaboration.svg) |
