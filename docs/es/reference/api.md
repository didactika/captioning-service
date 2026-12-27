---
title: API
summary: Todos los endpoints de la API HTTP, con su método, su ruta, su ámbito, lo que hacen, sus parámetros y sus respuestas, agrupados por tema.
order: 20
---

La API HTTP es la versión 1. Todas las rutas empiezan por `/v1`, salvo las rutas de estado de salud. El [documento OpenAPI](asset:api/openapi.yaml) es el contrato, con un ejemplo de cada cuerpo y cada respuesta.

## Convenciones

| Tema | Regla |
|---|---|
| Credencial | `Authorization: Bearer <service key or JWT>` en todas las rutas salvo `/health/live` y `/health/ready`. Una petición con cuerpo tiene su credencial comprobada antes de que se lea el cuerpo, y sin ella recibe `401`. Véase [Autenticación](page:guides/authentication) |
| Cuerpos | JSON, `content-type: application/json`, como máximo `BODY_LIMIT_BYTES` (`413` por encima); cualquier otro tipo recibe `415`. Se rechazan los campos que no figuran en el contrato. Un cuerpo vacío con `content-type: application/json`, como el que envían algunos clientes con `GET` o `DELETE`, cuenta como ausencia de cuerpo |
| Identificadores | Cada identificador es un uuid llamado `uuid`. Nunca se devuelve ningún identificador interno de la base de datos |
| Nombres | Campos en snake_case; estados y enumeraciones en minúsculas |
| Tiempos | ISO 8601 en UTC con milisegundos, como `2026-12-11T09:00:00.100Z`, según el reloj de la base de datos en el historial |
| Listas | Primero los más recientes, paginadas por `page` y `limit` (solo cifras decimales) o con un `cursor` opaco, devuelto tal cual |
| Errores | `application/problem+json` con un `code` estable; véase [Errores](page:reference/errors) |
| Límites | `RATE_LIMIT_PER_MINUTE` peticiones por minuto por identidad; `429 rate_limited` por encima |
| Cabeceras de cada respuesta | `cache-control: no-store`, `x-content-type-options: nosniff`, `referrer-policy: no-referrer`, `content-security-policy: default-src 'none'; frame-ancestors 'none'` |

## Endpoints

| Método | Ruta | Ámbito | Qué hace |
|---|---|---|---|
| `POST` | `/v1/captionings` | `captionings:write` | Pide el subtitulado de un archivo |
| `GET` | `/v1/captionings` | `captionings:read` | Lista los subtitulados, primero los más recientes |
| `GET` | `/v1/captionings/{uuid}` | `captionings:read` | Lee un subtitulado: estado, idiomas, las solicitudes enviadas a los otros servicios y su historial |
| `DELETE` | `/v1/captionings/{uuid}` | `captionings:write` | Cancela un subtitulado en curso |
| `GET` | `/v1/captionings/{uuid}/languages/{language}` | `captionings:read` | Lee un idioma de un subtitulado: su uuid, su estado, su historial, su fallo y sus intentos |
| `GET` | `/v1/captionings/{uuid}/languages/{language}/content` | `captionings:read` o `captionings:review` | Lee el texto de un idioma, en WebVTT, mientras el servicio lo conserva |
| `POST` | `/v1/captionings/{uuid}/languages/{language}/retry` | `captionings:write` | Vuelve a pedir un idioma fallido |
| `POST` | `/v1/captionings/{uuid}/approve` | `captionings:review` | Aprueba un subtitulado en `needs_review`: se guardan sus pistas retenidas |
| `POST` | `/v1/captionings/{uuid}/retranscribe` | `captionings:review` | Devuelve un subtitulado en `needs_review` a la transcripción |
| `POST` | `/v1/captionings/{uuid}/reject` | `captionings:review` | Rechaza un subtitulado en `needs_review`: sus idiomas retenidos fallan y no se guarda nada más |
| `GET` | `/v1/openapi.json`, `/v1/openapi.yaml` | `captionings:read` | El contrato de esta API HTTP (OpenAPI 3.1) |
| `GET` | `/v1/asyncapi.json`, `/v1/asyncapi.yaml` | `captionings:read` | El contrato de los mensajes del servicio (AsyncAPI 3.0) |
| `GET` | `/v1/operations/queue` | `operations:read` | Trabajo en espera y en curso, por tipo de trabajo |
| `GET` | `/v1/operations/metrics` | `operations:read` | Métricas de la última hora, en JSON o en el formato de texto de Prometheus |
| `GET` | `/health/live` | Ninguno | El proceso está activo |
| `GET` | `/health/ready` | Ninguno | El proceso puede atender: la base de datos responde |

