---
title: Seguir un subtitulado
summary: Cómo leer un subtitulado y cada uno de sus idiomas, seguir su trabajo en los servicios de transcripción y de traducción, listar subtitulados por estado, referencia, campaña, archivo o idioma, recorrerlos por páginas y leer por qué falló uno.
order: 40
---

Cada subtitulado puede leerse en cualquier momento a través de la API, con su estado, sus idiomas, su historial y los identificadores de las solicitudes que envió a los otros servicios. Use esta guía para saber dónde está un subtitulado y cómo terminó. Para seguirlos mediante eventos, véase [Eventos y órdenes](page:guides/events-and-orders); para actuar sobre ellos, véanse [Reintentar un idioma](page:guides/retry-a-language) y [Cancelar un subtitulado](page:guides/cancel-a-captioning).

## Qué necesita

| Qué | Dónde |
|---|---|
| Una clave con `captionings:read`, y con `captionings:read_all` para ver los subtitulados de otros solicitantes | [Autenticación](page:guides/authentication) |
| El `uuid` del subtitulado, o un filtro para encontrarlo | La respuesta a su solicitud, o el listado de más abajo |

```bash
export CP=https://captioning.example.org
export AUTH="authorization: Bearer svk_ingest.…"
```

## Leer un subtitulado

1. Lea el subtitulado por su `uuid`:

   ```bash
   curl -H "$AUTH" $CP/v1/captionings/5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11
   ```

2. Compruebe `status` y después `languages`, con el resultado de cada idioma.

Resultado esperado: `200` con el subtitulado. Un subtitulado de otro solicitante responde `404 not_found`, salvo que la clave tenga `captionings:read_all`.

### Campos de un subtitulado

| Campo | Significado |
|---|---|
| `uuid` | El subtitulado: el `request.uuid` indicado, o uno creado por el servicio |
| `reference`, `priority` | Tal como se pidieron |
| `source` | Cómo empezó: `api`, `order`, o `event` para un archivo nuevo del gestor de archivos |
| `status` | En curso: `waiting`, `transcription_requested`, `transcribing`, `transcribed`, `translation_requested`, `translating`, `publishing`, `needs_review` (esperando una revisión, véase [Revisar un subtitulado](page:guides/review-a-captioning)). Terminado: `completed` (al menos un idioma guardado o conservado), `failed` (ninguno) o `canceled`. Véase [El recorrido de un subtitulado](page:concepts/the-flow-of-a-captioning) |
| `waiting_on` | Qué espera además de su estado: `none`, `file_manager.file`, `file_manager.read_grant`, `file_manager.attachment`, `transcription.queue`, `transcription.media`, `translation.queue`, `file_manager.store`, `captioning.job` o `captioning.review` |
| `deadline_at` | Cuándo se da por perdido si nada lo mueve antes; `null` cuando terminó. Cada señal de avance lo aplaza |
| `last_progress_at` | Cuándo se movió o supo de un avance de otro servicio por última vez |
| `file` | El `uuid` del archivo, y su `library` y su `name` cuando el servicio los conoció por el gestor de archivos |
| `source_language` | El idioma de la voz tal como se pidió |
| `language` | El idioma de la voz tal como lo encontró la transcripción |
| `target_languages` | Los idiomas pedidos |
| `transcription.uuid` | El `request.uuid` enviado al servicio de transcripción; `null` antes de pedirla, y de nuevo mientras se renueva un permiso de lectura |
| `transcription.finished_at` | Cuándo llegó la transcripción completa |
| `transcription.mode`, `transcription.region_max_seconds` | Las opciones que pidió una revisión; `null` cuando el servicio de transcripción usa sus valores predeterminados |
| `translation.uuid` | El `request.uuid` enviado al servicio de traducción; `null` hasta que se pide. Un idioma pedido de nuevo tiene el suyo, en `languages[].translation.uuid` |
| `languages` | Una entrada por idioma, descrita más abajo |
| `review` | Los tramos que la transcripción o una traducción indicaron que hay que comprobar; vacío cuando no hay ninguno ([Revisar un subtitulado](page:guides/review-a-captioning)) |
| `failure` | Por qué falló: `stage`, `reason_code` (`<etapa>_<causa>`), `message` y `retryable`; `null` en otro caso |
| `history` | Cada estado por el que ha pasado, con `at` según el reloj de la base de datos y, cuando lo hay, un `reason` |
| `created_at`, `started_at`, `finished_at` | Cuándo se guardó, cuándo se pidió su transcripción por primera vez y cuándo terminó |

### Campos de un idioma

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

1. Lea un idioma del subtitulado:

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

1. Tome `transcription.uuid` y `translation.uuid` del subtitulado: son las solicitudes que envió este servicio.
2. Léalas en esos servicios, con una clave de ellos:

   ```bash
   curl -H "authorization: Bearer <key of the transcription service>" https://transcription.example.org/v1/transcriptions/7e9da412-2210-4f4f-a9aa-9cb56ba79f0c
   curl -H "authorization: Bearer <key of the translation service>" https://translation.example.org/v1/translations/17938d41-e758-4182-820d-b869657cb73d
   ```

Resultado esperado: cada servicio responde con el estado de su solicitud. Cada una de esas solicitudes lleva el `uuid` del subtitulado como su `reference`.

### Con qué frecuencia preguntar

El subtitulado de una clase tarda lo que tardan la transcripción y la traducción de su audio, más las colas. Preguntar cada pocos segundos es suficiente. En lugar de preguntar, puede escuchar `captioning_completed`, `captioning_failed` y `captioning_canceled` en el bus, y `caption_published`, `caption_failed` y `caption_canceled` para cada idioma.

## Listar subtitulados

1. Pida el listado con los filtros que necesite:

   ```bash
   curl -H "$AUTH" "$CP/v1/captionings?status=failed&limit=20"
   curl -H "$AUTH" "$CP/v1/captionings?reference=course-2026/unit-01"
   curl -H "$AUTH" "$CP/v1/captionings?file_uuid=0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e"
   curl -H "$AUTH" "$CP/v1/captionings?reference_prefix=campaign:2026-spring:&language_status=failed"
   curl -H "$AUTH" "$CP/v1/captionings?language=pt&language_status=failed"
   ```

2. Siga `_links.next`, o pida otra página con `page`, hasta tener lo que necesita.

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

Resultado esperado: `200` con `data`, `pagination` y `_links`:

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
      "transcription": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c", "finished_at": null, "mode": null, "region_max_seconds": null },
      "translation": { "uuid": null },
      "languages": [],
      "review": [],
      "failure": null,
      "waiting_on": "none",
      "deadline_at": "2026-12-11T21:00:00.900Z",
      "last_progress_at": "2026-12-11T09:00:00.900Z",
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

## Cuando falla

Un subtitulado que termina en `failed` tiene `failure.reason_code`; un idioma que falló por sí solo tiene el suyo, y su propio `caption_failed`. Todo código es `<etapa>_<causa>`, con `stage` al lado. Los más habituales:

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

[Errores](page:reference/errors) indica todos los códigos y qué hacer. Para volver a intentar un idioma fallido, véase [Reintentar un idioma](page:guides/retry-a-language); para volver a intentar un subtitulado que falló antes de que existiera su texto, pida un subtitulado nuevo del archivo con un `request.uuid` nuevo.
