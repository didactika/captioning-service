---
title: Cómo funciona
summary: La vida de un subtitulado desde la solicitud hasta su final, todos los estados del subtitulado y de sus pistas, los procesos y los trabajos que lo hacen avanzar, los eventos que publica y lo que ocurre ante fallos y reinicios.
order: 10
---

Esta página sigue un subtitulado desde que se pide hasta que termina, desde el punto de vista del propio servicio: sus estados, sus trabajos y sus eventos. [El recorrido de un subtitulado](page:concepts/the-flow-of-a-captioning) cuenta la misma historia desde el punto de vista de los tres servicios con los que trabaja.

## El recorrido de un subtitulado

```text
requester / file manager ──POST /v1/captionings, caption_file or file_available──► api / subscriber
        captioning waiting + CAPTIONING_START                                            ──► captioning_started
worker ──CAPTIONING_START──► transcribe_media ──► transcription_requested ──► transcribing
transcription service asks for the medium ──► MEDIA_PROVISION: read grant, provide_media
transcription result (events or polling) ──► subscriber / worker ──► TRANSCRIPT_READY
worker ──TRANSCRIPT_READY──► original track ready; translate_content ──► translating
translation results (per language) ──► subscriber / worker ──► TRANSLATION_READY per language
worker ──TRACK_PUBLICATION per track──► the file manager stores the caption   ──► caption_published
       the last track to end closes the captioning                            ──► captioning_completed
```

### 1. Llegada

Un subtitulado empieza de una de estas tres formas:

| Forma | Proceso | Solicitante registrado |
|---|---|---|
| `POST /v1/captionings` | `api` | La clave (`key:<id>`) o el token (`token:<sub>`) que lo pidió; `source` es `api` |
| La orden `caption_file` | `subscriber` | `order`; `source` es `order` |
| El evento `file_available` del gestor de archivos, con `AUTO_CAPTION=true` | `subscriber` | `file-manager`; `source` es `event` |

En una sola transacción de base de datos, el servicio guarda el subtitulado en el estado `waiting`, pone en cola un trabajo `CAPTIONING_START` y escribe el evento `captioning_started` en su bandeja de salida. Un `request.uuid` que ya existe no crea nada nuevo.

Los idiomas de destino son los pedidos o, cuando no se indica ninguno, los de `DEFAULT_TARGET_LANGUAGES`, como máximo `MAX_TARGETS`. Un archivo nunca tiene dos subtitulados en curso, se pidan por la vía que se pidan:

| Rechazo | API | Orden `caption_file` | `file_available` |
|---|---|---|---|
| El archivo tiene un subtitulado en curso (de `waiting` a `publishing`, o `needs_review`) | `409 captioning_in_progress` | Se guarda fallido de inmediato, sin iniciarse, con `captioning_failed` y `request_captioning_in_progress` | Se ignora |
| Más idiomas de destino que `MAX_TARGETS` | `422 too_many_languages` | Se guarda fallido de inmediato con `captioning_failed` y `request_too_many_languages` | Solo se usan los primeros `MAX_TARGETS` de `DEFAULT_TARGET_LANGUAGES` |
| `EXISTING_AUTO_CAPTIONS=keep`, subtítulos automáticos ya guardados, sin `force` | `409 auto_captions_exist` | Se guarda fallido de inmediato con `captioning_failed` y `request_auto_captions_exist` | Se ignora |

Una orden se guarda antes de fallar porque quien la envió espera un evento. Además, un archivo anunciado por `file_available` solo se subtitula cuando su tipo de medio empieza por uno de `CAPTION_MEDIA_TYPES` y una de sus variantes tiene audio. [Subtitular cada medio nuevo](page:guides/caption-every-new-medium) indica todas las condiciones.

### 2. Inicio

Un `worker` toma `CAPTIONING_START` y envía el subtitulado al servicio de transcripción enseguida: la cola del trabajo es la de ese servicio, nunca la de este. Por el bus, con `TRANSCRIPTION_MEDIA_ON_DEMAND` (por defecto), la orden `transcribe_media` va sin la dirección del medio y el subtitulado pasa a `transcription_requested`; cuando le llega el turno, el servicio de transcripción publica `media_requested`, y `MEDIA_PROVISION` obtiene un permiso de lectura de `MEDIA_GRANT_SECONDS` (una hora) y da su dirección con `provide_media`. Si no, el permiso se obtiene antes y se envía con la orden. `transcription_started` lo pasa a `transcribing`.

