---
title: Eventos
summary: Todos los mensajes que el servicio toma y envía por el bus, sus órdenes, los eventos del gestor de archivos, de transcripción y de traducción que lee, las órdenes que les envía y los eventos que publica, con su clave de enrutamiento, cuándo se envían, sus campos y un ejemplo.
order: 30
---

Esta página enumera todos los mensajes del servicio en el bus RabbitMQ. El [documento AsyncAPI](asset:api/asyncapi.yaml) es el contrato. [Eventos y órdenes](page:guides/events-and-orders) muestra cómo usarlos.

## Convenciones

| Tema | Regla |
|---|---|
| Clave de enrutamiento | `<namespace>.<name>`, que es también la propiedad AMQP `type` y la cabecera `type`. Los espacios de nombres son `EVENT_NAMESPACE` (`captioning`), `FILE_MANAGER_EVENT_NAMESPACE` (`file-manager`), `TRANSCRIPTION_EVENT_NAMESPACE` (`transcription`) y `TRANSLATION_EVENT_NAMESPACE` (`translation`) |
| Exchange | `EVENT_EXCHANGE` (`events`), un exchange de tipo topic |
| Sobre | `uuid`, el identificador del mensaje, y `fired_at`, ISO 8601 UTC con milisegundos, seguidos de los objetos del dominio en snake_case |
| Lo que toma | Se lee de `ORDER_QUEUE` (`captioning.inbox`), vinculada con una clave de enrutamiento exacta por mensaje, y se aplica una sola vez a través de una bandeja de entrada |
| Lo que envía | Se escribe en la bandeja de salida en la misma transacción que el cambio; lo envía el `publisher` como JSON persistente con `message-id` fijado en `uuid` |
| Firma | Con `EVENT_SIGNING_KEY_FILE`, cada mensaje enviado lleva las cabeceras `x-signature-key` y `x-signature`; los mensajes que se toman se comprueban según indica `EVENT_SIGNATURE_CHECK` |
| Tamaño | Ningún mensaje enviado supera `EVENT_MAX_BYTES` (1 MiB) |
| Orden | No hay un orden pactado entre mensajes; se llega al mismo estado en cualquier orden |
| Asociación | El servicio envía a los otros servicios solicitudes con un `request.uuid` propio y el `uuid` del subtitulado como `reference`, y toma sus respuestas por ese `request.uuid`. Las respuestas del gestor de archivos se asocian por `request.reference`. Una respuesta a una solicitud que ya no espera se ignora |

De los mensajes de los otros servicios, aquí solo se describen los campos que lee este servicio; su propia documentación los describe completos.

## Resumen

| Clave de enrutamiento | Tipo | Dirección | Cuándo |
|---|---|---|---|
| `captioning.caption_file` | Orden | Se toma | Un solicitante quiere subtitular un archivo |
| `captioning.cancel_captioning` | Orden | Se toma | Un solicitante cancela un subtitulado |
| `file-manager.file_available` | Evento | Se toma | Un archivo nuevo está listo |
| `file-manager.file_deleted` | Evento | Se toma | Se ha borrado un archivo |
| `file-manager.file_created` | Evento | Se toma | Existe un archivo y su contenido no ha llegado |
| `file-manager.file_imported` | Evento | Se toma | Una sincronización adoptó un archivo, con su estado |
| `file-manager.file_failed` | Evento | Se toma | El proveedor dio el archivo por perdido |
| `file-manager.file_expired` | Evento | Se toma | El contenido del archivo no llegó a tiempo |
| `file-manager.read_grant_issued` | Evento | Se toma, con `FILE_MANAGER_TRANSPORT=bus` | Respuesta a `issue_read_grant` |
| `file-manager.read_grant_refused` | Evento | Se toma, con `bus` | Respuesta a `issue_read_grant` |
| `file-manager.attachment_stored` | Evento | Se toma, con `bus` | Respuesta a `store_attachment` |
| `file-manager.attachment_read` | Evento | Se toma, con `bus` | Respuesta a `read_attachment` |
| `file-manager.attachment_read_refused` | Evento | Se toma, con `bus` | Respuesta a `read_attachment` |
| `file-manager.attachment_refused` | Evento | Se toma, con `bus` | Respuesta a `store_attachment` |
| `transcription.media_requested` | Evento | Se toma | El servicio de transcripción pide el medio |
| `transcription.transcription_started` | Evento | Se toma | El servicio de transcripción ha empezado |
| `transcription.language_detected` | Evento | Se toma | Se ha encontrado el idioma de la voz |
| `transcription.transcription_completed` | Evento | Se toma | La transcripción, completa o en partes |
| `transcription.transcription_failed` | Evento | Se toma | La transcripción ha fallado |
| `transcription.transcription_canceled` | Evento | Se toma | El servicio de transcripción canceló una transcripción |
| `translation.translation_started` | Evento | Se toma | El servicio de traducción ha empezado |
| `translation.translation_completed` | Evento | Se toma | Un idioma de destino, completo o en partes |
| `translation.translation_failed` | Evento | Se toma | Ha fallado un idioma de destino, o toda la traducción |
| `translation.translation_request_completed` | Evento | Se toma | Han terminado todos los idiomas de destino |
| `translation.translation_canceled` | Evento | Se toma | El servicio de traducción canceló una traducción |
| `file-manager.issue_read_grant` | Orden | Se envía, con `FILE_MANAGER_TRANSPORT=bus` | Se necesita un permiso de lectura del audio |
| `file-manager.read_attachment` | Orden | Se envía, con `bus` y `EXISTING_MANUAL_CAPTIONS=use` | Se necesita el subtítulo que una persona escribió en el idioma de la voz |
| `file-manager.store_attachment` | Orden | Se envía, con `bus` | Una pista está lista para guardarse |
| `transcription.transcribe_media` | Orden | Se envía, con `SERVICES_TRANSPORT` `bus` o `both` | Hay que transcribir un medio |
| `transcription.provide_media` | Orden | Se envía, con `bus` o `both` y `TRANSCRIPTION_MEDIA_ON_DEMAND` | El servicio de transcripción pidió el medio |
| `transcription.cancel_transcription` | Orden | Se envía, con `bus` o `both` | Un subtitulado que se estaba transcribiendo terminó o se canceló |
| `translation.translate_content` | Orden | Se envía, con `bus` o `both` | Hay que traducir una transcripción |
| `translation.cancel_translation` | Orden | Se envía, con `bus` o `both` | Un subtitulado que se estaba traduciendo terminó o se canceló |
| `file-manager.revoke_read_grant` | Orden | Se envía, con `FILE_MANAGER_TRANSPORT=bus` y `FILE_MANAGER_REVOKES_BY_BUS=true` | Terminó un subtitulado con permisos de lectura, o llegó un permiso después de terminar |
| `captioning.captioning_started` | Evento | Se publica | Se ha creado un subtitulado |
| `captioning.caption_published` | Evento | Se publica | Se ha guardado o conservado un idioma |
| `captioning.caption_failed` | Evento | Se publica | Ha fallado un idioma |
| `captioning.caption_canceled` | Evento | Se publica | Se ha cancelado un idioma junto con su subtitulado |
| `captioning.captioning_completed` | Evento | Se publica | Han terminado todos los idiomas y al menos uno se guardó o se conservó |
| `captioning.captioning_failed` | Evento | Se publica | El subtitulado no puede completarse |
| `captioning.captioning_review_required` | Evento | Se publica | Todos los textos están listos y se indicó algo que revisar; sus pistas quedan retenidas |
| `captioning.captioning_canceled` | Evento | Se publica | Se ha cancelado |
| `captioning.notification_generated` | Evento | Se publica | Un trabajo agotó sus intentos, no se pudo comunicar un final a los otros servicios, o un servicio rechaza la clave de este |