Con `captionings:read_all`, las rutas de subtitulados leen los subtitulados de todos los solicitantes, también los iniciados por órdenes o por archivos nuevos; sin él, solo los propios. Nunca permite cancelar el subtitulado de otro (`404`) ni usar su `request.uuid` (`409 request_uuid_taken`).

## Subtitulados

### `POST /v1/captionings`

Pide el subtitulado de un archivo. El cuerpo es el mismo que el de la orden `caption_file`, sin sus campos de sobre. El subtitulado se guarda y su inicio se pone en cola en una sola transacción, y se publica `captioning_started`.

| Campo | Tipo | Obligatorio | Significado |
|---|---|---|---|
| `request.uuid` | uuid | No | El `uuid` del subtitulado; si se omite, el servicio crea uno |
| `request.reference` | texto, hasta 200 | No | Un texto suyo, que se devuelve sin cambios. Sin secretos ni datos personales |
| `request.priority` | `high`, `normal`, `low` | No, `normal` | Qué subtitulados se trabajan primero |
| `file.uuid` | uuid | Sí | El archivo en el gestor de archivos |
| `source_language` | código de idioma | No | El idioma de la voz; si se omite, se detecta |
| `target_languages` | lista de códigos de idioma | No | Los idiomas a los que subtitular el archivo; si se omite, `DEFAULT_TARGET_LANGUAGES`. Los repetidos cuentan una vez |
| `force` | booleano | No, `false` | Subtitular de nuevo aunque `EXISTING_AUTO_CAPTIONS=keep` y existan los subtítulos automáticos del archivo |

Un código de idioma son dos o tres letras, con una región opcional de dos a ocho letras o dígitos tras un guion, como `es` o `pt-br`.

```json
{
  "request": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01", "priority": "high" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "source_language": "es",
  "target_languages": ["en", "pt"]
}
```

| Respuesta | Cuándo |
|---|---|
| `201` con el subtitulado | Creado, en el estado `waiting` |
| `200` con el subtitulado | El `request.uuid` ya existía; no se crea nada nuevo |
| `400 invalid_request` | El cuerpo no se ajusta al contrato |
| `409 request_uuid_taken` | Otro solicitante ya ha usado el `request.uuid` |
| `409 captioning_in_progress` | El archivo ya tiene un subtitulado en curso (de `waiting` a `publishing`, o `needs_review`) |
| `409 auto_captions_exist` | `EXISTING_AUTO_CAPTIONS=keep`, el archivo tiene subtítulos automáticos guardados por este servicio y `force` no es `true` |
| `422 too_many_languages` | Más idiomas de destino que `MAX_TARGETS` |

### `GET /v1/captionings`

Lista los subtitulados, primero los más recientes.

| Parámetro de consulta | Significado |
|---|---|
| `page` | La página, desde 1, 1 por defecto; no junto con `cursor` |
| `limit` | Tamaño de la página, de 1 a 200, 50 por defecto |
| `cursor` | El `pagination.nextCursor` de la página anterior; no junto con `page` |
| `status` | `waiting`, `transcription_requested`, `transcribing`, `transcribed`, `translation_requested`, `translating`, `publishing`, `needs_review`, `completed`, `failed` o `canceled`. Una cancelación que llegó antes que su subtitulado no se lista |
| `reference` | Exactamente esta referencia, de hasta 200 caracteres |
| `reference_prefix` | Las referencias que empiezan por este texto, como todas las referencias de una campaña (`campaign:2026-spring:`); `%`, `_` y la barra invertida cuentan como ellos mismos |
| `file_uuid` | Solo los subtitulados de este archivo |
| `language` | Los subtitulados que pidieron este idioma de destino |
| `language_status` | Los subtitulados con al menos un idioma en este estado (`pending`, `ready`, `storing`, `held`, `stored`, `kept`, `failed`, `canceled`); junto con `language`, aquellos cuyo idioma con ese código está en ese estado |

Cada filtro se combina con los demás. Por ejemplo, los subtitulados de una campaña con un idioma que reintentar:

```http
GET /v1/captionings?reference_prefix=campaign:2026-spring:&language_status=failed
```

Cada filtro lo sirve un índice, para que siga siendo rápido con decenas de miles de subtitulados: `reference_prefix`, un índice de la referencia que lee prefijos (`varchar_pattern_ops`); `language`, un índice GIN de los idiomas de destino; `language_status`, un índice de los idiomas por estado y código.