- Con `FILE_MANAGER_TRANSPORT=api`, el `worker` pide el permiso al gestor de archivos a través de su API en el mismo trabajo.
- Con `FILE_MANAGER_TRANSPORT=bus`, el trabajo envía la orden `issue_read_grant` y termina. La respuesta `read_grant_issued` vuelve a poner en cola `CAPTIONING_START`, ahora con el permiso, y esa ejecución envía la transcripción.

Cuando se ha pedido la transcripción, el subtitulado pasa a `transcription_requested` y se fija `started_at`; pasa a `transcribing` cuando el servicio de transcripción la empieza. Un archivo sin audio hace fallar el subtitulado con `file_manager_no_audio`.

### 3. Transcripción

La transcripción llega como el evento `transcription_completed`, a veces en varias partes ordenadas, o la lee un trabajo `TRANSCRIPTION_POLL` cuando al servicio de transcripción se llega a través de su API. Cada parte se guarda en la tabla `result_part`. Cuando están todas las partes, un trabajo `TRANSCRIPT_READY`:

1. une las partes en orden y comprueba su huella; si no coincide, el subtitulado falla con `transcription_result_mismatch`;
2. completa el subtitulado sin pistas cuando la transcripción no tiene segmentos, porque el medio no contiene voz;
3. si los tiene, toma el idioma de la voz, escribe la pista original como WebVTT en el estado `ready` y pone en cola su `TRACK_PUBLICATION`;
4. si hay idiomas de destino distintos del de la voz, los pide enseguida al servicio de traducción (`translation_requested`, y después `translating` cuando este publica `translation_started`) y crea una pista `pending` por idioma.

Un subtitulado sin ningún otro idioma al que traducir pasa a `publishing` hasta que se guarda su pista original, y entonces se completa.

### 4. Traducciones

Cada idioma de destino llega por separado, como el evento `translation_completed`, a veces en partes, o lo lee un trabajo `TRANSLATION_POLL`. Cuando están todas las partes de un idioma, un trabajo `TRANSLATION_READY` las une, comprueba su huella, escribe la pista como WebVTT en el estado `ready` y pone en cola su `TRACK_PUBLICATION`. Un idioma cuyas partes no coinciden con su huella hace fallar solo su propia pista, con `translation_result_mismatch`. Un idioma que el servicio de traducción no pudo traducir hace fallar solo su propia pista, con `translation_<code>`.

### 5. Publicación de cada pista

Cada pista la guarda su propio trabajo `TRACK_PUBLICATION`, de modo que una pista nunca espera a otra. El subtítulo solo se escribe si el archivo no tiene ningún subtítulo con esa clave, o si el que hay se generó automáticamente y no ha cambiado; un subtítulo puesto por una persona se mantiene, y la pista termina en `kept`. Una traducción guardada olvida su contenido; se conserva su huella. El original conserva su texto mientras un idioma fallido pueda necesitarlo para un reintento. Se publica `caption_published` por cada pista `stored` o `kept`, y `caption_failed` por cada una que falla, cada uno con el uuid del idioma. [Pistas e idiomas](page:concepts/tracks-and-languages) explica los nombres y la regla.

### 6. Final

Cuando han terminado todos los idiomas, se bloquea la fila del subtitulado y el subtitulado se cierra una sola vez:

| Final | Cuándo | Evento |
|---|---|---|
| `completed` | Todos los idiomas han terminado y al menos uno está `stored` o `kept`; el número de los que fallaron figura en el último paso de su historial | `captioning_completed` (`status: completed`), con el resultado de cada idioma |
| `completed` | El medio no tenía voz | `captioning_completed` con `language: null` y sin idiomas |
| `failed` | Todos los idiomas han terminado y ninguno está `stored` o `kept` | `captioning_failed` con el motivo de su idioma más fuerte |
| `failed` | Falló un paso que afecta a todo el subtitulado: no hay audio, falló el archivo o la transcripción, un resultado no coincidía o un trabajo agotó sus intentos | `captioning_failed` con su `reason_code` |
| `canceled` | Alguien lo canceló o se borró su archivo | `captioning_canceled` |
| `completed` o `failed` | Una revisión lo rechazó: sus idiomas retenidos fallan con `review_rejected`, y termina según las reglas anteriores | `caption_failed` por cada uno, y después `captioning_completed` o `captioning_failed` |

