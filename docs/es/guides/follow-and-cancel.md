---
title: Seguir y cancelar
summary: Cómo seguir un subtitulado y cada uno de sus idiomas, seguir su trabajo en los servicios de transcripción y de traducción, listar subtitulados por estado, referencia, campaña, archivo o idioma, recorrerlos por páginas, reintentar un idioma fallido y cancelar un subtitulado.
order: 40
---

Cada subtitulado puede leerse en cualquier momento a través de la API, con su estado, sus idiomas, su historial y los identificadores de las solicitudes que envió a los otros servicios. Esta guía lee, lista, reintenta y cancela subtitulados. Para seguirlos mediante eventos, véase [Eventos y órdenes](page:guides/events-and-orders).

```bash
export CP=https://captioning.example.org
export AUTH="authorization: Bearer svk_ingest.…"
```

## Leer un subtitulado

```bash
curl -H "$AUTH" $CP/v1/captionings/5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11
```

Necesita `captionings:read`. Un subtitulado de otro solicitante responde `404 not_found`, salvo que la clave tenga `captionings:read_all`.

| Campo | Significado |
|---|---|
| `uuid` | El subtitulado: el `request.uuid` indicado, o uno creado por el servicio |
| `reference`, `priority` | Tal como se pidieron |
| `source` | Cómo empezó: `api`, `order`, o `event` para un archivo nuevo del gestor de archivos |
| `status` | En curso: `waiting`, `transcription_requested`, `transcribing`, `transcribed`, `translation_requested`, `translating`, `publishing`, `needs_review` (esperando una revisión, véase [Revisar un subtitulado](page:guides/review-a-captioning)). Terminado: `completed` (al menos un idioma guardado o conservado), `failed` (ninguno) o `canceled`. Véase [El recorrido de un subtitulado](page:concepts/the-flow-of-a-captioning) |
| `waiting_on` | Qué espera además de su estado: `none`, `file_manager.read_grant`, `file_manager.attachment`, `transcription.queue`, `transcription.media`, `translation.queue`, `file_manager.store` o `captioning.job` |
| `deadline_at` | Cuándo se da por perdido si nada lo mueve antes; `null` cuando terminó. Cada señal de avance lo aplaza |
| `last_progress_at` | Cuándo se movió o supo de un avance de otro servicio por última vez |
| `file` | El `uuid` del archivo, y su `library` y su `name` cuando el servicio los conoció por el gestor de archivos |
| `source_language` | El idioma de la voz tal como se pidió |
| `language` | El idioma de la voz tal como lo encontró la transcripción |
| `target_languages` | Los idiomas pedidos |
| `transcription.uuid` | El `request.uuid` enviado al servicio de transcripción; `null` antes de pedirla, y de nuevo mientras se renueva un permiso de lectura |
| `translation.uuid` | El `request.uuid` enviado al servicio de traducción; `null` hasta que se pide. Un idioma pedido de nuevo tiene el suyo, en `languages[].translation.uuid` |
| `languages` | Una entrada por idioma, descrita más abajo |
| `failure` | Por qué falló: `stage`, `reason_code` (`<etapa>_<causa>`), `message` y `retryable`; `null` en otro caso |
| `history` | Cada estado por el que ha pasado, con `at` según el reloj de la base de datos y, cuando lo hay, un `reason` |
| `created_at`, `started_at`, `finished_at` | Cuándo se guardó, cuándo se pidió su transcripción por primera vez y cuándo terminó |

Cada idioma:

| Campo | Significado |
|---|---|
| `uuid` | Derivado del subtitulado y del idioma: el mismo en cada reintento y en cada evento sobre él |
| `language`, `kind` | Su idioma, y `original` o `translated` |
| `status` | `pending` (su texto no está listo), `ready` (por guardar), `storing` (enviada al gestor de archivos por el bus), `held` (esperando una revisión), `stored`, `kept`, `failed` o `canceled` |
| `key` | Su clave en el gestor de archivos, una vez guardada o conservada |
| `model` | El modelo o la ruta que indicó el servicio de transcripción o de traducción, cuando indicó uno |
| `sha256` | La huella de los segmentos a partir de los que se escribió |
| `failure` | Por qué falló, con `cause`: `track` cuando falló por sí mismo, `captioning` cuando su subtitulado falló o se canceló con él abierto |
| `attempts` | 1, y uno más por cada reintento |
| `translation.uuid` | La solicitud de la traducción que lo produjo; `null` para el original |
| `content_kept` | Si su texto todavía se puede leer en `.../content` |
| `history` | Cada cambio del idioma, con `at` y, cuando lo hay, un `reason` |
| `stored_at` | Cuándo se guardó o se conservó |

