---
id: UC-004
name: captionFile
title: Subtitular un archivo
status: draft
origin: code
sourceOfTruth: code
---

# UC-004 Subtitular un archivo — realización de diseño

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/captionFile/README.md) | [Análisis](../../../analysis/use-cases/captionFile/README.md) | **Diseño** | [Implementación](../../../implementation/use-cases/captionFile/README.md) | [Pruebas](../../../implementation/use-cases/captionFile/README.md#pruebas) |

Análisis: [README](../../../analysis/use-cases/captionFile/README.md)

## Elementos

| Elemento de diseño | Tipo | Destino en el código |
| --- | --- | --- |
| `StartRunner` | ejecutor | `src/modules/work/start.runner.ts` |
| `Dispatcher`, `FileManagerOrders` | servicio | `src/modules/work/` |
| `InboundService` | servicio | `src/modules/captionings/inbound.service.ts` |
| `TranscriptReadyRunner`, `TranslationReadyRunner`, `TrackPublicationRunner` | ejecutor | `src/modules/work/` |
| `CaptioningLedger`, `AdmissionPolicy` | registro | `src/modules/captionings/` |
| `FileManagerClient`, `TranscriptionClient`, `TranslationClient` | cliente | `src/modules/clients/` |

## Secuencia

![Secuencia](./sequence.svg)

## Contratos

| Operación | Entrada | Salida | Errores |
| --- | --- | --- | --- |
| Gestor de archivos | `issue_read_grant`, `store_attachment`; o `POST /v1/files/{uuid}/grants`, `GET`/`PUT /v1/files/{uuid}/attachments/caption/{key}` | `read_grant_issued`, `attachment_stored`; o las respuestas de la API | `read_grant_refused`, `attachment_refused`; `404`, `409`, `412` |
| Servicio de transcripción | `transcribe_media`, `cancel_transcription`; o `POST /v1/transcriptions` | `language_detected`, `transcription_completed`; o `GET /v1/transcriptions/{uuid}/result` | `transcription_failed` |
| Servicio de traducción | `translate_content`, `cancel_translation`; o `POST /v1/translations` | `translation_completed`, `translation_request_completed`; o `GET .../targets/{language}/result` | `translation_failed` |

## Datos que toca

| Tabla o entidad | Operación |
| --- | --- |
| `captioning.captioning` | actualiza estado, historial y peticiones enviadas |
| `captioning.track` | inserta y actualiza |
| `captioning.result_part` | inserta y borra al unirlas |
| `operations.process_queue` | inserta y actualiza trabajos |
| `operations.service_call` | inserta una fila por llamada |
| `resilientmq.outbox_events` | inserta órdenes y eventos |