La respuesta es `200` en HAL, como la escribe @didactika/prisma-autoread: `data`, los subtitulados; `pagination`, con `page`, `limit`, `total`, `totalPages`, `hasNext`, `hasPrev` y, por cursor, `nextCursor`; y `_links`, con `self`, `first`, `last`, `prev` y `next` por página, o `self` y `next` por cursor. Un cursor o un parámetro no válido, o `page` junto con `cursor`, responde `400 invalid_request`.

### `GET /v1/captionings/{uuid}`

Lee un subtitulado. `200` con el subtitulado, o `404 not_found` cuando no existe o pertenece a otro solicitante. Un `uuid` que no es un uuid responde `400 invalid_request`.

### `DELETE /v1/captionings/{uuid}`

Cancela un subtitulado en curso, igual que la orden `cancel_captioning`. Se cancelan sus idiomas abiertos, cada uno con `caption_canceled`, se publica `captioning_canceled` y se avisa al servicio que trabaja en él: mediante `cancel_transcription` o `cancel_translation` cuando las órdenes van por el bus, o mediante un trabajo `REMOTE_CANCELLATION` que llama a su ruta `DELETE` con `SERVICES_TRANSPORT=api`. Un subtitulado que ha terminado se queda como está.

`202` con el subtitulado después de la cancelación, o `404 not_found`.

### `POST /v1/captionings/{uuid}/approve`, `/retranscribe`, `/reject`

Deciden sobre un subtitulado que espera una revisión (`needs_review`). Necesitan `captionings:review`, actúan sobre el subtitulado de cualquier solicitante y no llevan cuerpo.

| Ruta | Respuesta | Qué ocurre |
|---|---|---|
| `approve` | `202` con el subtitulado, `publishing` | Se guardan sus idiomas retenidos; termina como cualquier otro |
| `retranscribe` | `202` con el subtitulado, `waiting` | Un cuerpo opcional `{"transcript_mode": "verbatim" \| "clean", "region_max_seconds": 0 < n ≤ 600}` fija las opciones de cada transcripción posterior del subtitulado (`transcription.mode`, `transcription.region_max_seconds`); sin cuerpo se mantienen. Se descartan sus idiomas y su `review`; el mismo subtitulado empieza de nuevo con un permiso de lectura nuevo y peticiones nuevas a los servicios de transcripción y de traducción, y sus idiomas se escriben de nuevo, con los mismos uuid |
| `reject` | `200` con el subtitulado | Cada idioma retenido falla con `review_rejected` (`caption_failed`); no se guarda nada más, y el subtitulado termina `completed` cuando ya se había guardado algún idioma, y `failed` con `review_rejected` cuando no se había guardado ninguno |

Lea el texto retenido antes de decidir, con `GET /v1/captionings/{uuid}/languages/{language}/content`.

Un subtitulado que no está en `needs_review`, también uno que ya movió una segunda decisión enviada a la vez, responde `409 not_in_review`; uno que no existe, `404 not_found`.

### `GET /v1/captionings/{uuid}/languages/{language}`

Lee un idioma de un subtitulado, igual que un elemento de su `languages`, con la misma visibilidad que el subtitulado. `200` con el idioma; `404 not_found` cuando el subtitulado no es visible o no tiene ese idioma (también con un código que no es un código de idioma). El código se lee en minúsculas.

### `GET /v1/captionings/{uuid}/languages/{language}/content`

Lee el texto de un idioma, como WebVTT (`content-type: text/vtt; charset=utf-8`), mientras el servicio lo conserva: mientras el idioma está `held`, `ready` o `storing` y, para el original, mientras un idioma fallido del subtitulado pueda necesitarlo para traducirse o guardarse de nuevo (`content_kept` en el idioma indica si es así). Con `captionings:read` lee los subtitulados propios, y todos con `captionings:read_all`; con `captionings:review` lee el subtitulado de cualquier solicitante, igual que actúan sobre ellos las decisiones de una revisión.

| Respuesta | Cuándo |
|---|---|
| `200` con el WebVTT | El texto se conserva |
| `404 content_not_kept` | El idioma existe pero su texto ya no se conserva: se guardó o falló, y ningún reintento puede necesitarlo |
| `404 not_found` | El subtitulado no es visible, o no tiene ese idioma |

### `POST /v1/captionings/{uuid}/languages/{language}/retry`

Vuelve a pedir un idioma fallido. Solo puede hacerlo el solicitante del subtitulado, como con una cancelación; sin cuerpo.