### Leer un idioma

```bash
curl -H "$AUTH" $CP/v1/captionings/5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11/languages/pt
```

```json
{
  "uuid": "49d81100-f337-513f-9392-fa3e11151fb1",
  "language": "pt",
  "kind": "translated",
  "status": "failed",
  "key": null,
  "model": null,
  "sha256": null,
  "failure": { "stage": "translation", "reason_code": "translation_engine_unavailable", "message": "The translation into this language failed.", "retryable": false, "cause": "track" },
  "attempts": 1,
  "translation": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" },
  "content_kept": false,
  "history": [
    { "status": "pending", "at": "2026-12-11T09:02:17.500Z" },
    { "status": "failed", "at": "2026-12-11T09:02:29.000Z", "reason": "translation_engine_unavailable" }
  ],
  "stored_at": null
}
```

La misma visibilidad que el subtitulado: `404 not_found` para un subtitulado de otro solicitante (sin `captionings:read_all`), o para un idioma que el subtitulado no tiene. Su texto, mientras se conserva, está en `GET .../languages/{language}/content` como WebVTT; cuando ya no, `404 content_not_kept`.

### Seguir el trabajo en los otros servicios

`transcription.uuid` y `translation.uuid` son las solicitudes que envió este servicio. Léalas en esos servicios, con una clave de ellos, para ver cuánto ha avanzado el trabajo:

```bash
curl -H "authorization: Bearer <key of the transcription service>" https://transcription.example.org/v1/transcriptions/7e9da412-2210-4f4f-a9aa-9cb56ba79f0c
curl -H "authorization: Bearer <key of the translation service>" https://translation.example.org/v1/translations/17938d41-e758-4182-820d-b869657cb73d
```

Cada una de esas solicitudes lleva el `uuid` del subtitulado como su `reference`.

### Con qué frecuencia preguntar

El subtitulado de una clase tarda lo que tardan la transcripción y la traducción de su audio, más las colas. Preguntar cada pocos segundos es suficiente. En lugar de preguntar, puede escuchar `captioning_completed`, `captioning_failed` y `captioning_canceled` en el bus, y `caption_published`, `caption_failed` y `caption_canceled` para cada idioma.

## Listar subtitulados

```bash
curl -H "$AUTH" "$CP/v1/captionings?status=failed&limit=20"
curl -H "$AUTH" "$CP/v1/captionings?reference=course-2026/unit-01"
curl -H "$AUTH" "$CP/v1/captionings?file_uuid=0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e"
curl -H "$AUTH" "$CP/v1/captionings?reference_prefix=campaign:2026-spring:&language_status=failed"
curl -H "$AUTH" "$CP/v1/captionings?language=pt&language_status=failed"
```

| Parámetro | Significado |
|---|---|
| `status` | Solo los subtitulados en este estado |
| `reference` | Solo los que tienen exactamente esta referencia |
| `reference_prefix` | Solo aquellos cuya referencia empieza por este texto, como las referencias de una campaña (`campaign:2026-spring:`); `%` y `_` cuentan como ellos mismos |
| `file_uuid` | Solo los de este archivo |
| `language` | Solo los que pidieron este idioma de destino |
| `language_status` | Solo los que tienen al menos un idioma en este estado, como `failed` (para reintentar) o `held` (para revisar); junto con `language`, ese idioma en ese estado |
| `page` | La página, desde 1; 1 por defecto |
| `limit` | Tamaño de la página, de 1 a 200; 50 por defecto |
| `cursor` | El `pagination.nextCursor` de la página anterior, para leer por cursor en lugar de por página |

Cada filtro se combina con los demás, y cada uno lo sirve un índice, así que sigue siendo rápido con decenas de miles de subtitulados. La lista está ordenada del más reciente al más antiguo. Una clave sin `captionings:read_all` solo lista sus propios subtitulados.

