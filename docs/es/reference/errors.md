---
title: Errores
summary: Todos los códigos de problema que responde la API HTTP y todos los motivos por los que falla un subtitulado o una de sus pistas, qué significa cada uno, si merece la pena volver a intentarlo y qué hacer.
order: 40
---

El servicio informa de dos tipos de fallo: una llamada HTTP rechazada con un *problema*, y un subtitulado, o una de sus pistas, que termina en `failed` con un *código de motivo*. Esta página enumera ambos.

## La forma de un problema

Cada llamada rechazada responde con el tipo de contenido `application/problem+json`:

```json
{
  "type": "https://captioning.example.org/problems/auto-captions-exist",
  "title": "Conflict",
  "status": 409,
  "code": "auto_captions_exist",
  "detail": "The file already has automatic captions and EXISTING_AUTO_CAPTIONS is keep; send force: true to replace them."
}
```

| Campo | Significado |
|---|---|
| `type` | Se construye a partir del código: `PUBLIC_BASE_URL`, después `/problems/` y después el código con `_` escrito como `-` |
| `title` | Se construye a partir del estado HTTP, y es el mismo para todos los códigos de ese estado. Véase la tabla siguiente |
| `status` | El estado HTTP |
| `code` | Un código estable, escrito para los programas. Base sus decisiones en este campo |
| `detail` | Lo que ha ocurrido, en palabras. Puede cambiar entre versiones, y se omite cuando no hay nada que añadir |

| Estado | `title` |
|---|---|
| 400 | `Invalid request` |
| 401 | `Unauthorized` |
| 403 | `Forbidden` |
| 404 | `Not found` |
| 409 | `Conflict` |
| 413 | `Payload too large` |
| 422 | `Unprocessable request` |
| 429 | `Too many requests` |
| 500 | `Internal error` |
| Cualquier otro estado por debajo de 500, como 405 o 415 | `Error` |

Un problema nunca lleva una traza de pila ni datos internos.

## Códigos de problema

| Estado | `code` | Significado | Reintentar | Qué hacer |
|---|---|---|---|---|
| 400 | `invalid_request` | Un cuerpo, una ruta o una consulta no se ajusta al contrato, contiene un campo que no figura en él, o un cursor no lo escribió el servicio. `detail` indica el primer problema, como `file.uuid: Invalid UUID` | No | Corrija la llamada |
| 401 | `unauthorized` | No hay credencial, o la clave o el token no es válido, se ha revocado o ha caducado | No | Use una credencial válida |
| 403 | `insufficient_scope` | A la credencial le falta el ámbito de la ruta; `detail` lo indica, como `This operation needs the scope captionings:write.` | No | Use una credencial con ese ámbito |
| 404 | `not_found` | El subtitulado no existe o pertenece a otro solicitante; o la ruta no existe | No | Compruebe el `uuid`, o use una clave con `captionings:read_all` |
| 405 | `method_not_allowed` | La ruta no admite ese método | No | Corrija el método |
| 409 | `request_uuid_taken` | Otro solicitante ya ha usado este `request.uuid` | No | Use otro uuid |
| 409 | `captioning_in_progress` | El archivo ya tiene un subtitulado `waiting`, `transcribing` o `translating`; `detail` indica `The file already has a captioning in progress; cancel it or wait for it to end.` | Sí, cuando haya terminado | Espere a que termine o cancélelo |
| 409 | `auto_captions_exist` | `EXISTING_AUTO_CAPTIONS=keep` y este servicio ya guardó subtítulos automáticos del archivo | No | Envíe `"force": true` para subtitularlo de nuevo |
| 413 | `payload_too_large` | El cuerpo supera `BODY_LIMIT_BYTES` | No | Envíe un cuerpo más pequeño |
| 415 | `unsupported_media_type` | El cuerpo no se envía como JSON | No | Envíe `content-type: application/json` |
| 422 | `too_many_languages` | Más idiomas de destino que `MAX_TARGETS`, contando `DEFAULT_TARGET_LANGUAGES` cuando no se indicó ninguno | No | Pida menos idiomas |
| 429 | `rate_limited` | Más de `RATE_LIMIT_PER_MINUTE` llamadas en un minuto desde esta identidad o dirección | Sí, más tarde | Reduzca el ritmo |
| 500 | `internal_error` | Un error inesperado; la API lo escribe en su registro | Sí | Avise a quien opera el servicio si se repite |

`GET /health/ready` responde `503` con un cuerpo JSON propio, `{"status": "unavailable", "checks": {"database": "unavailable"}}`, no con un problema.

## Motivos de fallo de un subtitulado

Un subtitulado que termina en `failed` tiene `failure`:

```json
{ "reason_code": "no_audio", "message": "No rendition of the file has audio.", "retryable": false }
```

| Campo | Significado |
|---|---|
| `reason_code` | Un código estable, de los que se indican más abajo. Los códigos construidos a partir del código de otro servicio se cortan a 60 caracteres |
| `message` | Lo que ha ocurrido, en palabras |
| `retryable` | Si pedirlo de nuevo puede salir bien sin cambiar nada |

El mismo objeto figura en el evento `captioning_failed`. «Reintentar», en la tabla siguiente, significa pedir un subtitulado nuevo del archivo, con un `request.uuid` nuevo.

