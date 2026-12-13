---
title: Trazabilidad
summary: Dónde vive en el código cada caso de uso y cada regla de negocio, y qué pruebas lo cubren.
order: 10
---

# Trazabilidad

Este documento relaciona cada requisito con el código que lo lleva a cabo y las pruebas que lo cubren. Los casos de uso y las reglas son los de [Casos de uso](../requirements/use-cases.md).

Las rutas se indican desde `src/modules/` para los módulos, desde `src/` para el resto del código (`config/`, `shared/`, `main.keys.ts`) y desde `tests/` para las pruebas. Las pruebas de integración se ejecutan contra PostgreSQL, un RabbitMQ real y sustitutos de los servicios gestor de archivos, de transcripción y de traducción con las mismas rutas (`support/fake-services.ts`).

## Casos de uso

| Requisito | Código | Pruebas |
|---|---|---|
| UC-1 Subtitular un medio nuevo por sí solo | `captionings/captionings.service.ts` (`fromFileAvailable`), `orders/order-subscriber.service.ts` | `integration/captionings.spec.ts`, `integration/existing-captions.spec.ts` |
| UC-2 Pedir un subtitulado | `captionings/captionings.controller.ts`, `captionings/captionings.service.ts`, `captionings/captioning.schemas.ts` | `integration/captionings.spec.ts`, `contract/openapi.spec.ts` |
| UC-3 Subtitular | `work/start.runner.ts`, `work/transcript-ready.runner.ts`, `work/translation-ready.runner.ts`, `work/track-publication.runner.ts`, `work/dispatcher.ts`, `work/file-manager-orders.ts`, `captionings/inbound.service.ts`, `clients/*` | `integration/captionings.spec.ts`, `integration/api-transport.spec.ts`, `integration/file-manager-bus.spec.ts` |
| UC-4 Seguir | `captionings/captionings.service.ts`, `captionings/captioning.views.ts` | `integration/captionings.spec.ts`, `contract/openapi.spec.ts` |
| UC-5 Cancelar | `captionings/captioning-ledger.ts`, `captionings/captionings.service.ts`, `work/remote-cancellation.runner.ts` | `integration/captionings.spec.ts`, `integration/api-transport.spec.ts` |
| UC-6 Integrarse a través del bus | `orders/order-subscriber.service.ts`, `events/*`, `work/dispatcher.ts`, `work/transcription-poll.runner.ts`, `work/translation-poll.runner.ts` | `integration/orders.spec.ts`, `integration/publisher.spec.ts`, `integration/api-transport.spec.ts`, `contract/asyncapi.spec.ts`, `unit/message-security.spec.ts` |
| UC-7 Operar | `operations/*`, `worker/service.worker.ts`, `worker/runners/retention.runner.ts` | `integration/worker.spec.ts` |

## Reglas de negocio

