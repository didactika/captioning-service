---
title: Arquitectura
summary: Los procesos del servicio y cómo se comunican, sus dependencias de los servicios gestor de archivos, de transcripción y de traducción, los módulos del código, la vida de un subtitulado y lo que ocurre cuando falla una parte.
order: 10
---

# Arquitectura

El servicio de subtitulado es un orquestador escrito en TypeScript con NestJS. No tiene motor propio: une un gestor de archivos, un servicio de transcripción y un servicio de traducción, guarda el estado de cada subtitulado en PostgreSQL y se comunica con los demás mediante órdenes y eventos en RabbitMQ, a través de sus API HTTP o de ambas formas.

## Procesos

El servicio es una sola imagen que se ejecuta como cuatro procesos, más una imagen de migración que prepara la base de datos. Cada proceso carga solo los módulos que usa y valida solo las variables que lee.

![Los procesos del servicio, los otros servicios y con qué se comunica cada uno](./architecture-processes.svg)

| Proceso | Punto de entrada | Qué hace | Se comunica con |
|---|---|---|---|
| `api` | `dist/main.api.js` | Atiende la API HTTP: pide, lista, lee y cancela subtitulados; cola, métricas y estado de salud | La base de datos |
| `worker` | `dist/main.worker.js` | Toma trabajos de la cola: inicios, consultas periódicas, resultados, publicaciones de pistas y retención. Es el único proceso que llama a los otros servicios | La base de datos; las API de los otros servicios, cuando las usa un transporte |
| `subscriber` | `dist/main.subscriber.js` | Consume sus órdenes y los eventos de los otros tres servicios; guarda lo que llega y pone trabajos en cola, sin llamar a la red | El bus de mensajes; la base de datos |
| `publisher` | `dist/main.publisher.js` | Envía los eventos del servicio y sus órdenes a los otros servicios, desde la bandeja de salida | La base de datos; el bus de mensajes |

La misma imagen contiene también `keys` (`dist/main.keys.js`), un comando que crea claves de servicio o las claves de los mensajes, las muestra y termina.

Dos términos:

- La *bandeja de salida* es una tabla donde se guarda un evento o una orden en la misma transacción que el cambio del que procede. El `publisher` lo envía después, de modo que un mensaje existe si y solo si se guardó su cambio.
- La *bandeja de entrada* es una tabla donde se registra cada mensaje cuando llega, de modo que un mensaje entregado dos veces se trata una sola vez.

Cada punto de entrada indica su entorno de ejecución en `RUNTIME_NAME` antes de cargar el árbol de módulos: `app.module.ts` lee ese nombre para decidir qué módulos cargar, y el validador del entorno para decidir qué variables exigir.

| Entorno de ejecución | Grupos de variables que se validan |
|---|---|
| `api` | Servicio, base de datos, API, acceso, eventos, seguridad de los mensajes, subtitulado, transportes y espacios de nombres |
| `worker` | Servicio, base de datos, eventos, seguridad de los mensajes, worker, subtitulado, transportes y espacios de nombres, otros servicios (con las comprobaciones de los transportes) |
| `subscriber` | Servicio, base de datos, eventos, seguridad de los mensajes, bus, subscriber, subtitulado, transportes y espacios de nombres |
| `publisher` | Servicio, base de datos, eventos, bus |
| `keys` | Servicio |

## Dependencias

| Servicio | Qué necesita de él el subtitulado | Por el bus | A través de su API |
|---|---|---|---|
| Gestor de archivos | `file_available` y `file_deleted`; un permiso de lectura del audio; el guardado de cada subtítulo | Siempre para sus eventos; con `FILE_MANAGER_TRANSPORT=bus`, las órdenes `issue_read_grant` y `store_attachment` y sus respuestas `read_grant_issued`, `read_grant_refused`, `attachment_stored`, `attachment_refused` | Con `FILE_MANAGER_TRANSPORT=api`: `GET /v1/files/{uuid}`, `POST /v1/files/{uuid}/grants`, `GET` y `PUT /v1/files/{uuid}/attachments/caption/{key}` |
| Transcripción | La transcripción del audio | `transcribe_media`, `cancel_transcription`; `language_detected`, `transcription_completed`, `transcription_failed` | `POST` y `GET /v1/transcriptions`, `GET /v1/transcriptions/{uuid}/result`, `DELETE /v1/transcriptions/{uuid}` |
| Traducción | La traducción de los segmentos | `translate_content`, `cancel_translation`; `translation_completed`, `translation_failed`, `translation_request_completed` | `POST` y `GET /v1/translations`, `GET /v1/translations/{uuid}/targets/{language}/result`, `DELETE /v1/translations/{uuid}` |