| `reason_code` | Significado | Reintentar | Qué hacer |
|---|---|---|---|
| `no_audio` | Ninguna variante del archivo tiene audio, según el gestor de archivos o las variantes del archivo | No | No hay nada que subtitular |
| `auto_captions_exist` | Una orden `caption_file` sin `force` para un archivo cuyos subtítulos automáticos se conservan (`EXISTING_AUTO_CAPTIONS=keep`) | No | Envíe la orden con `force: true` |
| `captioning_in_progress` | Una orden `caption_file` para un archivo que ya tenía un subtitulado `waiting`, `transcribing` o `translating` | Sí, cuando haya terminado | Espere a que termine, o cancélelo, y envíe una orden nueva |
| `too_many_languages` | Una orden `caption_file` con más idiomas de destino que `MAX_TARGETS`, contados tras quitar los repetidos, o sin ninguno indicado y con un `DEFAULT_TARGET_LANGUAGES` más largo que ese límite | No | Pida menos idiomas |
| `file_manager_not_found` | El gestor de archivos respondió `404` o `410` a través de su API: el archivo no existe | No | Compruebe el `uuid` del archivo |
| `file_manager_rejected` | El gestor de archivos rechazó una llamada a través de su API con otro `4xx`, a menudo por una clave sin el ámbito necesario | No | Compruebe `FILE_MANAGER_KEY_FILE` y sus ámbitos |
| `file_manager_unavailable` | La API del gestor de archivos no respondió, o falló, tras todos los intentos | Sí | Compruebe el gestor de archivos y `FILE_MANAGER_URL` |
| `file_manager_<code>` | Con el gestor de archivos en el bus: rechazó `issue_read_grant` (`read_grant_refused`) o `store_attachment` (`attachment_refused`, salvo por un subtítulo de una persona) con ese código. Un rechazo reintentable de un permiso se vuelve a intentar antes, hasta `MEDIA_GRANT_RENEWALS` veces | Depende del código | Véase la documentación del servicio gestor de archivos |
| `transcription_media_access_denied` | El servicio de transcripción no pudo leer la dirección del permiso, tras `MEDIA_GRANT_RENEWALS` renovaciones | Sí | Suba `MEDIA_GRANT_SECONDS`; compruebe los hosts de medios permitidos del servicio de transcripción |
| `transcription_<code>` | La transcripción falló con ese código (`transcription_failed`, o encontrada fallida mediante consulta periódica) | Depende del código | Véase la documentación del servicio de transcripción |
| `transcription_canceled` | La consulta periódica encontró la transcripción cancelada en el servicio de transcripción | Sí | Pídalo de nuevo |
| `transcription_not_found`, `transcription_rejected` | A través de su API, el servicio de transcripción respondió `404`/`410`, o rechazó la solicitud o la clave | No | Compruebe `TRANSCRIPTION_KEY_FILE` y sus ámbitos |
| `transcription_unavailable` | A través de su API, no respondió tras todos los intentos | Sí | Compruebe el servicio y la dirección |
| `translation_not_found`, `translation_rejected`, `translation_unavailable` | Lo mismo, para el servicio de traducción al pedir o consultar periódicamente la traducción | Como arriba | Compruebe `TRANSLATION_URL` y `TRANSLATION_KEY_FILE` |
| `result_mismatch` | Las partes de la transcripción no coincidían con su huella | Sí | Pídalo de nuevo; si se repite, comuníquelo a quien opera el servicio de transcripción |
| `no_track_stored` | Todas las pistas terminaron fallidas | Sí | Lea el `failure` de cada pista |
| `service_unavailable` | Un trabajo que llama a otro servicio encontró varias veces un error de otro tipo y agotó sus intentos | Sí | Lea el registro del `worker` |
| `retries_exhausted` | Un trabajo falló por otro motivo hasta agotar sus intentos, como un mensaje por encima de `EVENT_MAX_BYTES` o un error de la base de datos | Sí, cuando se haya corregido la causa | Lea el registro del `worker` |

## Motivos de fallo de una pista

Una pista que falla por sí sola tiene su propio `failure`, y el subtitulado continúa. Aparece en `tracks[].failure` y, como `reason_code`, en la lista de pistas de `captioning_completed`.

| `reason_code` | Significado | Qué hacer |
|---|---|---|
| `translation_<code>` | La traducción a ese idioma falló con ese código, como `translation_pair_unsupported` cuando el servicio de traducción no puede traducir el idioma de la voz a ese idioma | Véase la documentación del servicio de traducción |
| `translation_failed` | La traducción terminó sin indicar el motivo para ese idioma | Pídalo de nuevo |
| `translation_canceled` | La consulta periódica encontró ese idioma cancelado en el servicio de traducción | Pídalo de nuevo |
| `result_mismatch` | Las partes de ese idioma no coincidían con su huella | Pídalo de nuevo |
| `file_manager_unavailable` | El guardado de la pista a través de la API del gestor de archivos agotó sus intentos | Compruebe el gestor de archivos |
| `retries_exhausted` | La escritura o el guardado de la pista agotó sus intentos por otro motivo | Lea el registro del `worker` |

Cuando fallan todas las pistas, el subtitulado falla con `no_track_stored`.

## Mensajes rechazados en el bus

Un mensaje que el `subscriber` no puede usar se confirma, se registra y nunca se reintenta; ningún evento lo responde. Las líneas de registro y sus causas se indican en [Resolución de problemas](page:guides/troubleshooting).