| Regla | Código | Pruebas |
|---|---|---|
| BR-1 Un medio nuevo solo se subtitula cuando cumple las condiciones | `captionings/captionings.service.ts` (`fromFileAvailable`) | `integration/captionings.spec.ts` («ignores files it should not caption») |
| BR-2 Un `request.uuid` repetido no crea trabajo nuevo; un solo subtitulado en curso por archivo | `captionings/captionings.service.ts` (`create`, `repeated`, `inProgress`, `refusalOf`) | `integration/captionings.spec.ts`, `integration/existing-captions.spec.ts` («refuses a second captioning of a file in progress…») |
| BR-3 Idiomas de destino y `MAX_TARGETS` | `captionings/captionings.service.ts` (`submit`, `submitOrder`, `refusalOf`, `fromFileAvailable`), `captionings/captioning.schemas.ts` | `contract/openapi.spec.ts`, `integration/existing-captions.spec.ts` («…and an order with too many languages») |
| BR-4 `EXISTING_AUTO_CAPTIONS=keep` y `force` | `captionings/captionings.service.ts` (`keeps`) | `integration/existing-captions.spec.ts` |
| BR-5 Permisos de lectura creados justo antes y renovados | `work/start.runner.ts`, `work/file-manager-orders.ts`, `captionings/inbound.service.ts` (`grantRefused`, `transcriptionFailed`) | `integration/captionings.spec.ts` («asks for a new read grant…»), `integration/file-manager-bus.spec.ts` |
| BR-6 Límites de trabajo en curso | `work/start.runner.ts`, `work/transcript-ready.runner.ts` | `integration/captionings.spec.ts` («waits while TRANSCRIPTION_MAX_IN_FLIGHT…») |
| BR-7 Resultados unidos y comprobados con su huella | `work/transcript-ready.runner.ts` (`join`), `tracks/segment-fingerprint.ts`, `captionings/inbound.service.ts` (`keepPart`) | `integration/captionings.spec.ts` («reaches the same end whatever the order…») |
| BR-8 Pistas original y traducidas; sin voz | `work/transcript-ready.runner.ts`, `captionings/captioning-ledger.ts` (`completeWithoutSpeech`) | `integration/captionings.spec.ts` («completes a medium without speech…») |
| BR-9 Un trabajo por pista; nombres; WebVTT | `work/track-publication.runner.ts`, `tracks/track-naming.ts`, `tracks/subtitle-formats.ts`, `config/schemas/captioning.schema.ts` | `integration/worker.spec.ts`, `unit/shared.spec.ts` («the names of the tracks») |
| BR-10 Un subtítulo de una persona nunca se sustituye | `work/track-publication.runner.ts`, `clients/file-manager.client.ts`, `orders/order-subscriber.service.ts` (`manual_exists`) | `integration/captionings.spec.ts` («never replaces a caption put there by a person…»), `integration/file-manager-bus.spec.ts` |
| BR-11 Cómo termina un subtitulado | `captionings/captioning-ledger.ts` (`closeIfDone`), `captionings/track-ledger.ts` | `integration/captionings.spec.ts`, `integration/worker.spec.ts` |
| BR-12 Quién ve qué | `captionings/captionings.service.ts` (`visible`, `list`), `auth/*` | `integration/captionings.spec.ts`, `unit/auth.spec.ts` |
| BR-13 Cancelación | `captionings/captioning-ledger.ts` (`cancel`, `cancelOrders`, `cancelThroughApi`), `work/remote-cancellation.runner.ts`, `captionings/captionings.service.ts` (`cancelOrder`, `fromFileDeleted`) | `integration/captionings.spec.ts` («cancels the captioning of a deleted file…», «takes the order caption_file and the cancellation that arrives before it»), `integration/api-transport.spec.ts` («tells transcription through its API when a captioning is canceled») |
| BR-14 Mensajes una sola vez, en cualquier orden; bandeja de salida | `orders/order-subscriber.service.ts`, `events/event-outbox.ts`, `events/event-stores.ts` | `integration/orders.spec.ts`, `integration/publisher.spec.ts`, `integration/captionings.spec.ts` |

## Otros comportamientos

| Comportamiento | Código | Pruebas |
|---|---|---|
| Reintentos, esperas y final de un trabajo | `queue/base.worker.ts`, `work/service-outcomes.ts`, `worker/service.worker.ts`, `shared/utils/retry-backoff.utils.ts` | `integration/worker.spec.ts`, `unit/shared.spec.ts` |
| Configuración por entorno de ejecución y comprobaciones de los transportes | `config/schemas/*.ts`, `config/environment.validator.ts` | `unit/shared.spec.ts` («the environment», «refuses at start a transport without what it needs»), `unit/environment-example.spec.ts` |
| Problemas de la API | `shared/http/problem.filter.ts`, `shared/http/problem.error.ts` | `contract/openapi.spec.ts` |
| Firmas y campos sellados | `events/security/*`, `main.keys.ts` | `unit/message-security.spec.ts`, `integration/file-manager-bus.spec.ts` |
| Retención | `worker/runners/retention.runner.ts` | `integration/worker.spec.ts` («removes what passed its retention») |