- Un idioma traducido se traduce de nuevo a partir del texto del original, con un `translation.uuid` nuevo que cuenta los intentos y con ese único idioma como destino.
- El idioma original se guarda de nuevo, cuando falló su guardado.
- El idioma vuelve a `pending` (o a `ready` para el original), con un `attempts` más y `retry_requested` en su historial.
- Un subtitulado que había terminado, o que espera una revisión, vuelve a `translation_requested` o a `publishing`, con el motivo en su historial (`reopened: language fr retried`), y termina de nuevo cuando terminan sus idiomas, con un `captioning_completed` o un `captioning_failed` nuevo. Uno que sigue en curso continúa.
- Un reintento enviado dos veces a la vez traduce una sola vez: el segundo responde `409 language_not_failed`.

| Respuesta | Cuándo |
|---|---|
| `202` con el subtitulado | El idioma se pide de nuevo |
| `404 not_found` | El subtitulado no existe o pertenece a otro solicitante, o no tiene ese idioma |
| `409 language_not_failed` | El idioma no está `failed` |
| `409 language_not_retryable` | No se puede reintentar: una revisión lo rechazó a él o a su original, el texto de la voz ya no se conserva, o el subtitulado falló antes de que existiera ese texto (falló su transcripción). Pida de nuevo el subtitulado del archivo |
| `409 captioning_in_progress` | El archivo tiene otro subtitulado en curso, al que contradiría reabrir este |

### El subtitulado

| Campo | Tipo | Significado |
|---|---|---|
| `uuid` | uuid | El subtitulado |
| `reference` | texto o `null` | Tal como se pidió |
| `priority` | `high`, `normal`, `low` | Tal como se pidió; `normal` para los archivos nuevos |
| `source` | `api`, `order`, `event` | Cómo empezó; `event` es un archivo nuevo del gestor de archivos |
| `status` | véase más abajo | Dónde está |
| `file.uuid` | uuid | El archivo |
| `file.library`, `file.name` | `{ provider, external_id }` o `null`, texto o `null` | La biblioteca, como la nombra el gestor de archivos, y el nombre del archivo, cuando el servicio los conoció por `file_available` o por la API del gestor de archivos |
| `source_language` | texto o `null` | El idioma de la voz tal como se pidió |
| `language` | texto o `null` | El idioma de la voz tal como lo encontró la transcripción |
| `target_languages` | lista | Los idiomas de destino pedidos |
| `transcription.uuid` | uuid o `null` | El `request.uuid` enviado al servicio de transcripción |
| `transcription.finished_at` | date-time o `null` | Cuándo llegó la transcripción entera, según el reloj de la base de datos |
| `transcription.mode`, `transcription.region_max_seconds` | `verbatim`, `clean` o `null`; número o `null` | Las opciones de transcripción que pidió una revisión, enviadas en cada transcripción posterior; `null` mantiene lo predeterminado del servicio de transcripción |
| `translation.uuid` | uuid o `null` | El `request.uuid` de la traducción del subtitulado; un idioma pedido de nuevo nombra el suyo |
| `languages` | lista | Los idiomas, primero el original y después por código; vacía hasta que se conoce el texto de la voz. Se llamaba `tracks` hasta esta versión |
| `review` | lista | Lo que la transcripción y las traducciones indicaron para revisar: `{stage, language, start_ms, end_ms, reason}`, `stage` `transcription` (`reason` `repetition`) o `translation` (`broken`, en los tiempos del segmento que nombra); vacía cuando no hubo nada |
| `failure` | objeto o `null` | `reason_code`, `message`, `retryable`, cuando falló |
| `waiting_on` | texto | Qué espera además de su estado: `none`, `file_manager.file`, `file_manager.read_grant`, `file_manager.attachment`, `transcription.queue`, `transcription.media`, `translation.queue`, `file_manager.store`, `captioning.job` o `captioning.review` |
| `deadline_at` | fecha o `null` | Cuándo se da por perdido si nada lo mueve antes; `null` cuando terminó |
| `last_progress_at` | fecha o `null` | Cuándo se movió o supo de un avance de otro servicio por última vez |
| `history` | lista | `{status, at, reason?}` por cada estado por el que pasó |
| `created_at` | tiempo | Cuándo se guardó |
| `started_at` | tiempo o `null` | Cuándo se pidió la transcripción por primera vez |
| `finished_at` | tiempo o `null` | Cuándo terminó |