Un subtitulado termina exactamente con uno de estos tres eventos. Un idioma fallido se puede volver a pedir ([Reintento](#reintento)), lo que reabre el subtitulado; entonces termina de nuevo, con un evento nuevo.

### Reintento

`POST /v1/captionings/{uuid}/languages/{language}/retry` vuelve a pedir un idioma fallido: una traducción se envía de nuevo al servicio de traducción mediante un trabajo `RETRANSLATION`, a partir del texto del original, con un `request.uuid` propio que cuenta los intentos; el original se guarda de nuevo mediante un trabajo `TRACK_PUBLICATION`. El idioma vuelve a `pending` o a `ready`; un subtitulado que había terminado (o que espera una revisión) vuelve a `translation_requested` o a `publishing`, y se cierra de nuevo según las mismas reglas.

## Estados

| Subtitulado | Significado |
|---|---|
| `waiting` | Guardado; su inicio espera a un worker (`waiting_on: captioning.job`), a su archivo mientras el contenido no ha llegado o el proveedor lo prepara (`file_manager.file`), a un permiso de lectura cuando el medio no se da a demanda (`file_manager.read_grant`) o al subtítulo que escribió una persona (`file_manager.attachment`). También vuelve aquí cuando un permiso de lectura deja de funcionar y se renueva |
| `transcription_requested` | Enviado al servicio de transcripción, en su cola (`transcription.queue`), o entregando el medio que pidió (`transcription.media`) |
| `transcribing` | El servicio de transcripción lo empezó |
| `transcribed` | La transcripción llegó completa; se está pidiendo la traducción (`captioning.job`) |
| `translation_requested` | Enviado al servicio de traducción, en su cola (`translation.queue`) |
| `translating` | El servicio de traducción lo empezó |
| `publishing` | Todos los textos están listos o fallaron; se esperan los guardados de las pistas (`file_manager.store` por el bus, `captioning.job` por la API) |
| `needs_review` | Todos los textos están listos y la transcripción o una traducción indicaron algo que revisar (`review`): las pistas afectadas quedan `held`, no se guarda nada más, no tiene plazo y espera a una persona (`captioning.review`). Véase [Revisar un subtitulado](page:guides/review-a-captioning) |
| `completed` | Terminado con al menos un idioma guardado o conservado, o sin voz; cada idioma indica su propio resultado |
| `failed` | Terminado sin ningún idioma guardado, o no pudo seguir; `failure` indica en qué `stage` y por qué |
| `canceled` | Cancelado; las pistas aún abiertas se cancelan con él |

| Pista | Significado |
|---|---|
| `pending` | Una pista traducida cuyo resultado no ha llegado |
| `ready` | Su WebVTT está escrito y espera a guardarse en el gestor de archivos |
| `storing` | Enviada al gestor de archivos por el bus; se espera su respuesta |
| `held` | Su texto está listo, pero la etapa que lo escribió indicó algo que revisar: solo se guarda cuando una revisión aprueba el subtitulado |
| `stored` | El gestor de archivos la ha guardado |
| `kept` | Un subtítulo puesto por una persona tenía su clave; se dejó tal como estaba |
| `failed` | No se pudo producir o guardar; `failure.reason_code` indica por qué, y `failure.cause` si la pista falló por sí misma (`track`) o con su subtitulado (`captioning`). Un reintento la devuelve a `pending` o a `ready` |
| `canceled` | Su subtitulado terminó antes que ella |

`GET /v1/captionings/{uuid}` muestra ambos, con el historial del subtitulado y de cada idioma: cada estado por el que ha pasado, cuándo, según el reloj de la base de datos, y, cuando lo hay, por qué. `GET /v1/captionings/{uuid}/languages/{language}` muestra un idioma.

## Procesos y trabajos

| Trabajo | Qué hace | A la vez por worker |
|---|---|---|
| `CAPTIONING_START` | Pide la transcripción, tras obtener un permiso de lectura cuando el medio no se entrega cuando se pide | `WORKER_PLAN_CONCURRENCY` (2) |
| `MEDIA_PROVISION` | Obtiene el permiso de lectura que pidió el servicio de transcripción y envía su dirección con `provide_media` | `WORKER_PLAN_CONCURRENCY` (2) |
| `TRANSCRIPTION_POLL` | Lee la transcripción a través de la API del servicio de transcripción, con `SERVICES_TRANSPORT` `api` o `both` | `WORKER_CONCURRENCY` (8) |
| `TRANSCRIPT_READY` | Une la transcripción, escribe la pista original y pide las traducciones | 2 |
| `TRANSLATION_POLL` | Lee la traducción a través de la API del servicio de traducción, con `api` o `both` | `WORKER_CONCURRENCY` (8) |
| `TRANSLATION_READY` | Une el resultado de un idioma y escribe su pista | 2 |
| `TRACK_PUBLICATION` | Guarda una pista en el gestor de archivos | `WORKER_CONCURRENCY` (8) |
| `RETRANSLATION` | Envía al servicio de traducción un idioma fallido que se ha vuelto a pedir | `WORKER_CONCURRENCY` (8) |
| `REMOTE_CANCELLATION` | Con `SERVICES_TRANSPORT=api`: comunica al servicio de transcripción o de traducción, a través de su API, que un subtitulado cancelado ya no necesita su trabajo | `WORKER_CONCURRENCY` (8) |
| `RETENTION_CLEANUP` | Borra lo que ha superado su retención | 1 |

Solo el `worker` llama a los otros servicios. La `api` guarda los subtitulados y los lee; el `subscriber` guarda lo que llega del bus y pone trabajos en cola, sin llamar a nada; el `publisher` envía al bus los eventos y las órdenes de la bandeja de salida.

Los trabajos se reclaman por orden de prioridad (`high`, después `normal`, después `low`, tomada del subtitulado) y después por el momento en que vencieron. Un trabajo se mantiene bajo una *reserva* que el worker renueva mientras trabaja; nunca toman varios workers el mismo trabajo. El mismo trabajo (por ejemplo, la publicación de la pista en inglés de un subtitulado) nunca se pone en cola dos veces mientras haya uno sin terminar. El inicio que lleva un permiso de lectura cuenta como un trabajo propio, así que se pone en cola aunque el primer inicio del mismo subtitulado todavía se esté registrando.

## Espera y reintentos

Además de terminar con éxito, un trabajo termina de una de estas tres formas:

| Resultado | Cuándo | Gasta un intento | Vuelve |
|---|---|---|---|
| Espera | Otro servicio está ocupado (`408`, `425`, `429`, `503`) o rechaza la clave de este (`401`, `403`); el archivo todavía no está disponible; una transcripción o traducción consultada no ha terminado | No | Tras 5 a 7.5 segundos si está ocupado, un minuto si se rechaza la clave, 30 segundos por el archivo, o `POLL_INTERVAL_MS` a 1.5 veces ese valor en una consulta. Las veces que haga falta |
| Reintento | Otro servicio no responde, tarda más de `SERVICE_TIMEOUT_MS` o responde `5xx`, `409` o `412`; un subtítulo cambió mientras se guardaba; cualquier otro error dentro del trabajo, como un error de la base de datos | Sí | Tras una espera aleatoria: hasta 2 segundos después del primer intento, hasta 4 después del segundo, hasta 8 después del tercero, duplicándose cada vez |
| Fallo del trabajo | Otro servicio responde que el archivo o la solicitud no existe (`404`, `410`) o rechaza la llamada (otro `4xx`) | No | Nunca: el subtitulado falla con `<service>_not_found` o `<service>_rejected` |

El intento que alcanza `WORKER_MAX_ATTEMPTS` (10 por defecto) termina el trabajo en `FAILED`. Con el valor predeterminado, las esperas entre los diez intentos suben hasta 2, 4, 8 … 512 segundos y suman de media unos 8.5 minutos y como máximo unos 17 minutos, de modo que un trabajo aguanta otro servicio que se reinicia o se actualiza. Cuando se gasta el último intento:

- un trabajo `TRANSLATION_READY`, `TRACK_PUBLICATION` o `RETRANSLATION` hace fallar solo su pista, y el subtitulado se cierra si era la última pista abierta;
- un trabajo `REMOTE_CANCELLATION` no cambia nada, porque su subtitulado ya terminó; en su lugar emite `remote_cancel_undelivered`, tras rondas que esperan hasta doce horas;
- cualquier otro trabajo hace fallar todo el subtitulado;
- el motivo es `<service>_unavailable` (`file_manager_unavailable`, `transcription_unavailable`, `translation_unavailable`) cuando los intentos fallaron porque otro servicio no respondió, y `<etapa>_retries_exhausted` en los demás casos;
- se publica `notification_generated` en la misma transacción, para los operadores.

## Cancelación

`DELETE /v1/captionings/{uuid}`, la orden `cancel_captioning` o el evento `file_deleted` del gestor de archivos cancelan un subtitulado que está en curso (de `waiting` a `publishing`, o `needs_review`). En una sola transacción, pasa a `canceled`, sus pistas abiertas pasan a `canceled` (cada una con `caption_canceled`), se borran las partes de resultados que tenía y se publica `captioning_canceled`. El trabajo pedido a los otros servicios también se cancela, mientras el subtitulado se está transcribiendo (la transcripción) o traduciendo (la traducción, salvo que ya haya terminado):

- con `SERVICES_TRANSPORT` `bus` o `both`, mediante las órdenes `cancel_transcription` y `cancel_translation`, escritas en la misma transacción;
- con `api`, mediante un trabajo `REMOTE_CANCELLATION` puesto en cola en la misma transacción, que llama a `DELETE /v1/transcriptions/{uuid}` o a `DELETE /v1/translations/{uuid}`. Una solicitud que el otro servicio ya no conoce (`404`) cuenta como cancelada; cualquier otro error gasta un intento y se vuelve a intentar.

Lo mismo ocurre cuando un subtitulado falla mientras los otros servicios todavía trabajan en él. Un resultado que todavía llega para un subtitulado cancelado o fallido se descarta. Un subtitulado que ha terminado se queda como está.

Una orden `cancel_captioning` puede llegar antes que la orden `caption_file` que cancela. En ese caso, el servicio guarda un subtitulado cancelado con ese `uuid`, sin publicar nada, y la orden posterior no crea trabajo.

## Fallos y reinicios

| Qué falla | Qué ocurre |
|---|---|
| Otro servicio está ocupado | Responde `408`, `425`, `429` o `503`; el trabajo espera de 5 a 7.5 segundos sin gastar un intento |
| Otro servicio está caído, lento o fallando | Se gasta el intento y el trabajo se vuelve a intentar tras la espera creciente descrita arriba |
| El archivo no existe | El subtitulado falla con `file_manager_not_found`, o con `file_manager_<code>` cuando el gestor de archivos rechaza una orden |
| El permiso de lectura dejó de funcionar | El servicio de transcripción falla con `media_access_denied`; el subtitulado vuelve a `waiting` y obtiene un permiso nuevo, hasta `MEDIA_GRANT_RENEWALS` veces (2) |
| La transcripción falla | El subtitulado falla con `transcription_<code>` |
| Un idioma no se puede traducir | Solo falla su pista; las demás continúan |
| Un resultado llega dos veces o desordenado | Cada mensaje se aplica una sola vez a través de la bandeja de entrada, y cada parte una sola vez por su índice; se llega al mismo estado en cualquier orden |
| Llega un resultado para un subtitulado que ya ha avanzado | Se ignora |
| Un worker muere | Sus trabajos siguen reservados hasta que caduca su *reserva* (cinco minutos con los ajustes predeterminados); entonces los toma otro worker, y la ejecución perdida cuenta como intento, así que un trabajo que tumba una y otra vez a su worker falla al llegar a `WORKER_MAX_ATTEMPTS`. Un resultado tardío del worker muerto se descarta: solo puede escribirlo el worker que tiene la reserva |
| Un subtitulado espera demasiado | Sus trabajos esperan las veces que haga falta; al vencer el plazo de su etapa se reenvía una vez la orden y después falla con `<etapa>_timeout` |
| Se detiene un worker | Da diez segundos a los trabajos en curso para terminar y devuelve el resto a la cola |
| Dos pistas terminan en el mismo instante | La fila del subtitulado se bloquea antes de cerrarlo, así que exactamente una de las dos lo cierra |
| El bus de mensajes no está disponible | Los eventos y las órdenes esperan en la bandeja de salida; los mensajes para este servicio esperan en el broker de mensajes. No se pierde nada |
| La API se reinicia | Los subtitulados ya están guardados; no se pierde nada |

> [!NOTE]
> Cuando a los otros servicios se llega solo por el bus y se pierde una respuesta, al vencer el plazo de la etapa se reenvía una vez la orden y después el subtitulado falla con `<etapa>_timeout`. `SERVICES_TRANSPORT=both` además consulta su API pasado `POLL_FALLBACK_MS`; véase [Transportes](page:concepts/transports).

## Qué guarda el servicio y durante cuánto tiempo

| Dato | Se conserva hasta |
|---|---|
| Las partes de un resultado | Que se une el resultado o termina el subtitulado |
| El contenido de una traducción | Que se guarda en el gestor de archivos, se conserva, falla o se cancela |
| El contenido del original | Que todos los idiomas terminan sin fallo; mientras uno está fallido se conserva, para un reintento, hasta que se elimina el subtitulado |
| El subtitulado, sus idiomas y su historial | `RETENTION_REQUEST_DAYS` después de terminar (30 días) |
| Trabajos, llamadas a otros servicios, auditoría, mensajes, métricas | Su propia variable `RETENTION_*`; véase [Operación](page:guides/operations) |