```json
{
  "data": [
    {
      "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11",
      "reference": null,
      "priority": "normal",
      "source": "event",
      "status": "transcribing",
      "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e", "library": { "provider": "local", "external_id": "media" }, "name": "Lesson 01" },
      "source_language": null,
      "language": null,
      "target_languages": ["en", "fr"],
      "transcription": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c" },
      "translation": { "uuid": null },
      "languages": [],
      "failure": null,
      "history": [
        { "status": "waiting", "at": "2026-12-11T09:00:00.100Z" },
        { "status": "transcribing", "at": "2026-12-11T09:00:00.900Z" }
      ],
      "created_at": "2026-12-11T09:00:00.100Z",
      "started_at": "2026-12-11T09:00:00.900Z",
      "finished_at": null
    }
  ],
  "pagination": { "page": 1, "limit": 50, "total": 1, "totalPages": 1, "hasNext": false, "hasPrev": false },
  "_links": {
    "self": { "href": "https://captioning.example.org/v1/captionings?status=transcribing&page=1&limit=50" },
    "first": { "href": "https://captioning.example.org/v1/captionings?status=transcribing&page=1&limit=50" },
    "last": { "href": "https://captioning.example.org/v1/captionings?status=transcribing&page=1&limit=50" }
  }
}
```

### Recorrer las páginas

La respuesta es HAL, como la escribe @didactika/prisma-autoread: `data`, `pagination` (`page`, `limit`, `total`, `totalPages`, `hasNext`, `hasPrev`) y `_links`. Siga `_links.next` hasta que desaparezca, o pida cualquier página con `page`; los enlaces conservan los filtros.

Para leer una lista que sigue creciendo sin saltarse ni repetir subtitulados, léala por cursor: envíe `cursor` en lugar de `page`, y la respuesta trae `pagination.nextCursor` y un enlace `next` hasta la última página. Un cursor es una posición, no un número de página: los subtitulados creados mientras se recorren las páginas no las desplazan. Un cursor que no ha escrito el servicio responde `400 invalid_request` con `cursor is not valid.`, y `page` junto con `cursor` también responde `400`.

## Cancelar

```bash
curl -H "$AUTH" -X DELETE $CP/v1/captionings/5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11
```

Necesita `captionings:write`, y el subtitulado debe ser suyo, tenga los ámbitos que tenga: `captionings:read_all` permite leer los subtitulados de otros, no cancelarlos (`404`). Un subtitulado iniciado por una orden o por un archivo nuevo se cancela con la orden `cancel_captioning`. La respuesta es `202 Accepted` con el subtitulado después de la cancelación:

```json
{
  "uuid": "ec786b8e-9100-44af-aea7-63057c93d17b",
  "reference": null,
  "priority": "normal",
  "source": "api",
  "status": "canceled",
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e", "library": { "provider": "local", "external_id": "media" }, "name": "Lesson 02" },
  "source_language": null,
  "language": null,
  "target_languages": ["en"],
  "transcription": { "uuid": "1c6f4776-ed01-478a-a626-1cf7ecc1cb8c" },
  "translation": { "uuid": null },
  "languages": [],
  "failure": null,
  "history": [
    { "status": "waiting", "at": "2026-12-11T09:02:00.000Z" },
    { "status": "transcribing", "at": "2026-12-11T09:02:00.500Z" },
    { "status": "canceled", "at": "2026-12-11T09:03:10.000Z", "reason": "canceled" }
  ],
  "created_at": "2026-12-11T09:02:00.000Z",
  "started_at": "2026-12-11T09:02:00.500Z",
  "finished_at": "2026-12-11T09:03:10.000Z"
}
```

Lo que hace la cancelación, en una sola transacción:

- el subtitulado pasa a `canceled`, con `finished_at`;
- sus idiomas aún `pending`, `ready`, `storing` o `held` pasan a `canceled`, cada uno con `caption_canceled`; los idiomas ya guardados se quedan en el gestor de archivos;
- se borran las partes de resultados que tenía;
- se publica `captioning_canceled`;
- se avisa al servicio que trabaja en él: con `SERVICES_TRANSPORT` `bus` o `both`, se envía `cancel_transcription` si se estaba transcribiendo, o `cancel_translation` si se estaba traduciendo; con `api`, se pone en cola un trabajo `REMOTE_CANCELLATION`, que llama a `DELETE /v1/transcriptions/{uuid}` o a `DELETE /v1/translations/{uuid}` en ese servicio. Un resultado que todavía llegue se descarta.

Un subtitulado que ya ha terminado se queda como está, y la respuesta sigue siendo `202` con el subtitulado sin cambios.

### Otras formas de cancelar