## Órdenes que se toman

### `captioning.caption_file`

Pide el subtitulado de un archivo. El subtitulado se guarda y su inicio se pone en cola; un `request.uuid` repetido no crea trabajo nuevo. Una orden que no puede empezar se guarda fallida de inmediato, en una sola transacción y sin iniciarse, y `captioning_failed` indica por qué: `request_too_many_languages`, `request_captioning_in_progress` cuando el archivo ya tiene un subtitulado en curso, o `request_auto_captions_exist`.

| Campo | Obligatorio | Significado |
|---|---|---|
| `request.uuid` | Sí | El `uuid` del subtitulado |
| `request.reference` | No | Hasta 200 caracteres, que se devuelven en cada evento |
| `request.priority` | No | `high`, `normal` (valor predeterminado) o `low` |
| `file.uuid` | Sí | El archivo en el gestor de archivos |
| `source_language` | No | El idioma de la voz |
| `target_languages` | No | `DEFAULT_TARGET_LANGUAGES` si se omite. Más de `MAX_TARGETS` termina el subtitulado en `captioning_failed` con `request_too_many_languages` |
| `force` | No | Subtitular de nuevo aunque `EXISTING_AUTO_CAPTIONS=keep` y existan los subtítulos automáticos del archivo; sin él, esa orden termina en `captioning_failed` con `request_auto_captions_exist` |

```json
{ "uuid": "834247f9-d5d8-483b-91c1-190e8b100840", "fired_at": "2026-12-11T09:00:00.000Z", "request": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01", "priority": "high" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "source_language": "es", "target_languages": ["en", "pt"] }
```

### `captioning.cancel_captioning`

Cancela el subtitulado y el trabajo pedido a los otros servicios. Si llega antes que su `caption_file`, deja un subtitulado cancelado y no publica nada.

| Campo | Obligatorio | Significado |
|---|---|---|
| `request.uuid` | Sí | El `uuid` del subtitulado |

```json
{ "uuid": "b56cd760-d3f9-4280-a0d8-e7d1f7f5b4f7", "fired_at": "2026-12-11T09:03:09.500Z", "request": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" } }
```

## Eventos que se toman del gestor de archivos

### `file-manager.file_available`

Con `AUTO_CAPTION=true`, inicia el subtitulado de un medio nuevo con audio y sin subtitulado en curso a los primeros `MAX_TARGETS` idiomas de `DEFAULT_TARGET_LANGUAGES`; véase [Subtitular cada medio nuevo](page:guides/caption-every-new-medium).

| Campo que se lee | Significado |
|---|---|
| `file.uuid`, `file.name` | El archivo |
| `file.library.provider`, `file.library.external_id` | Se guardan como `file.library` del subtitulado |
| `file.media_type` | Se compara con `CAPTION_MEDIA_TYPES` |
| `renditions[].has_audio` | Un subtitulado empieza solo si una variante tiene audio; cuál se lee lo elige el gestor de archivos cuando se pide el permiso |

```json
{ "uuid": "cfd7bea1-3949-4e02-915b-ff5bfaf0a869", "fired_at": "2026-12-11T09:00:00.000Z", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e", "library": { "provider": "local", "external_id": "media" }, "name": "Lesson 01", "media_type": "video/mp4" }, "renditions": [{ "key": "original", "kind": "original", "has_audio": true, "has_video": true, "size_bytes": 734003200 }, { "key": "audio", "kind": "audio", "has_audio": true, "has_video": false, "size_bytes": 43253760 }] }
```

### `file-manager.file_deleted`

Anota el archivo como borrado y cancela cada subtitulado en curso del archivo, con el motivo `file_deleted`. Un subtitulado pedido después falla al empezar con `file_manager_file_deleted`.

```json
{ "uuid": "1b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b", "fired_at": "2026-12-11T10:00:00.000Z", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" } }
```

### La vida de un archivo: `file_created`, `file_imported`, `file_failed`, `file_expired`