| `status` | Significado |
|---|---|
| `waiting` | Guardado, todavía sin enviar al servicio de transcripción |
| `transcription_requested` | Enviado al servicio de transcripción, en su cola |
| `transcribing` | El servicio de transcripción está transcribiendo |
| `transcribed` | Llegó la transcripción; se está pidiendo la traducción |
| `translation_requested` | Enviado al servicio de traducción, en su cola |
| `translating` | El servicio de traducción está traduciendo |
| `publishing` | Todos los textos están listos o han fallado; las pistas se están guardando |
| `completed` | Todos los idiomas terminaron y al menos uno se guardó o se conservó, o un medio sin voz. Cada idioma mantiene su propio resultado |
| `failed` | No se guardó ni se conservó ningún idioma, o no pudo continuar |
| `needs_review` | Todos los textos están listos y se indicó algo que revisar; espera una decisión |
| `canceled` | Se canceló, a petición o porque se borró su archivo |

Cada idioma:

| Campo | Tipo | Significado |
|---|---|---|
| `uuid` | uuid | Derivado del subtitulado y del idioma: el mismo en cada reintento y en cada evento sobre el idioma |
| `language` | texto | Su código |
| `kind` | `original`, `translated` | La transcripción, o una traducción |
| `status` | `pending`, `ready`, `storing`, `held`, `stored`, `kept`, `failed`, `canceled` | `kept`: un subtítulo puesto por una persona se dejó tal como estaba |
| `key` | texto o `null` | Su clave en el gestor de archivos, una vez guardada o conservada |
| `model` | texto o `null` | El modelo o la ruta que produjo el texto, tal como lo indicó el otro servicio |
| `sha256` | texto o `null` | Huella de los segmentos a partir de los que se escribió el idioma |
| `failure` | objeto o `null` | Por qué falló, y si fue por sí mismo (`cause: track`) o con su subtitulado (`cause: captioning`) |
| `attempts` | entero | 1, y uno más por cada reintento |
| `translation.uuid` | uuid o `null` | El `request.uuid` de la traducción que lo produjo; `null` para el original |
| `content_kept` | booleano | Si su texto se puede leer en `.../content` |
| `history` | lista | `{status, at, reason?}` por cada cambio |
| `stored_at` | tiempo o `null` | Cuándo se guardó o se conservó |

## Contratos

El servicio sirve sus propios contratos, para que un cliente, una pasarela o un portal de documentación los lea del despliegue al que va a llamar. Son los ficheros que se guardan en `docs/api` del repositorio, en JSON o en YAML.

### `GET /v1/openapi.json` y `GET /v1/openapi.yaml`

`200` con el documento OpenAPI 3.1 de esta API. Su `servers` es la dirección de este despliegue (`PUBLIC_BASE_URL`), de modo que una herramienta que lo cargue llama al servicio del que lo leyó.

### `GET /v1/asyncapi.json` y `GET /v1/asyncapi.yaml`

`200` con el documento AsyncAPI 3.0: las órdenes que el servicio atiende y los eventos que publica.

Las cuatro rutas piden el permiso `captionings:read`: quien puede leer del servicio puede leer sus contratos. Responden `404` cuando el despliegue no lleva los documentos (`CONTRACTS_DIR`).

## Operaciones

### `GET /v1/operations/queue`

`200` con `types`: para cada tipo de trabajo presente, `type`, `pending`, `processing`, `retrying`, `failed` y `oldest_pending_seconds`. Los tipos de trabajo son `CAPTIONING_START`, `MEDIA_PROVISION`, `TRANSCRIPTION_POLL`, `TRANSCRIPT_READY`, `TRANSLATION_POLL`, `TRANSLATION_READY`, `TRACK_PUBLICATION`, `RETRANSLATION`, `REMOTE_CANCELLATION` y `RETENTION_CLEANUP`. Véase [Operación](page:guides/operations).

### `GET /v1/operations/metrics`

`200` con las cifras de la última hora: `messaging` (`window_seconds`, `published`, `consumed`, `retried`, `dead_lettered`, `reconnections`), `queue` (`pending`, `processing`, `failed`) y `service_calls` (por `service`: `total`, `failed`, `average_ms`). Con `Accept: text/plain`, lo mismo en el formato de texto de Prometheus.

## Estado de salud

| Ruta | Respuesta |
|---|---|
| `GET /health/live` | `200 {"status": "ok"}` |
| `GET /health/ready` | `200 {"status": "ok", "checks": {"database": "ok"}}`, o `503 {"status": "unavailable", "checks": {"database": "unavailable"}}` |

Ninguna necesita credencial. Sus respuestas son un JSON propio, no problemas.
