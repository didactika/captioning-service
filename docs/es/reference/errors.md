---
title: Errores
summary: Todos los códigos de problema que responde la API HTTP y todos los motivos por los que falla un subtitulado o uno de sus idiomas, qué significa cada uno, si merece la pena volver a intentarlo y qué hacer.
order: 40
---

El servicio informa de dos tipos de fallo: una llamada HTTP rechazada con un *problema*, y un subtitulado, o uno de sus idiomas, que termina en `failed` con un *código de motivo*. Esta página enumera ambos.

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
| 405 | `Method not allowed` |
| 413 | `Payload too large` |
| 415 | `Unsupported media type` |
| 422 | `Unprocessable request` |
| 429 | `Too many requests` |
| 500 | `Internal error` |
| Cualquier otro estado por debajo de 500 | `Error` |

Un problema nunca lleva una traza de pila ni datos internos.

## Códigos de problema

| Estado | `code` | Significado | Reintentar | Qué hacer |
|---|---|---|---|---|
| 400 | `invalid_request` | Un cuerpo, una ruta o una consulta no se ajusta al contrato, contiene un campo que no figura en él, un cursor no lo escribió el servicio, `page` o `limit` no está escrito con cifras decimales, un texto contiene un carácter NUL o UTF-16 roto, o `file.uuid` es el uuid nulo. `detail` indica el primer problema, como `file.uuid: Invalid UUID` | No | Corrija la llamada |
| 401 | `unauthorized` | No hay credencial, o la clave o el token no es válido, se ha revocado o ha caducado. Una petición con cuerpo recibe esta respuesta antes de que se lea su cuerpo | No | Use una credencial válida |
| 403 | `insufficient_scope` | A la credencial le falta el ámbito de la ruta; `detail` lo indica, como `This operation needs the scope captionings:write.` | No | Use una credencial con ese ámbito |
| 404 | `not_found` | El subtitulado no existe o pertenece a otro solicitante (para cancelar o reintentar, tenga los ámbitos que tenga); el subtitulado no tiene ese idioma; o la ruta no existe | No | Compruebe el `uuid` y el idioma, o use una clave con `captionings:read_all` |
| 404 | `content_not_kept` | `GET .../languages/{language}/content` para un idioma cuyo texto ya no se conserva: se guardó o falló y ningún reintento puede necesitarlo (`content_kept: false`) | No | Lea el subtítulo en el gestor de archivos |
| 405 | `method_not_allowed` | La ruta no admite ese método | No | Corrija el método |
| 409 | `request_uuid_taken` | Otro solicitante ya usó este `request.uuid`, o era de un subtitulado que borró la retención | No | Use otro uuid |
| 409 | `captioning_in_progress` | El archivo ya tiene un subtitulado sin terminar, de `waiting` a `publishing`, o en `needs_review`; `detail` indica `The file already has a captioning in progress; cancel it or wait for it to end.` También lo responde un reintento cuando reabrir su subtitulado dejaría al archivo con dos en curso | Sí, cuando haya terminado | Espere a que termine o cancélelo |
| 409 | `language_not_failed` | `POST .../languages/{language}/retry` para un idioma que no está `failed`, también el segundo de dos reintentos enviados a la vez | No | Lea el idioma; solo se reintenta uno fallido |
| 409 | `language_not_retryable` | El idioma está fallido pero no se puede reintentar: una revisión lo rechazó a él o a su original, el texto de la voz ya no se conserva, o el subtitulado falló antes de que existiera ese texto (falló su transcripción) | No | Pida de nuevo el subtitulado del archivo, con un `request.uuid` nuevo |
| 409 | `not_in_review` | Una decisión de revisión (`approve`, `retranscribe`, `reject`) sobre un subtitulado que no está en `needs_review`, o que otra decisión movió antes | No | Lea el subtitulado; solo uno en `needs_review` admite una decisión |
| 409 | `auto_captions_exist` | `EXISTING_AUTO_CAPTIONS=keep` y este servicio ya guardó subtítulos automáticos del archivo | No | Envíe `"force": true` para subtitularlo de nuevo |
| 413 | `payload_too_large` | El cuerpo supera `BODY_LIMIT_BYTES` | No | Envíe un cuerpo más pequeño |
| 415 | `unsupported_media_type` | El cuerpo no se envía como JSON, por ejemplo `text/plain` | No | Envíe `content-type: application/json` |
| 422 | `too_many_languages` | Más idiomas de destino que `MAX_TARGETS`, contando `DEFAULT_TARGET_LANGUAGES` cuando no se indicó ninguno | No | Pida menos idiomas |
| 429 | `rate_limited` | Más de `RATE_LIMIT_PER_MINUTE` llamadas en un minuto desde esta identidad o dirección | Sí, más tarde | Reduzca el ritmo |
| 500 | `internal_error` | Un error inesperado; la API lo escribe en su registro | Sí | Avise a quien opera el servicio si se repite |