`SERVICES_TRANSPORT` (`bus`, `api`, `both`) se aplica a la vez a la transcripción y a la traducción; `FILE_MANAGER_TRANSPORT` (`bus`, `api`), al gestor de archivos.

## Módulos

| Módulo | Responsabilidad |
|---|---|
| `auth`, `audit` | Claves de servicio y JWT con ámbitos; quién hizo qué a través de la API, y cada rechazo |
| `captionings` | `CaptioningsService` inicia, cancela y lee subtitulados, desde la API, las órdenes y `file_available`. `CaptioningLedger` es el único lugar que cambia el estado de un subtitulado, lo cierra, lo hace fallar y avisa a los otros servicios, mediante órdenes de cancelación o poniendo en cola `REMOTE_CANCELLATION`. `CaptioningsService` también rechaza un segundo subtitulado en curso de un archivo y el exceso de idiomas. `InboundService` toma lo que comunican los otros servicios, desde eventos o consultas periódicas, sin llamar a la red. `TrackLedger` termina la publicación de una pista |
| `clients` | `FileManagerClient`, `TranscriptionClient`, `TranslationClient` sobre `HttpJsonClient`: cada llamada se registra en `operations.webservice_log`, y cada respuesta que no es un éxito se convierte en un `ServiceError` con un tipo (ocupado, inexistente, conflicto, rechazado, no disponible) |
| `work` | `Dispatcher` envía el trabajo a transcripción y traducción por el bus, por la API o de ambas formas; `FileManagerOrders` escribe las órdenes al gestor de archivos; los ejecutores de cada trabajo; `ServiceOutcomes` decide esperar, reintentar o fallar a partir de un `ServiceError` |
| `tracks` | `SubtitleFormats` escribe WebVTT; `TrackNaming` rellena las plantillas de clave y etiqueta; `SegmentFingerprint` calcula la huella de una lista de segmentos |
| `orders` | El `subscriber`, vinculado con una clave de enrutamiento exacta por mensaje |
| `events` | La bandeja de salida, el `publisher` y la seguridad de los mensajes: firmar, comprobar, sellar y abrir campos |
| `queue`, `worker` | La cola de trabajos de PostgreSQL, su worker y la retención |
| `operations` | Cola, métricas y estado de salud |
| `extensions` | Módulos de API adicionales indicados en `EXTENSION_MODULES`; el repositorio no incluye ninguno |

| Entorno de ejecución | Módulos |
|---|---|
| `api` | `auth`, `audit`, `captionings`, `operations`, límites de peticiones, más las extensiones |
| `worker` | `work` (con `captionings` y `clients`), `events`, `queue`, retención |
| `subscriber` | `captionings`, `orders`, `events` |
| `publisher` | Solo el reenvío de la bandeja de salida |

## Trabajos

| Trabajo | Ejecutor | Qué hace | A la vez por worker |
|---|---|---|---|
| `CAPTIONING_START` | `work/start.runner.ts` | Espera a que haya hueco bajo `TRANSCRIPTION_MAX_IN_FLIGHT`; obtiene el permiso de lectura (o lo pide mediante una orden y termina); pide la transcripción; pasa a `transcribing` | `WORKER_PLAN_CONCURRENCY` |
| `TRANSCRIPTION_POLL` | `work/transcription-poll.runner.ts` | Lee la transcripción a través de la API y la entrega a `InboundService` | `WORKER_CONCURRENCY` |
| `TRANSCRIPT_READY` | `work/transcript-ready.runner.ts` | Une la transcripción, escribe la pista original, espera a que haya hueco bajo `TRANSLATION_MAX_IN_FLIGHT` y pide la traducción | 2 |
| `TRANSLATION_POLL` | `work/translation-poll.runner.ts` | Lee la traducción a través de la API, idioma por idioma | `WORKER_CONCURRENCY` |
| `TRANSLATION_READY` | `work/translation-ready.runner.ts` | Une un idioma y escribe su pista | 2 |
| `TRACK_PUBLICATION` | `work/track-publication.runner.ts` | Guarda una pista, a través de la API con una condición o mediante la orden `store_attachment` | `WORKER_CONCURRENCY` |
| `REMOTE_CANCELLATION` | `work/remote-cancellation.runner.ts` | Con `SERVICES_TRANSPORT=api`, lo pone en cola una cancelación: llama a `DELETE` sobre la transcripción o la traducción que había pedido el subtitulado; un `404` cuenta como cancelado | `WORKER_CONCURRENCY` |
| `RETENTION_CLEANUP` | `worker/runners/retention.runner.ts` | Borra un tipo de registro que ha superado su retención, en lotes | 1 |