| Forma | Efecto |
|---|---|
| La orden `cancel_captioning` en el bus | Lo mismo que la API. Si llega antes que la orden `caption_file` que cancela, el servicio guarda un subtitulado cancelado con ese `uuid`, sin publicar nada, y la orden posterior no crea trabajo |
| El gestor de archivos borra el archivo (`file_deleted`) | Se cancela cada subtitulado en curso del archivo, con el motivo `file_deleted` |

## Reintentar un idioma fallido

Un idioma que falló (`status: failed`) se vuelve a pedir por separado, sin pedir el subtitulado entero:

```bash
curl -H "$AUTH" -X POST $CP/v1/captionings/5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11/languages/pt/retry
```

Necesita `captionings:write`, y el subtitulado debe ser suyo, como para una cancelación. La respuesta es `202` con el subtitulado:

- una traducción se traduce de nuevo a partir del texto de la voz, con un `translation.uuid` nuevo que cuenta los intentos;
- el original se guarda de nuevo, cuando falló su guardado;
- el idioma vuelve a `pending` (o a `ready`), con `attempts` uno más alto y `retry_requested` en su historial;
- un subtitulado que había terminado vuelve a `translation_requested` o a `publishing`, con `reopened: language pt retried` en su historial, y termina de nuevo cuando terminan sus idiomas, con un `captioning_completed` o un `captioning_failed` nuevo: tome el último como resultado.

| Respuesta | Por qué |
|---|---|
| `409 language_not_failed` | El idioma no está fallido; también el segundo de dos reintentos enviados a la vez, que traducen una sola vez |
| `409 language_not_retryable` | Una revisión lo rechazó, el texto de la voz ya no se conserva, o la transcripción falló y no hay ningún texto: pida de nuevo el subtitulado del archivo |
| `409 captioning_in_progress` | El archivo tiene otro subtitulado en curso; espere a que termine |
| `404 not_found` | El subtitulado no es suyo, o no tiene ese idioma |

Para reintentar todos los idiomas fallidos de una campaña, lístelos y reintente cada uno:

```bash
curl -H "$AUTH" "$CP/v1/captionings?reference_prefix=campaign:2026-spring:&language_status=failed&limit=200"
```

El texto de la voz se conserva mientras haya un idioma fallido, y se olvida con el subtitulado, `RETENTION_REQUEST_DAYS` después de terminar; véase [Pistas e idiomas](page:concepts/tracks-and-languages).

## Cuando falla

Un subtitulado que termina en `failed` tiene `failure.reason_code`; un idioma que falló por sí solo tiene el suyo, y su propio `caption_failed`. Los más habituales:

Todo código es `<etapa>_<causa>`, con `stage` al lado. Los más habituales:

| Código | Qué ocurrió |
|---|---|
| `file_manager_no_audio` | Ninguna variante del archivo tiene audio |
| `file_manager_not_found` | El archivo no existe en el gestor de archivos |
| `transcription_<code>` | La transcripción falló con ese código, como `transcription_media_access_denied` tras todas las renovaciones del permiso de lectura |
| `<etapa>_timeout` | Nada movió el subtitulado antes del plazo de su etapa, ni tras reenviar su orden |
| `translation_<code>` | En una pista: falló la traducción a ese idioma, como `translation_pair_unsupported` o `translation_not_reported` |
| `transcription_result_mismatch` | Las partes de la transcripción no coincidían con su huella |
| `request_auto_captions_exist` | Una orden sin `force` para un archivo cuyos subtítulos automáticos se conservan |
| `request_captioning_in_progress` | Una orden para un archivo que ya tenía un subtitulado en curso |
| `request_too_many_languages` | Una orden con más idiomas de destino que `MAX_TARGETS` |
| `*_retries_exhausted`, `*_unavailable` | Un trabajo u otro servicio no lo consiguió tras `WORKER_MAX_ATTEMPTS` intentos; los operadores reciben `notification_generated` |

Cuando no se pudo guardar ningún idioma, el subtitulado falla con el motivo de su idioma más fuerte; cuando se guardaron algunos y otros fallaron, termina `completed`, y cada idioma fallido mantiene su motivo en `languages[].failure`.

[Errores](page:reference/errors) indica todos los códigos y qué hacer. Para volver a intentar un idioma fallido, reinténtelo como se explica arriba; para volver a intentar un subtitulado que falló antes de que existiera su texto, pida un subtitulado nuevo del archivo con un `request.uuid` nuevo.