`GET /health/ready` responde `503` con un cuerpo JSON propio, `{"status": "unavailable", "checks": {"database": "unavailable"}}`, no con un problema.

## Motivos de fallo de un subtitulado

Un subtitulado que termina en `failed` tiene `failure`:

```json
{ "stage": "file_manager", "reason_code": "file_manager_no_audio", "message": "No rendition of the file has audio.", "retryable": false }
```

| Campo | Significado |
|---|---|
| `stage` | La etapa en la que falló: `request`, `file_manager`, `transcription`, `translation`, `publication`, `review` (lo rechazó una persona) o `captioning` (este mismo servicio) |
| `reason_code` | Un código estable, siempre `<etapa>_<causa>`. Los códigos construidos a partir del código de otro servicio son ese código bajo la etapa, cortado a 80 caracteres |
| `message` | Qué ocurrió, en palabras |
| `retryable` | Si volver a pedir el subtitulado del archivo, con un `request.uuid` nuevo, puede salir bien. Nada se reintenta por ello |

El mismo objeto está en el evento `captioning_failed`. `retryable` sigue una sola regla: es `true` para las causas que pasan (un servicio no disponible u ocupado, un plazo vencido, intentos agotados, una cancelación que este servicio no pidió, un subtitulado del archivo en curso) y para los fallos que el otro servicio declara reintentables, y `false` para el resto.

