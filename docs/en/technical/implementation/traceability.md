---
title: Traceability
summary: Where each use case and business rule lives in the code, and which tests cover it.
order: 10
---

# Traceability

This document points each requirement to the code that carries it out and the tests that cover it. The use cases and rules are those of [Use cases](../requirements/use-cases.md).

Paths are given from `src/modules/` for the modules, from `src/` for the rest of the code (`config/`, `shared/`, `main.keys.ts`) and from `tests/` for the tests. The integration tests run against PostgreSQL, a real RabbitMQ and stand-ins for the file manager, transcription and translation services with the same routes (`support/fake-services.ts`).

## Use cases

| Requirement | Code | Tests |
|---|---|---|
| UC-1 Caption a new medium on its own | `captionings/captionings.service.ts` (`fromFileAvailable`), `orders/order-subscriber.service.ts` | `integration/captionings.spec.ts`, `integration/existing-captions.spec.ts` |
| UC-2 Ask for a captioning | `captionings/captionings.controller.ts`, `captionings/captionings.service.ts`, `captionings/captioning.schemas.ts` | `integration/captionings.spec.ts`, `contract/openapi.spec.ts` |
| UC-3 Caption | `work/start.runner.ts`, `work/transcript-ready.runner.ts`, `work/translation-ready.runner.ts`, `work/track-publication.runner.ts`, `work/dispatcher.ts`, `work/file-manager-orders.ts`, `captionings/inbound.service.ts`, `clients/*` | `integration/captionings.spec.ts`, `integration/api-transport.spec.ts`, `integration/file-manager-bus.spec.ts` |
| UC-4 Follow | `captionings/captionings.service.ts`, `captionings/captioning.views.ts` | `integration/captionings.spec.ts`, `contract/openapi.spec.ts` |
| UC-5 Cancel | `captionings/captioning-ledger.ts`, `captionings/captionings.service.ts`, `work/remote-cancellation.runner.ts` | `integration/captionings.spec.ts`, `integration/api-transport.spec.ts` |
| UC-6 Integrate through the bus | `orders/order-subscriber.service.ts`, `events/*`, `work/dispatcher.ts`, `work/transcription-poll.runner.ts`, `work/translation-poll.runner.ts` | `integration/orders.spec.ts`, `integration/publisher.spec.ts`, `integration/api-transport.spec.ts`, `contract/asyncapi.spec.ts`, `unit/message-security.spec.ts` |
| UC-7 Operate | `operations/*`, `worker/service.worker.ts`, `worker/runners/retention.runner.ts` | `integration/worker.spec.ts` |

## Business rules

| Rule | Code | Tests |
|---|---|---|
| BR-1 A new medium is captioned only when it qualifies | `captionings/captionings.service.ts` (`fromFileAvailable`) | `integration/captionings.spec.ts` ("ignores files it should not caption") |
| BR-2 A repeated `request.uuid` creates no new work; one captioning in progress per file | `captionings/captionings.service.ts` (`create`, `repeated`, `inProgress`, `refusalOf`) | `integration/captionings.spec.ts`, `integration/existing-captions.spec.ts` ("refuses a second captioning of a file in progress…") |
| BR-3 Target languages and `MAX_TARGETS` | `captionings/captionings.service.ts` (`submit`, `submitOrder`, `refusalOf`, `fromFileAvailable`), `captionings/captioning.schemas.ts` | `contract/openapi.spec.ts`, `integration/existing-captions.spec.ts` ("…and an order with too many languages") |
| BR-4 `EXISTING_AUTO_CAPTIONS=keep` and `force` | `captionings/captionings.service.ts` (`keeps`) | `integration/existing-captions.spec.ts` |
| BR-5 Read grants made just before, renewed | `work/start.runner.ts`, `work/file-manager-orders.ts`, `captionings/inbound.service.ts` (`grantRefused`, `transcriptionFailed`) | `integration/captionings.spec.ts` ("asks for a new read grant…"), `integration/file-manager-bus.spec.ts` |
| BR-6 Limits of work in flight | `work/start.runner.ts`, `work/transcript-ready.runner.ts` | `integration/captionings.spec.ts` ("waits while TRANSCRIPTION_MAX_IN_FLIGHT…") |
| BR-7 Results joined and checked against their fingerprint | `work/transcript-ready.runner.ts` (`join`), `tracks/segment-fingerprint.ts`, `captionings/inbound.service.ts` (`keepPart`) | `integration/captionings.spec.ts` ("reaches the same end whatever the order…") |
| BR-8 Original and translated tracks; no speech | `work/transcript-ready.runner.ts`, `captionings/captioning-ledger.ts` (`completeWithoutSpeech`) | `integration/captionings.spec.ts` ("completes a medium without speech…") |
| BR-9 One job per track; names; WebVTT | `work/track-publication.runner.ts`, `tracks/track-naming.ts`, `tracks/subtitle-formats.ts`, `config/schemas/captioning.schema.ts` | `integration/worker.spec.ts`, `unit/shared.spec.ts` ("the names of the tracks") |
| BR-10 A caption of a person is never replaced | `work/track-publication.runner.ts`, `clients/file-manager.client.ts`, `orders/order-subscriber.service.ts` (`manual_exists`) | `integration/captionings.spec.ts` ("never replaces a caption put there by a person…"), `integration/file-manager-bus.spec.ts` |
| BR-11 How a captioning ends | `captionings/captioning-ledger.ts` (`closeIfDone`), `captionings/track-ledger.ts` | `integration/captionings.spec.ts`, `integration/worker.spec.ts` |
| BR-12 Who sees what | `captionings/captionings.service.ts` (`visible`, `list`), `auth/*` | `integration/captionings.spec.ts`, `unit/auth.spec.ts` |
| BR-13 Cancellation | `captionings/captioning-ledger.ts` (`cancel`, `cancelOrders`, `cancelThroughApi`), `work/remote-cancellation.runner.ts`, `captionings/captionings.service.ts` (`cancelOrder`, `fromFileDeleted`) | `integration/captionings.spec.ts` ("cancels the captioning of a deleted file…", "takes the order caption_file and the cancellation that arrives before it"), `integration/api-transport.spec.ts` ("tells transcription through its API when a captioning is canceled") |
| BR-14 Messages once, in any order; outbox | `orders/order-subscriber.service.ts`, `events/event-outbox.ts`, `events/event-stores.ts` | `integration/orders.spec.ts`, `integration/publisher.spec.ts`, `integration/captionings.spec.ts` |

## Other behaviours

| Behaviour | Code | Tests |
|---|---|---|
| Retries, waits and the end of a job | `queue/base.worker.ts`, `work/service-outcomes.ts`, `worker/service.worker.ts`, `shared/utils/retry-backoff.utils.ts` | `integration/worker.spec.ts`, `unit/shared.spec.ts` |
| Configuration per runtime and checks of the transports | `config/schemas/*.ts`, `config/environment.validator.ts` | `unit/shared.spec.ts` ("the environment", "refuses at start a transport without what it needs"), `unit/environment-example.spec.ts` |
| Problems of the API | `shared/http/problem.filter.ts`, `shared/http/problem.error.ts` | `contract/openapi.spec.ts` |
| Signatures and sealed fields | `events/security/*`, `main.keys.ts` | `unit/message-security.spec.ts`, `integration/file-manager-bus.spec.ts` |
| Retention | `worker/runners/retention.runner.ts` | `integration/worker.spec.ts` ("removes what passed its retention") |