El estado de cada archivo se refleja desde estos eventos, y desde `file_available` y `file_deleted`, en `mirror_file_manager.file`, una fila por archivo nombrada por su `file.uuid` (`external_id`), ordenado solo por `fired_at`: un evento más antiguo que el último aplicado al archivo no cambia nada. Solo los eventos alimentan el espejo; una lectura del archivo por la API del gestor de archivos sirve a su subtitulado y nunca se escribe en él. Solo se leen `file.uuid`, `file.status` (de `file_imported`, uno de `pending_upload`, `processing`, `available` y `failed`, los valores que su contrato lista) y `failure.reason_code` (de `file_failed`).

`file_deleted` quita la fila del archivo y deja la marca de su borrado en `operations.deleted_record` durante `DELETED_RECORD_RETENTION_MS` (un día por defecto) desde su `fired_at`: un evento del archivo más antiguo que el borrado que llegue mientras tanto se descarta, un subtitulado del archivo pedido mientras tanto falla al empezar con `file_manager_file_deleted`, y la retención borra la marca cuando caduca. Un evento más reciente que el borrado vuelve a escribir el archivo y olvida la marca.

| Evento | Estado anotado | Qué pasa con los subtitulados del archivo |
|---|---|---|
| `file_created` | `pending_upload` | Un subtitulado suyo espera en su inicio (`waiting`, `waiting_on: file_manager.file`), mirando de nuevo cada treinta segundos, hasta que el archivo esté disponible o pase su plazo |
| `file_imported` | Su `status` | Igual mientras esté en `pending_upload` o `processing`. Un archivo importado nunca se subtitula por sí solo, ni siquiera en `available`: una sincronización puede adoptar una biblioteca entera de una vez |
| `file_available` | `available` | Empiezan los subtitulados que lo esperaban; con `AUTO_CAPTION` puede empezar uno nuevo. Un `file_available` más antiguo no empieza nada |
| `file_failed` | `failed` | Todo subtitulado en curso falla con `file_manager_file_failed`, con el motivo en el mensaje; uno pedido después falla al empezar |
| `file_expired` | `expired` | Lo mismo, con `file_manager_file_expired` |

Fallan en lugar de cancelarse: nadie pidió parar, y `captioning_failed` le dice al solicitante por qué. Un archivo que el espejo no conoce (anterior a esta versión, o cuyos eventos se perdieron) puede empezar como antes; el gestor de archivos responde por él al pedir el permiso.

```json
{ "uuid": "2f4a6c8e-0b1d-4e3f-a5b7-c9d1e3f5a7b9", "fired_at": "2026-12-11T09:20:00.000Z", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e", "library": { "provider": "local", "external_id": "media" }, "name": "Lesson 01", "media_type": "video/mp4", "size_bytes": 734003200, "metadata": {} }, "failure": { "reason_code": "provider_processing_failed", "message": "The provider could not prepare the content." } }
```

### `file-manager.read_grant_issued`

Con `FILE_MANAGER_TRANSPORT=bus`. Cuando `requester` es el `EVENT_NAMESPACE` de este servicio, el subtitulado de `request.reference`, si sigue en `waiting`, se inicia de nuevo con el permiso y se pide su transcripción. Las respuestas a otros solicitantes se ignoran.

| Campo que se lee | Significado |
|---|---|
| `requester` | Debe ser `captioning` |
| `request.reference` | El `uuid` del subtitulado |
| `grant.url` | La dirección del permiso; va sellada para este servicio cuando el gestor de archivos tiene su clave. Con `EVENT_ENCRYPTION_CHECK=require`, debe llegar sellada |
| `grant.rendition` | La variante que lee el permiso |

```json
{ "uuid": "6d7e8f9a-0b1c-4d2e-9f3a-4b5c6d7e8f9a", "fired_at": "2026-12-11T09:00:01.000Z", "request": { "uuid": "3a4b5c6d-7e8f-4a9b-8c0d-1e2f3a4b5c6d", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "requester": "captioning", "grant": { "uuid": "7e8f9a0b-1c2d-4e3f-8a4b-5c6d7e8f9a0b", "rendition": "audio", "url": "https://files.example.org/v1/content/l2ObDTyviJdVwMfE7qxNF0KI1PiZWx91X7ZySamEJu8", "expires_at": "2026-12-11T15:00:01.000Z" } }
```