| `reason_code` | Significado | Reintentable | Qué hacer |
|---|---|---|---|
| `request_auto_captions_exist` | Una orden `caption_file` sin `force` para un archivo cuyos subtítulos automáticos se conservan (`EXISTING_AUTO_CAPTIONS=keep`) | No | Envíe la orden con `force: true` |
| `request_captioning_in_progress` | Una orden `caption_file` para un archivo que ya tenía un subtitulado en curso | Sí | Espere a que termine, o cancélelo, y envíe una orden nueva |
| `request_too_many_languages` | Una orden `caption_file` con más idiomas de destino que `MAX_TARGETS` | No | Pida menos idiomas |
| `file_manager_no_audio` | Ninguna versión del archivo tiene audio | No | No hay nada que subtitular |
| `file_manager_not_found` | El gestor de archivos respondió `404` o `410`: el archivo no existe | No | Revise el `uuid` del archivo |
| `file_manager_rejected` | El gestor de archivos rechazó una llamada de su API con `400` o `422` | No | Vea el mensaje |
| `file_manager_unavailable` | La API del gestor de archivos no respondió, o falló, en todos los intentos | Sí | Revise el gestor de archivos y `FILE_MANAGER_URL` |
| `file_manager_<código>` | Con el gestor de archivos en el bus: rechazó `issue_read_grant` con ese código. Un rechazo reintentable se vuelve a pedir antes, hasta `MEDIA_GRANT_RENEWALS` veces | El suyo | Vea la documentación del gestor de archivos |
| `file_manager_file_failed` | El gestor de archivos dio el archivo por perdido (`file_failed`, o una lectura por su API lo encontró en `failed`): su contenido nunca estará disponible. El mensaje nombra el motivo, como `provider_processing_failed` | No | Suba el contenido de nuevo como un archivo nuevo |
| `file_manager_file_expired` | El contenido del archivo no llegó antes de que se cerrara su subida (`file_expired`, o `expired` por la API) | No | Suba el contenido de nuevo |
| `file_manager_file_deleted` | El archivo se borró antes de que empezara el subtitulado (la API respondió `410`, o llegó antes `file_deleted`). Un subtitulado en curso cuando se borra el archivo se cancela | No | No hay nada que subtitular |
| `file_manager_file_not_available` | Con el gestor de archivos en el bus, rechazó el permiso con `file_not_available` y los eventos no dijeron si el archivo falló o caducó | No | Revise el archivo en el gestor de archivos |
| `file_manager_timeout` | El gestor de archivos no respondió a un permiso de lectura, o el archivo no llegó a estar disponible, antes del plazo de `waiting`, ni tras reenviar la orden | Sí | Revise el gestor de archivos y su cola |
| `file_manager_order_undelivered` | Ninguna cola tomó `issue_read_grant` tras `OUTBOX_ORDER_MAX_ATTEMPTS` intentos | Sí | Revise que el gestor de archivos esté suscrito |
| `transcription_media_access_denied` | El servicio de transcripción no pudo leer la dirección del permiso, tras `MEDIA_GRANT_RENEWALS` renovaciones | Sí | Suba `MEDIA_GRANT_SECONDS`; revise los hosts de medios permitidos en el servicio de transcripción |
| `transcription_<código>` | La transcripción se rechazó o falló con ese código (`transcription_failed`, o encontrada en `rejected` o `failed` al consultar) | El suyo cuando `failure.side` es `requester`; también sí para una causa pasajera cuando es `service` | Vea la documentación del servicio de transcripción |
| `transcription_canceled` | El servicio de transcripción canceló la transcripción sin que este servicio lo pidiera | Sí | Vuelva a pedirlo |
| `transcription_timeout` | Nada movió el subtitulado en `transcription_requested` o `transcribing` antes de su plazo, ni tras reenviar `transcribe_media` | Sí | Revise el servicio de transcripción y su cola; suba `TIMEOUT_TRANSCRIPTION_*_SECONDS` si su cola es así de larga |
| `transcription_order_undelivered` | Ninguna cola tomó `transcribe_media` o `provide_media` tras `OUTBOX_ORDER_MAX_ATTEMPTS` intentos | Sí | Revise que el servicio de transcripción esté suscrito |
| `transcription_result_mismatch` | Las partes de la transcripción no coinciden con la huella que dio el servicio de transcripción | Sí | Vuelva a pedirlo; si se repite, avise a quien opera el servicio de transcripción |
| `transcription_option_unsupported` | El modelo del servicio de transcripción no puede cumplir una opción que pidió una revisión al devolver el subtitulado (`transcript_mode`, o un `region_max_seconds` fuera de los límites del modelo) | No | Vuelva a pedir el subtitulado: uno nuevo empieza sin las opciones |
| `transcription_not_found`, `transcription_rejected`, `transcription_unavailable` | Por su API, el servicio de transcripción respondió `404`/`410`, rechazó la petición, o no respondió en todos los intentos | No, no, sí | Revise `TRANSCRIPTION_URL` y el servicio |
| `translation_not_found`, `translation_rejected`, `translation_unavailable` | Lo mismo, para el servicio de traducción | Igual | Revise `TRANSLATION_URL` y el servicio |
| `translation_timeout`, `translation_order_undelivered` | Solo cuando la traducción hace fallar todos los idiomas: vea los motivos de un idioma | Sí | Como abajo |
| `publication_<causa>` | El subtitulado falló al guardar sus idiomas: el archivo ya no existe (`publication_file_not_found`), o todos los idiomas fallaron al guardarse y este es el motivo más fuerte | Depende | Vea los motivos de un idioma |
| `review_rejected` | Una persona con `captionings:review` rechazó el subtitulado mientras esperaba una revisión, y no se había guardado ningún idioma; sus idiomas retenidos no se guardaron | No | Vuelva a pedirlo con un `request.uuid` nuevo cuando el medio esté corregido |
| `captioning_retries_exhausted`, `captioning_internal_error` | Un trabajo de este servicio falló hasta agotar sus intentos, por ejemplo por un error de la base de datos | Sí, cuando se corrija la causa | Lea el registro del worker |
| `captioning_timeout` | Un trabajo de este servicio no movió el subtitulado antes de su plazo (por ejemplo, el worker estuvo parado durante horas) | Sí | Revise el worker |
| `captioning_no_track_stored` | No se guardó ni conservó ningún idioma y ninguno dice por qué | No | Lea el registro del worker |

Cuando no se guardó ni se conservó ningún idioma, el subtitulado falla con el motivo de su idioma más fuerte: el del original cuando falló por sí mismo, si no la primera traducción fallida por idioma; el mensaje nombra el idioma.

## Motivos de fallo de un idioma