Un trabajo se identifica por su tipo y su subtitulado (y su idioma, en los dos trabajos de una pista; y, en un inicio, si lleva un permiso de lectura, para que el inicio con permiso nunca se descarte por estar detrás del primero); el mismo trabajo nunca se pone en cola dos veces mientras haya uno sin terminar.

## La vida de un subtitulado

![Los estados de un subtitulado](./architecture-captioning-states.svg)

![Los pasos de un subtitulado entre los procesos, la base de datos y los otros servicios](./architecture-captioning-sequence.svg)

1. La `api` o el `subscriber` guarda el subtitulado, en `waiting`, con un trabajo `CAPTIONING_START` y `captioning_started`, en una sola transacción. Un archivo que ya tiene un subtitulado en curso, o más idiomas de destino que `MAX_TARGETS`, se rechaza: con un problema a través de la API, con `captioning_failed` en una orden.
2. El inicio espera a que haya hueco bajo el límite de transcripción, obtiene un permiso de lectura de la variante más ligera con audio y pide la transcripción; el subtitulado pasa a `transcribing`. Con el gestor de archivos en el bus, el inicio envía primero `issue_read_grant` y termina; `read_grant_issued` lo vuelve a poner en cola con el permiso.
3. Las partes de la transcripción se guardan a medida que llegan; la última pone en cola `TRANSCRIPT_READY`, que las une, comprueba su huella, escribe la pista original y su `TRACK_PUBLICATION`, y pide la traducción de los demás idiomas; el subtitulado pasa a `translating` con una pista `pending` por idioma.
4. Las partes de cada idioma se guardan a medida que llegan; la última pone en cola `TRANSLATION_READY`, que escribe la pista y su `TRACK_PUBLICATION`.
5. Cada publicación guarda su pista con una condición; la pista termina en `stored` o `kept`, se escribe `caption_published` y el subtitulado se cierra si era la última pista: su fila se bloquea para que dos pistas que terminan a la vez lo cierren una sola vez.

## Robustez

| Fallo | Qué ocurre |
|---|---|
| Un worker muere | Sus trabajos quedan reservados hasta que caduca su reserva, cinco minutos después de la última renovación, y otro worker los toma |
| Otro servicio ocupado | `429` o `503`: el trabajo espera de 5 a 7.5 segundos sin gastar un intento |
| Otro servicio que falla | Sin respuesta, tiempo de espera agotado, un `5xx`, `409` o `412`: se gasta el intento y el trabajo se vuelve a intentar tras una espera aleatoria de hasta 2, 4, 8 segundos, etc., con un máximo de 15 minutos |
| Otro servicio rechaza | `404` o `410`: el subtitulado falla con `<service>_not_found`; otro `4xx`: con `<service>_rejected` |
| Se agotan los intentos | El intento que alcanza `WORKER_MAX_ATTEMPTS` (10) termina el trabajo en `FAILED`, tras esperas que suman de media unos 8.5 minutos y como máximo unos 17 minutos: un trabajo de una pista hace fallar esa pista, y cualquier otro trabajo hace fallar el subtitulado; se emite `notification_generated` en la misma transacción |
| El permiso de lectura deja de funcionar | El subtitulado vuelve a `waiting` y obtiene un permiso nuevo, hasta `MEDIA_GRANT_RENEWALS` veces |
| Un resultado llega en partes, dos veces o desordenado | Las partes se guardan una sola vez por índice; los mensajes se aplican una sola vez a través de la bandeja de entrada; cada cambio está condicionado al estado, así que se llega al mismo estado en cualquier orden |
| Una respuesta tardía | Se asocia por el `request.uuid` que envió el subtitulado, o por su `request.reference` en el gestor de archivos, y se ignora cuando el subtitulado ya ha avanzado |
| Broker de mensajes caído | Los eventos y las órdenes se quedan en la bandeja de salida; los mensajes para este servicio esperan en el broker de mensajes |
| Cancelación durante el trabajo | Cada ejecutor comprueba el estado en la misma sentencia que lo cambia; los trabajos tardíos se omiten |
| Varios workers | Los trabajos se reclaman con `FOR UPDATE SKIP LOCKED`, de modo que nunca los toman dos |