### `file-manager.read_grant_refused`
{ "uuid": "6d7e8f9a-0b1c-4d2e-9f3a-4b5c6d7e8f9a", "fired_at": "2026-12-11T09:00:01.000Z", "request": { "uuid": "3a4b5c6d-7e8f-4a9b-8c0d-1e2f3a4b5c6d", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "requester": "captioning", "grant": { "uuid": "7e8f9a0b-1c2d-4e3f-8a4b-5c6d7e8f9a0b", "rendition": "audio", "url": "https://files.example.org/v1/content/l2ObDTyviJdVwMfE7qxNF0KI1PiZWx91X7ZySamEJu8", "expires_at": "2026-12-11T10:00:01.000Z" } }
Con `bus`, y solo cuando `requester` es el `EVENT_NAMESPACE` de este servicio. Un rechazo con `retryable: true` vuelve a pedir el permiso un minuto después, hasta `MEDIA_GRANT_RENEWALS` veces; cualquier otra cosa hace fallar el subtitulado con `file_manager_<reason_code>` (`file_manager_no_audio` para `no_audio`). El `grant.uuid` de `read_grant_issued` se guarda para revocar el permiso cuando el subtitulado termine; su dirección solo se guarda mientras el trabajo que la usa puede ejecutarse, sellada para este servicio cuando tiene un `EVENT_ENCRYPTION_KEY_FILE`.

| Campo que se lee | Significado |
|---|---|
| `request.reference` | El `uuid` del subtitulado |
| `failure.reason_code`, `message`, `retryable` | El motivo |

```json
{ "uuid": "8f9a0b1c-2d3e-4f4a-9b5c-6d7e8f9a0b1c", "fired_at": "2026-12-11T09:00:01.000Z", "request": { "uuid": "3a4b5c6d-7e8f-4a9b-8c0d-1e2f3a4b5c6d", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "failure": { "reason_code": "no_audio", "message": "No rendition of the file has audio.", "retryable": false } }
```

### `file-manager.attachment_read`

Con `bus`, y solo cuando `requester` es el `EVENT_NAMESPACE` de este servicio. El subtitulado de `request.reference`, si sigue esperando la respuesta, traduce desde `content` en lugar de desde la transcripción. Vale la primera respuesta; una tardía se ignora.

| Campo leído | Significado |
|---|---|
| `request.reference` | El `uuid` del subtitulado |
| `attachment.key`, `language` | El subtítulo leído; su clave nombra la pista original |
| `content` | El subtítulo en WebVTT o SubRip; solo se leen los tiempos y el texto de sus entradas |

```json
{ "uuid": "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", "fired_at": "2026-12-11T09:00:00.900Z", "request": { "uuid": "0b1c2d3e-4f5a-4b6c-9d7e-8f9a0b1c2d3e", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "attachment": { "kind": "caption", "key": "es", "language": "es", "origin": "manual", "media_type": "text/vtt" }, "content": "WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nBienvenidos a la primera sesión del curso.\n" }
```

### `file-manager.attachment_read_refused`

Con `bus`, y solo cuando `requester` es el `EVENT_NAMESPACE` de este servicio. El subtitulado sigue desde la transcripción, sea cual sea el motivo.

```json
{ "uuid": "2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a", "fired_at": "2026-12-11T09:00:00.900Z", "request": { "uuid": "0b1c2d3e-4f5a-4b6c-9d7e-8f9a0b1c2d3e", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "attachment": { "kind": "caption", "language": "es", "origin": "manual" }, "failure": { "reason_code": "attachment_not_found", "message": "The file has no such attachment.", "retryable": false } }
```

### `file-manager.attachment_stored`

Con `bus`. Termina en `stored` la pista que indica `request.reference` (`<captioning uuid>:<language>`), cuando `requester` es el `EVENT_NAMESPACE` de este servicio; los demás eventos `attachment_stored` se ignoran.

| Campo que se lee | Significado |
|---|---|
| `requester` | Debe ser `captioning` |
| `request.reference` | `<captioning uuid>:<language>` |
| `attachment.key` | La clave del subtítulo |

```json
{ "uuid": "9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d", "fired_at": "2026-12-11T09:06:01.000Z", "request": { "uuid": "5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11:es" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "attachment": { "kind": "caption", "key": "es-auto" } }
```

### `file-manager.attachment_refused`

Con `bus`. `manual_exists` termina la pista en `kept`, porque un subtítulo de una persona ocupa la clave; `file_not_found` hace fallar todo el subtitulado con `publication_file_not_found`; un rechazo que el gestor de archivos marca como no reintentable (`invalid_attachment`, `superseded`, `exists`, `invalid_order`) hace fallar la pista con `publication_<reason_code>`; uno reintentable (`retries_exhausted`) vuelve a enviar la orden tras una espera creciente, y tras cinco rechazos hace fallar la pista con `publication_retries_exhausted`. Solo decide `failure.retryable`, como lo define el contrato del gestor de archivos.

```json
{ "uuid": "0b1c2d3e-4f5a-4b6c-9d7e-8f9a0b1c2d3e", "fired_at": "2026-12-11T09:06:01.000Z", "request": { "uuid": "5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11:es" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "attachment": { "kind": "caption", "key": "es-auto" }, "failure": { "reason_code": "manual_exists", "message": "A caption put there by a person is kept.", "retryable": false } }
```

## Eventos que se toman del servicio de transcripción

Se asocian por `request.uuid`, el `transcription.uuid` de un subtitulado que está en `transcription_requested` o en `transcribing`. Cada uno de ellos es un avance: vuelve a empezar el plazo de la etapa.

### `transcription.media_requested`

Ha llegado el turno de la transcripción y el servicio pide el medio. Un trabajo `MEDIA_PROVISION` obtiene un permiso de lectura y responde con `provide_media`. `attempt` es el número de intento del servicio de transcripción.

```json
{ "uuid": "4a1b2c3d-5e6f-4a7b-9c8d-9e0f1a2b3c4d", "fired_at": "2026-12-11T12:00:00.000Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "attempt": 1 }
```

### `transcription.transcription_started`

El subtitulado pasa a `transcribing`.

```json
{ "uuid": "5b2c3d4e-6f7a-4b8c-8d9e-0f1a2b3c4d5e", "fired_at": "2026-12-11T12:01:00.000Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" } }
```

### `transcription.language_detected`

Anota el idioma de la voz en `language`. De varios eventos de una misma transcripción, cuenta el más reciente según `fired_at`.

```json
{ "uuid": "e2e7c064-c934-4ee5-b6b1-ab8a54eb4d5b", "fired_at": "2026-12-11T09:00:39.800Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c" }, "language": "es" }
```

### `transcription.transcription_completed`

La transcripción, o una de sus partes ordenadas. Cada parte se guarda; cuando han llegado `part.count` partes, se unen por orden de `part.index` y se comprueban con `sha256`.

| Campo que se lee | Significado |
|---|---|
| `transcript.language` | El idioma de la voz; `null` cuando se desconoce |
| `transcript.segments[]` | `start_ms`, `end_ms`, `text`, y `language` para un segmento en otro idioma |
| `transcript.sha256` | Huella de toda la lista de segmentos: SHA-256 de su JSON con las claves `start_ms`, `end_ms`, `text`, `language` (solo cuando está presente), en ese orden y sin espacios |
| `transcript.part.index`, `transcript.part.count` | Qué parte, desde 0, de cuántas |
| `metrics.model` | Opcional: el modelo, que se guarda como `model` de la pista original |
| `transcript.review[]` | Opcional, igual en todas las partes: `start_ms`, `end_ms`, `reason` de cada tramo que se dejó fuera de la transcripción para revisarlo. Si falta, está vacío. Si no lo está, todas las pistas del subtitulado quedan retenidas para una revisión |

```json
{ "uuid": "f56d97bc-0591-4537-9900-492e0a90eb85", "fired_at": "2026-12-11T09:02:17.520Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c" }, "transcript": { "language": "es", "segment_count": 2, "sha256": "812a1ae9a82f314f31a0a65ff30d265ae94acc2ba73964b1b976e6d6cd0a4acb", "part": { "index": 0, "count": 1 }, "segments": [{ "start_ms": 1200, "end_ms": 4380, "text": "Bienvenidos a la primera sesión del curso." }, { "start_ms": 4600, "end_ms": 8120, "text": "Hoy veremos cómo se organiza el material." }] } }
```

### `transcription.transcription_failed`

`media_access_denied` renueva el permiso de lectura, hasta `MEDIA_GRANT_RENEWALS` veces; cualquier otro código, o la última renovación, hace fallar el subtitulado con `transcription_<reason_code>`. `failure.side` decide `retryable`: con `requester` (el servicio de transcripción rechazó el medio, su dirección o sus idiomas) vale lo que diga el servicio de transcripción, porque una petición nueva envía el mismo archivo; con `service` (no pudo terminar) una causa pasajera, como `retries_exhausted` o `engine_unavailable`, también es reintentable. Una transcripción que el sondeo encuentra en `rejected` se trata igual.

```json
{ "uuid": "f9ed19a0-bdc1-4eb9-8ce7-6583539182ca", "fired_at": "2026-12-11T09:00:07.300Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c" }, "failure": { "reason_code": "media_access_denied", "message": "The address no longer gives access", "retryable": true } }
```

### `transcription.transcription_canceled`

Una cancelación que pidió este servicio encuentra el subtitulado terminado y no cambia nada; cualquier otra hace fallar el subtitulado con `transcription_canceled`.

```json
{ "uuid": "2f3a4b5c-6d7e-4f8a-9b0c-1d2e3f4a5b6c", "fired_at": "2026-12-11T09:03:10.000Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" } }
```

## Eventos que se toman del servicio de traducción

Se asocian por `request.uuid`, el `translation.uuid` de un subtitulado que está en `translation_requested` o en `translating`. Cada uno de ellos es un avance.

### `translation.translation_started`

El subtitulado pasa a `translating`.

```json
{ "uuid": "6c3d4e5f-7a8b-4c9d-9e0f-1a2b3c4d5e6f", "fired_at": "2026-12-11T12:20:00.000Z", "request": { "uuid": "8f0a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" } }
```

### `translation.translation_completed`

Un idioma de destino, o una de sus partes ordenadas. Cuando han llegado todas las partes, se unen, se comprueban con `sha256` y se escriben como la pista de ese idioma.

| Campo que se lee | Significado |
|---|---|
| `target.language` | El idioma |
| `target.content.items[]` | Los segmentos traducidos |
| `target.sha256`, `target.part` | Como en la transcripción |
| `target.routes[0].model` | Se guarda como `model` de la pista |
| `target.review[]` | Opcional, igual en todas las partes: `index` (del segmento en la transcripción enviada) y `reason` de cada fragmento que quedó sin traducir. Si falta, está vacío. Si no lo está, la pista queda retenida para una revisión, cada fragmento en los tiempos de su segmento |

```json
{ "uuid": "c1e2f6f3-dd7d-4f0f-b0aa-25172d323c81", "fired_at": "2026-12-11T09:02:31.000Z", "request": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" }, "target": { "language": "en", "routes": [{ "source": "es", "model": "from_romance", "score": 0.93 }], "item_count": 2, "sha256": "91aba74923a6ef5c5c6c4d173cf5ea13d4963a26624b8de4bb006a99bf7bb59e", "part": { "index": 0, "count": 1 }, "content": { "type": "segments", "items": [{ "start_ms": 1200, "end_ms": 4380, "text": "Welcome to the first session of the course." }, { "start_ms": 4600, "end_ms": 8120, "text": "Let us start with the reading list." }] } } }
```

### `translation.translation_failed`

Con `target_language`, hace fallar esa pista con `translation_<reason_code>`; sin él, hace fallar todas las pistas traducidas aún pendientes. El subtitulado se cierra si no queda nada más abierto.

```json
{ "uuid": "6264e35b-e764-4dbc-bd1b-386de3e8705a", "fired_at": "2026-12-11T09:02:18.000Z", "request": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" }, "target_language": "it", "failure": { "reason_code": "pair_unsupported", "message": "No route translates es into it.", "retryable": false } }
```

### `translation.translation_request_completed`

Hace fallar las pistas de los idiomas que figuran como `failed`, con `translation_<reason_code>`, y las de los idiomas que no figuran, con `translation_not_reported`, o con el `failure` de toda la petición cuando `status` es `failed`; los idiomas en `done` esperan a sus resultados. Por eso `status: partially_completed` termina el subtitulado en `completed` una vez guardados los idiomas hechos, con cada idioma fallido en `captioning_completed` y su propio `caption_failed`. Los eventos de un idioma pedido de nuevo llevan el `request.uuid` de su propia traducción, y solo cambian ese idioma.

```json
{ "uuid": "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", "fired_at": "2026-12-11T09:02:31.400Z", "request": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" }, "status": "completed", "targets": [{ "language": "en", "status": "done" }, { "language": "it", "status": "failed", "reason_code": "pair_unsupported" }] }
```

### `translation.translation_canceled`

Una cancelación que pidió este servicio encuentra el subtitulado terminado y no cambia nada; cualquier otra hace fallar sus pistas traducidas abiertas con `translation_canceled`, y el subtitulado termina con lo que se guardó.

```json
{ "uuid": "3a4b5c6d-7e8f-4a9b-8c0d-2e3f4a5b6c7d", "fired_at": "2026-12-11T09:05:10.000Z", "request": { "uuid": "17938d41-e758-4182-820d-b869657cb73d", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" } }
```

## Órdenes que se envían

Una orden cuyo plazo de etapa venció se envía una vez más, el mismo cuerpo con un sobre nuevo y por tanto el mismo `request.uuid`; el `request.uuid` de `transcribe_media` y de `translate_content` se deriva del subtitulado y es el mismo cuantas veces se envíe. Una orden que nadie toma tras `OUTBOX_ORDER_MAX_ATTEMPTS` hace fallar su etapa con `<etapa>_order_undelivered`.

### `file-manager.issue_read_grant`

Con `FILE_MANAGER_TRANSPORT=bus`. Pide un permiso de lectura del audio de un archivo cuando hace falta: cuando el servicio de transcripción pide el medio, o justo antes de pedir la transcripción.

| Campo | Significado |
|---|---|
| `request.uuid` | Un uuid nuevo para cada solicitud |
| `request.reference` | El `uuid` del subtitulado, que se devuelve en la respuesta |
| `requester` | `EVENT_NAMESPACE` de este servicio: la respuesta se sella para él |
| `file.uuid` | El archivo |
| `rendition` | Siempre `audio`: la variante más ligera con audio, que elige el gestor de archivos. Nunca se pide la clave que nombró un permiso anterior |
| `expires_in_seconds` | `MEDIA_GRANT_SECONDS` |

```json
{ "uuid": "2f1e0d9c-8b7a-4c6d-9e5f-1a2b3c4d5e6f", "fired_at": "2026-12-11T09:00:00.500Z", "request": { "uuid": "3a4b5c6d-7e8f-4a9b-8c0d-1e2f3a4b5c6d", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "rendition": "audio", "expires_in_seconds": 3600 }
```

### `file-manager.read_attachment`

Con `bus` y `EXISTING_MANUAL_CAPTIONS=use`, una vez por subtitulado: pide el subtítulo con el origen `manual` en el idioma de la voz. `request.reference` es el subtitulado.

```json
{ "uuid": "9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d", "fired_at": "2026-12-11T09:00:00.300Z", "request": { "uuid": "0b1c2d3e-4f5a-4b6c-9d7e-8f9a0b1c2d3e", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "attachment": { "kind": "caption", "language": "es", "origin": "manual" } }
```

### `file-manager.store_attachment`

Con `bus`. Pide al gestor de archivos que guarde una pista como subtítulo automático; uno puesto por una persona nunca se sustituye (`replace: "generated_only"`).

| Campo | Significado |
|---|---|
| `request.reference` | `<captioning uuid>:<language>` |
| `requester` | `EVENT_NAMESPACE` |
| `attachment.kind` | `caption` |
| `attachment.key`, `attachment.label` | A partir de `CAPTION_KEY_TEMPLATE` y `CAPTION_LABEL_TEMPLATE` |
| `attachment.language` | El idioma de la pista |
| `attachment.origin` | `generated` |
| `attachment.media_type` | `text/vtt` |
| `attachment.content` | Todo el WebVTT |
| `replace` | `generated_only` |

```json
{ "uuid": "4b5c6d7e-8f9a-4b0c-9d1e-2f3a4b5c6d7e", "fired_at": "2026-12-11T09:06:00.000Z", "request": { "uuid": "5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11:es" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "attachment": { "kind": "caption", "key": "es-auto", "label": "Español (auto)", "language": "es", "origin": "generated", "media_type": "text/vtt", "content": "WEBVTT\n\n00:00:01.200 --> 00:00:04.380\nBienvenidos a la primera sesión.\n" }, "replace": "generated_only" }
```

### `transcription.transcribe_media`

Con `SERVICES_TRANSPORT` `bus` o `both`. Con `api`, el mismo cuerpo se envía a `POST /v1/transcriptions`.

| Campo | Significado |
|---|---|
| `request.uuid` | Un uuid nuevo; se guarda como `transcription.uuid` del subtitulado |
| `request.reference` | El `uuid` del subtitulado |
| `request.priority` | La prioridad del subtitulado |
| `media.url` | La dirección del permiso, sellada (`sealed:v1:…`) para el servicio de transcripción cuando `EVENT_RECIPIENT_KEYS_FILE` tiene su clave. Con el medio entregado cuando se pide, `media` va vacío y la dirección llega después en `provide_media` |
| `options.languages` | El idioma de la voz cuando se conoce, o una lista vacía para detectarlo |
| `options.transcript_mode`, `options.region_max_seconds` | Solo cuando una revisión los pidió al devolver el subtitulado a la transcripción, y desde entonces en cada transcripción posterior: `verbatim` o `clean`, y la región más larga en segundos. Un modelo que no puede cumplirlos falla con `option_unsupported` |

```json
{ "uuid": "6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f", "fired_at": "2026-12-11T09:00:00.900Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "priority": "high" }, "media": { "url": "https://files.example.org/v1/content/l2ObDTyviJdVwMfE7qxNF0KI1PiZWx91X7ZySamEJu8" }, "options": { "languages": ["es"] } }
```

### `transcription.provide_media`

Envía la dirección del medio tras `media_requested`. `request.uuid` es el de la transcripción; `media.url` se sella como en `transcribe_media`.

```json
{ "uuid": "3f0a1b2c-4d5e-4f6a-8b7c-8d9e0f1a2b3c", "fired_at": "2026-12-11T12:00:02.000Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c" }, "media": { "url": "https://files.example.org/v1/content/l2ObDTyviJdVwMfE7qxNF0KI1PiZWx91X7ZySamEJu8" } }
```

### `transcription.cancel_transcription`

Con `bus` o `both`, cuando un subtitulado que está en `transcribing` falla o se cancela. Con `api`, un subtitulado cancelado llama en su lugar a `DELETE /v1/transcriptions/{uuid}`, mediante el trabajo `REMOTE_CANCELLATION`.

```json
{ "uuid": "0f4e8a7b-1c2d-4e5f-9a8b-7c6d5e4f3a2b", "fired_at": "2026-12-11T09:03:10.000Z", "request": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c" } }
```

### `translation.translate_content`

Con `bus` o `both`. Con `api`, el mismo cuerpo se envía a `POST /v1/translations`. Solo se envía cuando hay un idioma de destino distinto del de la voz.

| Campo | Significado |
|---|---|
| `request.uuid` | Un uuid nuevo; se guarda como `translation.uuid` |
| `request.reference`, `request.priority` | El `uuid` y la prioridad del subtitulado |
| `source_language` | El idioma de la voz |
| `target_languages` | Los idiomas de destino distintos del de la voz |
| `content` | `{"type": "segments", "items": [...]}`: todos los segmentos de la transcripción |

Un idioma fallido que se vuelve a pedir a través de la API envía su propio `translate_content`: un `request.uuid` nuevo, derivado del subtitulado, del idioma y de su intento (para que el mismo reintento enviado dos veces sea una sola traducción), ese único idioma como `target_languages`, y el texto del idioma original como `content`. Se guarda como `translation.uuid` del idioma.

```json
{ "uuid": "29a09220-05f3-44a7-97a3-742f71698fd9", "fired_at": "2026-12-11T09:02:17.800Z", "request": { "uuid": "17938d41-e758-4182-820d-b869657cb73d", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "priority": "high" }, "source_language": "es", "target_languages": ["en", "pt"], "content": { "type": "segments", "items": [{ "start_ms": 1200, "end_ms": 4380, "text": "Bienvenidos a la primera sesión del curso." }] } }
```

### `translation.cancel_translation`

Con `bus` o `both`, cuando un subtitulado que está en `translating` falla o se cancela antes de que termine la traducción; una por su traducción, y una por cada traducción de un idioma pedido de nuevo que siga pendiente. Con `api`, un subtitulado cancelado llama en su lugar a `DELETE /v1/translations/{uuid}`, mediante el trabajo `REMOTE_CANCELLATION`.

```json
{ "uuid": "7638f595-8d85-483f-a109-8b2f33fc3652", "fired_at": "2026-12-11T09:03:10.000Z", "request": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" } }
```

### `file-manager.revoke_read_grant`

Solo con `FILE_MANAGER_TRANSPORT=bus` y `FILE_MANAGER_REVOKES_BY_BUS=true`: una por cada subtitulado que terminó, en la transacción que lo termina, con su permiso en `grant` o sus permisos en `grants` (hasta 100 por orden), y una enseguida por un permiso emitido después de terminar. No se esperan las respuestas `read_grant_revoked` ni `read_grant_revocation_refused`: un permiso que el gestor de archivos no conoce cuenta como revocado, y todo permiso caduca tras `MEDIA_GRANT_SECONDS`. Una orden que ninguna cola toma se abandona tras `OUTBOX_ORDER_MAX_ATTEMPTS` y solo se registra en el log. Desactivada, los permisos se revocan por la API (`DELETE /v1/grants/{uuid}`) con el trabajo `REMOTE_CANCELLATION`, cuando hay `FILE_MANAGER_URL`.

```json
{ "uuid": "6e7f8a9b-0c1d-4e2f-8a3b-4c5d6e7f8a9b", "fired_at": "2026-12-11T09:40:00.000Z", "request": { "uuid": "7f8a9b0c-1d2e-4f3a-9b4c-5d6e7f8a9b0c", "reference": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "requester": "captioning", "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "grant": { "uuid": "16f551b8-fd40-4468-b1b8-5e6febafb31f" } }
```

## Eventos que se publican

Cada evento identifica su subtitulado con `captioning.uuid` y, cuando la tiene, `captioning.reference`, y su archivo con `file.uuid`.

### `captioning.captioning_started`

Se ha creado un subtitulado. `targets` son los idiomas de destino tal como se pidieron.

```json
{ "uuid": "6523de1d-ec46-4049-9547-3da874e4b5b6", "fired_at": "2026-12-11T09:00:00.100Z", "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "targets": ["en", "pt"] }
```

### `captioning.caption_published`

Se ha guardado un idioma en el gestor de archivos (`status: stored`), o se ha conservado un subtítulo puesto por una persona (`status: kept`).

| Campo | Significado |
|---|---|
| `track.uuid` | El uuid del idioma, derivado del subtitulado y del idioma: el mismo en todos los eventos sobre él |
| `track.language` | Su idioma |
| `track.kind` | `original` o `translated` |
| `track.key` | Su clave en el gestor de archivos |
| `track.status` | `stored` o `kept` |
| `after_end` | Presente y `true` cuando el guardado respondió después de que el subtitulado hubiera terminado: el adjunto existe igualmente |

```json
{ "uuid": "4274bb94-f10d-4e8c-92ee-a19237b9f696", "fired_at": "2026-12-11T09:02:18.300Z", "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "track": { "uuid": "ccdbdd72-f0a8-5f11-a318-37b4458403ab", "language": "es", "kind": "original", "key": "es-auto", "status": "stored" } }
```

### `captioning.caption_failed`

Ha fallado un idioma, por sí mismo o junto con su subtitulado. Se puede volver a pedir con `POST /v1/captionings/{uuid}/languages/{language}/retry`; véase [Reintentar un idioma](page:guides/retry-a-language).

| Campo | Significado |
|---|---|
| `track` | `uuid`, `language`, `kind` y `status: failed` |
| `failure` | `stage`, `reason_code` (`<etapa>_<causa>`), `message`, `retryable` (siempre `false` para un idioma) y `cause`: `track` cuando falló por sí mismo, `captioning` cuando su subtitulado falló con él abierto |

```json
{ "uuid": "0e1f2a3b-4c5d-4e6f-8a7b-9c0d1e2f3a4b", "fired_at": "2026-12-11T09:02:29.000Z", "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "campaign:2026-spring:unit-01" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "track": { "uuid": "49d81100-f337-513f-9392-fa3e11151fb1", "language": "pt", "kind": "translated", "status": "failed" }, "failure": { "stage": "translation", "reason_code": "translation_engine_unavailable", "message": "The translation into this language failed.", "retryable": false, "cause": "track" } }
```

### `captioning.caption_canceled`

Se ha cancelado, junto con su subtitulado, un idioma que no había terminado. `track` tiene `uuid`, `language`, `kind` y `status: canceled`.

```json
{ "uuid": "2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d", "fired_at": "2026-12-11T09:02:20.000Z", "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "campaign:2026-spring:unit-01" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "track": { "uuid": "9d9f5ab4-f18f-52f4-a742-78cd51f6261a", "language": "en", "kind": "translated", "status": "canceled" } }
```

### `captioning.captioning_completed`

Han terminado todos los idiomas y al menos uno se guardó o se conservó, o el medio no tenía voz. Un subtitulado que un reintento reabrió lo publica de nuevo cuando vuelve a terminar: el último indica el resultado.

| Campo | Significado |
|---|---|
| `status` | Siempre `completed`. `completed_with_failures` ya no se publica: cada idioma indica su propio resultado |
| `language` | El idioma de la voz; `null` cuando el medio no tiene voz |
| `languages[]` | `uuid`, `language`, `kind`, `status` (`stored`, `kept`, `failed` o `canceled`), `key` cuando se guardó o se conservó, y `reason_code` cuando falló o se canceló. Se llamaba `tracks` antes de esta versión |

```json
{ "uuid": "9cdf740d-cfa6-42d6-a83d-f07e938b60c6", "fired_at": "2026-12-11T09:02:31.400Z", "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "status": "completed", "language": "es", "languages": [{ "uuid": "ccdbdd72-f0a8-5f11-a318-37b4458403ab", "language": "es", "kind": "original", "status": "stored", "key": "es-auto" }, { "uuid": "9d9f5ab4-f18f-52f4-a742-78cd51f6261a", "language": "en", "kind": "translated", "status": "stored", "key": "en-auto" }, { "uuid": "a4a06b82-046f-554e-b22f-1e7ffb7585c9", "language": "it", "kind": "translated", "status": "failed", "reason_code": "translation_pair_unsupported" }] }
```

### `captioning.captioning_failed`

El subtitulado no puede completarse: no se guardó ni se conservó ningún idioma (con el motivo más fuerte de sus idiomas), o no pudo continuar. `failure` tiene `stage`, `reason_code` (`<etapa>_<causa>`), `message` y `retryable`; véase [Errores](page:reference/errors).

```json
{ "uuid": "3e4f5a6b-7c8d-4e9f-8a0b-1c2d3e4f5a6b", "fired_at": "2026-12-11T09:00:01.000Z", "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "failure": { "stage": "file_manager", "reason_code": "file_manager_no_audio", "message": "No rendition of the file has audio.", "retryable": false } }
```

### `captioning.captioning_review_required`

Todos los textos están listos y la transcripción o una traducción indicaron algo que revisar: las pistas afectadas quedan retenidas y no se guarda nada más hasta que una revisión decida a través de la API. `review` lista cada tramo: `stage` (`transcription` o `translation`), `language` (de la voz, o el de destino), `start_ms`, `end_ms` y `reason` (`repetition` para la transcripción, `broken` para una traducción, en los tiempos del segmento que nombró). Si se aprueba, se guardan las pistas retenidas (`caption_published`, `captioning_completed`); si se rechaza, cada idioma retenido falla (`caption_failed` con `review_rejected`) y el subtitulado termina con `captioning_completed` cuando ya se había guardado algún idioma, y con `captioning_failed` con `review_rejected` cuando no se había guardado ninguno; si se devuelve a la transcripción, sigue un `transcribe_media` nuevo.

```json
{ "uuid": "8f0b2d4f-6a8c-4e0b-9d3f-5b7d9f1b3d5f", "fired_at": "2026-12-11T10:33:40.000Z", "captioning": { "uuid": "3a7d9c21-5e4b-4f8a-9b6c-1d2e3f4a5b6c", "reference": "course-2026/unit-03" }, "file": { "uuid": "8e1f2a3b-4c5d-4e6f-9a7b-8c9d0e1f2a3b" }, "language": "es", "review": [{ "stage": "transcription", "language": "es", "start_ms": 1833400, "end_ms": 1845100, "reason": "repetition" }, { "stage": "translation", "language": "en", "start_ms": 1846000, "end_ms": 1849200, "reason": "broken" }] }
```

### `captioning.captioning_canceled`

El subtitulado se ha cancelado, a petición o porque se borró su archivo. Cada uno de sus idiomas que no había terminado tiene antes su propio `caption_canceled`.

```json
{ "uuid": "7a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d", "fired_at": "2026-12-11T09:03:10.000Z", "captioning": { "uuid": "ec786b8e-9100-44af-aea7-63057c93d17b" }, "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" } }
```

### `captioning.notification_generated`

Está pensado para los operadores. Tres tipos: `captioning_job_failed`, un trabajo agotó sus intentos e hizo fallar su pista o su subtitulado; `remote_cancel_undelivered` (`warning`), un `REMOTE_CANCELLATION` no pudo comunicar a los otros servicios, a través de su API, que un subtitulado terminó, tras cerca de un día de rondas, y el subtitulado se queda como terminó; `service_access_denied`, otro servicio responde `401` o `403` a la clave de este, como mucho cada quince minutos por proceso.

| Campo | Significado |
|---|---|
| `notification.kind` | `captioning_job_failed`, `remote_cancel_undelivered` o `service_access_denied` |
| `notification.severity` | `error`, o `warning` para `remote_cancel_undelivered` |
| `notification.details_version` | `1` |
| `notification.details` | `captioning_job_failed`: `job_type`, `captioning_uuid`, `language` en un trabajo de una pista, `reason_code` y `attempts`. `remote_cancel_undelivered`: `captioning_uuid`, `transcription_uuid`, `translation_uuid`, `grants`, `rounds`, `attempts`. `service_access_denied`: `service`, `status`, `code`, `job_type` |

```json
{ "uuid": "9a76b421-bd29-4f66-bc8a-821005a36844", "fired_at": "2026-12-11T09:12:44.010Z", "notification": { "kind": "captioning_job_failed", "severity": "error", "details_version": 1, "details": { "job_type": "TRACK_PUBLICATION", "captioning_uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "language": "en", "reason_code": "publication_unavailable", "attempts": 10 } } }
```