Un idioma que falla tiene su propio `failure`, el objeto de arriba con `cause`: `track` cuando falló por sí mismo y el subtitulado siguió con los demás, `captioning` cuando el subtitulado falló o se canceló con el idioma abierto. Aparece en `languages[].failure`, en el evento `caption_failed` y, como `reason_code`, en la lista de idiomas de `captioning_completed`. Su `retryable` es siempre `false`, porque habla de volver a pedir el subtitulado entero: un idioma fallido se vuelve a pedir por separado con `POST /v1/captionings/{uuid}/languages/{language}/retry` (véase [Reintentar un idioma](page:guides/retry-a-language)), sea cual sea su motivo, salvo `review_rejected`.

| `reason_code` | Significado | Qué hacer |
|---|---|---|
| `translation_<código>` | La traducción a ese idioma falló con ese código, como `translation_pair_unsupported` | Vea la documentación del servicio de traducción |
| `translation_failed` | La traducción terminó sin decir por qué para ese idioma | Vuelva a pedirlo |
| `translation_not_reported` | La traducción terminó sin nombrar ese idioma | Vuelva a pedirlo; avise a quien opera el servicio de traducción |
| `translation_canceled` | El servicio de traducción canceló la traducción sin que este servicio lo pidiera | Vuelva a pedirlo |
| `translation_timeout` | La traducción no avanzó antes del plazo de `translation_requested` o `translating`, ni tras reenviar `translate_content` | Revise el servicio de traducción y su cola |
| `translation_result_mismatch` | Las partes de ese idioma no coinciden con su huella | Vuelva a pedirlo |
| `translation_source_not_kept` | Un reintento del idioma encontró que el texto del original ya no se conservaba | Pida de nuevo el subtitulado del archivo |
| `translation_content_too_large` | El texto que traducir no cabe en un `translate_content` de `EVENT_MAX_BYTES`; no se envió, y la pista original se guarda igualmente | Suba `EVENT_MAX_BYTES` aquí y en el servicio de traducción, o use `SERVICES_TRANSPORT=api` |
| `publication_rejected` | El gestor de archivos no aceptó el subtítulo por su API (`400`/`422`) | Vea el mensaje |
| `publication_invalid_attachment`, `publication_superseded`, `publication_exists`, `publication_invalid_order` | En el bus, el gestor de archivos rechazó el subtítulo con `attachment_refused` y un motivo que su contrato marca como no reintentable: la misma orden se rechazaría de nuevo, así que no se vuelve a enviar | Vea el mensaje |
| `publication_retries_exhausted` | El guardado se rechazó como reintentable o falló cada vez que se intentó (cinco veces en el bus, `WORKER_MAX_ATTEMPTS` por la API) | Revise el gestor de archivos |
| `publication_unavailable` | Guardar la pista por la API del gestor de archivos no lo consiguió | Revise el gestor de archivos |
| `publication_timeout` | Sin respuesta al guardado antes del plazo de `publishing` | Revise el gestor de archivos |
| `publication_order_undelivered` | Ninguna cola tomó `store_attachment` tras `OUTBOX_ORDER_MAX_ATTEMPTS` intentos | Revise que el gestor de archivos esté suscrito |
| `publication_caption_too_large` | El subtítulo no cabe en un `store_attachment` de `EVENT_MAX_BYTES`; no se envió | Suba `EVENT_MAX_BYTES` (el gestor de archivos acepta subtítulos de hasta 5 MiB), o use `FILE_MANAGER_TRANSPORT=api` |
| `review_rejected` | Una revisión rechazó el texto retenido del idioma; no se puede reintentar | Pida de nuevo el subtitulado del archivo |
| `captioning_canceled` (`cause: captioning`) | El subtitulado se canceló con el idioma abierto (su estado es entonces `canceled`, no `failed`); un guardado que responde después registra igualmente el idioma como `stored` | Nada |

Un subtitulado termina `completed` cuando todos sus idiomas terminaron y al menos uno se guardó o se conservó, pase lo que pase con los demás, y `failed` cuando ninguno. `completed_with_failures` ya no se usa: los subtitulados que lo tenían pasaron a `completed`, con el motivo en su historial.

## Mensajes rechazados en el bus

Un mensaje que el `subscriber` no puede usar se confirma, se registra y nunca se reintenta; ningún evento lo responde. Las líneas de registro y sus causas se indican en [Resolución de problemas](page:guides/troubleshooting).
