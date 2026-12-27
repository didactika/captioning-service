---
title: El recorrido de un subtitulado
summary: Cada paso desde un medio nuevo hasta sus pistas guardadas, qué hacen el gestor de archivos, el servicio de transcripción y el servicio de traducción, cómo llega el audio a la transcripción, qué se guarda por el camino y qué ocurre cuando un paso falla o un servicio no está disponible.
order: 20
---

Un subtitulado une tres servicios que no saben nada unos de otros. Esta página sigue un subtitulado a través de ellos, paso a paso: qué pide este servicio, qué hace y responde cada uno de los otros, y qué guarda este servicio mientras tanto. [Cómo funciona](page:concepts/how-it-works) recorre el mismo camino desde el lado de los estados y los trabajos de este servicio.

Los tres servicios están documentados en este portal: el servicio gestor de archivos, el servicio de transcripción y el servicio de traducción. Cómo se llega a cada uno, por el bus o a través de su API, lo fijan dos variables que se explican en [Transportes](page:concepts/transports): `FILE_MANAGER_TRANSPORT` para el gestor de archivos y `SERVICES_TRANSPORT` para los otros dos.

## Los pasos de un vistazo

| Paso | Este servicio | El otro servicio | Estado del subtitulado |
|---|---|---|---|
| 1. Hay un medio disponible | Guarda un subtitulado y pone en cola su inicio | El gestor de archivos publica `file_available`, o alguien lo pide a través de la API o de la orden `caption_file` | `waiting` |
| 2. Permiso de lectura | Pide un permiso de lectura del audio: antes de la transcripción, o cuando el servicio de transcripción pide el medio (lo predeterminado por el bus) | El gestor de archivos crea una dirección que lee la variante más ligera con audio durante `MEDIA_GRANT_SECONDS` | `waiting`, o `transcription_requested` cuando se entrega a petición |
| 3. Transcripción | Envía la solicitud al servicio de transcripción, con esa dirección o sin ella (a petición) | El servicio de transcripción la pone en cola, lee el audio y escribe la voz como segmentos | `transcription_requested`, después `transcribing`, después `transcribed` |
| 4. Pista original | Escribe la transcripción como WebVTT y la guarda | El gestor de archivos guarda el subtítulo `es-auto` (para una voz en español) | `translation_requested`, o `publishing` cuando no hay nada que traducir |
| 5. Traducción | Envía los segmentos para cada uno de los demás idiomas de destino | El servicio de traducción los pone en cola y los traduce, y conserva sus tiempos | `translation_requested`, después `translating` |
| 6. Pistas traducidas | Escribe cada idioma como WebVTT y lo guarda | El gestor de archivos guarda `en-auto`, `pt-auto`… | `translating`, después `publishing` cuando todos los textos están listos |
| 7. Final | Cierra el subtitulado cuando han terminado todos los idiomas | Nada | `completed` (al menos un idioma guardado o conservado), `failed` (ninguno) |
| 8. Reintento (opcional) | Vuelve a pedir un idioma fallido, traduciéndolo de nuevo o guardándolo de nuevo | El servicio de traducción o el gestor de archivos, como en los pasos 5 y 6 | De nuevo `translation_requested` o `publishing`, y después otra vez `completed` o `failed` |

Cuando el servicio de transcripción indica tramos que dejó fuera de la transcripción, o el servicio de traducción segmentos que dejó sin traducir, las pistas afectadas quedan retenidas en lugar de guardarse en los pasos 4 y 6, y cuando todos los textos están listos el subtitulado espera en `needs_review`, sin plazo, hasta que una persona lo aprueba, lo devuelve al paso 3 o lo rechaza; véase [Revisar un subtitulado](page:guides/review-a-captioning).

Además de su estado, un subtitulado dice qué espera en `waiting_on` y hasta cuándo en `deadline_at`; véase [Plazos](#plazos) más abajo.

## 1. Hay un medio disponible

El gestor de archivos publica `file_available` cuando se ha subido un archivo y sus variantes están listas. El evento lleva el archivo (su `uuid`, su biblioteca, su nombre y su tipo de medio) y sus variantes, cada una con `has_audio`, `has_video` y su tamaño.

Con `AUTO_CAPTION=true`, el `subscriber` inicia un subtitulado cuando el tipo de medio empieza por uno de `CAPTION_MEDIA_TYPES` (`video/` y `audio/` por defecto), al menos una variante tiene audio y el archivo no tiene ningún subtitulado en curso. No elige ninguna variante: el gestor de archivos escoge la más ligera con audio cuando se pide el permiso, así que este servicio nunca necesita conocer el proveedor. No se pide ningún idioma: el servicio de transcripción detecta el idioma de la voz. El subtitulado recibe los idiomas de `DEFAULT_TARGET_LANGUAGES`, como máximo los primeros `MAX_TARGETS`.

Un subtitulado pedido a través de `POST /v1/captionings` o de la orden `caption_file` indica solo el `uuid` del archivo; la variante se elige en el paso siguiente. Todavía no se pide nada al gestor de archivos, pero se rechaza un archivo que ya tiene un subtitulado en curso: la API responde `409 captioning_in_progress`, y una orden termina en `captioning_failed` con `request_captioning_in_progress`, sin iniciarse. La base de datos también protege la regla, con un índice único sobre el archivo de los subtitulados en curso, de modo que dos peticiones en el mismo instante no pueden iniciarse las dos.

Este servicio guarda: el subtitulado, en `waiting`, con el archivo, el idioma pedido y los idiomas de destino.

Antes de enviar nada, su inicio comprueba que el archivo esté disponible. El estado de cada archivo se refleja desde los eventos del gestor de archivos (`file_created`, `file_imported`, `file_available`, `file_failed`, `file_expired`, `file_deleted`), ordenados por `fired_at`; por su API, en cambio, se lee el archivo, y lo leído sirve solo a ese subtitulado: el espejo se alimenta solo de los eventos. Mientras el contenido no ha llegado (`pending_upload`) o el proveedor lo prepara (`processing`), el subtitulado espera (`waiting_on: file_manager.file`) y vuelve a mirar cada treinta segundos, hasta su plazo. Un archivo que falló, caducó o se borró lo hace fallar con `file_manager_file_failed`, `file_manager_file_expired` o `file_manager_file_deleted`, y un archivo que falla o caduca después hace fallar todos sus subtitulados en curso. Un archivo que el espejo no conoce puede empezar.

## 2. Permiso de lectura: cómo llega el audio a la transcripción

El servicio de subtitulado nunca lee, copia ni reenvía los medios. Entrega al servicio de transcripción una dirección, un *permiso de lectura*, que el gestor de archivos crea para una variante de un archivo y que solo funciona hasta que caduca. El permiso se crea solo cuando hace falta, nunca cuando se guarda el subtitulado: a petición, cuando el servicio de transcripción pide el medio; si no, justo antes de pedir la transcripción.

El `worker` pide la transcripción enseguida, tenga los subtitulados que tenga ya el servicio de transcripción: ese servicio lleva la cola, con las solicitudes de su API por delante de las órdenes. Por el bus el medio se entrega cuando se pide (`media_requested` y después `provide_media` con un permiso de lectura de una hora). Las dos secciones siguientes describen cómo se obtiene el permiso.

### Con `FILE_MANAGER_TRANSPORT=bus` (el valor predeterminado)

1. El `worker` envía la orden `issue_read_grant` al gestor de archivos, con el archivo, la variante y `expires_in_seconds` fijado en `MEDIA_GRANT_SECONDS` (3600, una hora, por defecto). La variante es siempre `audio`, lo que permite al gestor de archivos elegir su variante más ligera con audio, en el primer permiso y en cada renovación: la clave que nombra un permiso es del proveedor del gestor de archivos y nunca se pide. La orden lleva `requester: "captioning"` (el `EVENT_NAMESPACE` de este servicio) y, en `request.reference`, el `uuid` del subtitulado.
2. El gestor de archivos responde con el evento `read_grant_issued`, cuyo `grant.url` es la dirección y cuyo `grant.rendition` es la variante que lee. Cuando el gestor de archivos tiene la clave pública de este servicio, `grant.url` viaja sellado, de modo que solo este servicio puede leerlo; todos los servicios suscritos a `read_grant_issued` ven el evento.
3. El `subscriber` solo toma las respuestas cuyo `requester` es su propio `EVENT_NAMESPACE`; las respuestas a otros servicios se ignoran. Asocia la respuesta al subtitulado mediante `request.reference` y, si el subtitulado sigue en `waiting`, vuelve a poner en cola el inicio con el permiso. Esa segunda ejecución envía la transcripción.

Si el gestor de archivos responde `read_grant_refused`:

- con `no_audio`, el subtitulado falla con `file_manager_no_audio`;
- con un rechazo que marca como reintentable (`retries_exhausted`), el permiso se vuelve a pedir un minuto después, hasta `MEDIA_GRANT_RENEWALS` veces; una orden de un archivo cuyo contenido no ha llegado no se rechaza, dice su contrato: espera;
- con cualquier otro rechazo, el subtitulado falla con `file_manager_<reason_code>`.

No hace falta ninguna dirección ni ninguna clave del gestor de archivos, salvo que los permisos se revoquen a través de su API (véase [Transportes](page:concepts/transports)).

### Con `FILE_MANAGER_TRANSPORT=api`

1. Cuando todavía no se conoce la biblioteca del archivo, el `worker` la lee con `GET /v1/files/{uuid}`.
2. Pide el permiso con `POST /v1/files/{uuid}/grants`, indicando `rendition: audio` y `expires_in_seconds` (`MEDIA_GRANT_SECONDS`), y toma la `url` de la respuesta. El gestor de archivos elige la variante más ligera con audio y la nombra en su respuesta, que el subtitulado solo guarda para su traza: cada permiso siguiente vuelve a pedir `audio`. Un archivo sin audio (`422 no_audio`) hace fallar el subtitulado con `file_manager_no_audio`.

Ambas llamadas usan la clave de `FILE_MANAGER_KEY_FILE`, que necesita los ámbitos `files:read` y `grants:create` del gestor de archivos.

### Qué es la dirección y quién la lee

La dirección de un permiso pertenece al gestor de archivos. Cuando el servicio de transcripción la consulta, el gestor de archivos responde redirigiéndolo al proveedor de almacenamiento donde se guarda el contenido, y el servicio de transcripción lee el contenido desde allí. Al servicio de transcripción solo se le da esa dirección, en `media.url` de `transcribe_media` o de `provide_media` (o de su solicitud a través de la API), y solo lee el audio de la variante que indica el permiso.

El servicio de transcripción comprueba cada dirección que recibe con su propia lista de hosts de medios permitidos. Esa lista debe incluir el host del gestor de archivos y el host del proveedor de almacenamiento al que redirige el gestor de archivos; de lo contrario, el servicio de transcripción rechaza la dirección.

En el bus, `media.url` va sellado para el servicio de transcripción cuando este servicio tiene su clave pública en `EVENT_RECIPIENT_KEYS_FILE`; véase [Seguridad](page:concepts/security).

### Cuando la dirección deja de funcionar

Si el permiso caduca o deja de funcionar antes de que el servicio de transcripción haya leído el audio, la transcripción falla con `media_access_denied`. El subtitulado vuelve entonces a `waiting`, olvida esa transcripción y obtiene un permiso nuevo, y se pide una transcripción nueva con un `request.uuid` nuevo. Esto ocurre hasta `MEDIA_GRANT_RENEWALS` veces (2 por defecto, así que se piden como máximo tres transcripciones); a partir de ahí, el subtitulado falla con `transcription_media_access_denied`. Los reintentos tras un `read_grant_refused` reintentable cuentan para el mismo límite.

## 3. Transcripción

El `worker` envía al servicio de transcripción una solicitud con un `request.uuid` propio, derivado del subtitulado y del número de renovaciones de su permiso (un UUID versión 5) y guardado antes de enviarse, de modo que un trabajo que se repite, o una llamada cuya respuesta se perdió, envía el mismo y el servicio de transcripción no crea una segunda transcripción, el `uuid` del subtitulado como `reference`, la prioridad del subtitulado, la dirección en `media.url` y `options.languages`: el idioma de la voz cuando se conoce, o una lista vacía para que se detecte.

- Con `SERVICES_TRANSPORT=bus`, como la orden `transcribe_media`.
- Con `api`, como `POST /v1/transcriptions`, con la clave de `TRANSCRIPTION_KEY_FILE`.
- Con `both`, como la orden, con la API como alternativa.

El subtitulado pasa a `transcription_requested` (`waiting_on: transcription.queue`) y guarda el `request.uuid` que envió como `transcription.uuid`, de modo que el trabajo puede seguirse en el servicio de transcripción. Pasa a `transcribing` con `transcription_started`, o cuando la consulta periódica la encuentra en marcha; cuando el servicio de transcripción pide el medio (`media_requested`), espera en `transcription.media` hasta que se le entrega. Una cancelación mientras la llamada está en camino no se pierde: la solicitud se cancela en cuanto la llamada vuelve.

El servicio de transcripción responde con:

| Respuesta | Qué hace este servicio |
|---|---|
| `language_detected` | Anota el idioma de la voz en `language` |
| `transcription_completed`, en una o varias partes ordenadas | Guarda cada parte; cuando han llegado todas, las une en orden y comprueba su huella |
| `transcription_failed` | Renueva el permiso ante `media_access_denied`, como se ha descrito; en otro caso, hace fallar el subtitulado con `transcription_<code>` |
| `transcription_canceled` | Nada cuando lo pidió este servicio (el subtitulado ya terminó); en otro caso, hace fallar el subtitulado con `transcription_canceled` |

Con `api`, el `worker` lee la misma información mediante consulta periódica: `GET /v1/transcriptions/{uuid}` cada `POLL_INTERVAL_MS` mientras la transcripción es reciente, y cada décima parte de su edad cuando es más antigua, hasta `POLL_MAX_INTERVAL_MS`; después, `GET /v1/transcriptions/{uuid}/result` cuando está `completed`, cuya huella (`sha256`) se comprueba. Una transcripción que se encuentra en `canceled` hace fallar el subtitulado con `transcription_canceled`.

Mientras se guarda cada parte y se cuentan las partes, la fila del subtitulado está bloqueada, de modo que partes entregadas en el mismo instante nunca ven cada una que falta otra; aun así, el barrido del `worker` hace avanzar cualquier subtitulado cuyas partes estén completas y cuyo estado no se haya movido.

Este servicio guarda: las partes de la transcripción, hasta que se unen.

## 4. Pista original

Cuando la transcripción está completa:

- primero se busca el subtítulo que una persona escribió en el idioma de la voz (`EXISTING_MANUAL_CAPTIONS=use`): si existe, es el texto desde el que se traducen los demás idiomas y la pista original termina `kept`;
- en otro caso, si la transcripción no tiene ningún segmento, el medio no contiene voz: el subtitulado termina en `completed`, sin pistas y con `language: null`;
- en otro caso, el idioma de la voz es, por este orden, el que figura en la transcripción, el detectado, el pedido o `und` cuando no se conoce ninguno. La transcripción pasa a ser la pista original en ese idioma, escrita como WebVTT, y se pone en cola su publicación.

Este servicio guarda: el registro de cada idioma del subtitulado, cada uno con su uuid (derivado del subtitulado y del idioma), su estado y su historial; y el WebVTT del original, su huella y el modelo que indicó el servicio de transcripción. El texto del original se conserva después de guardarse mientras un idioma fallido pueda necesitarlo para traducirse de nuevo (véase [8. Reintento](#8-reintento)).

## 5. Traducción

Los idiomas de destino son los del subtitulado menos el idioma de la voz, que ya tiene su pista original. Cuando no queda ninguno, el subtitulado pasa a `publishing` hasta que se guarda su pista original.

En otro caso, el `worker` envía enseguida al servicio de traducción una solicitud con un `request.uuid` derivado del subtitulado y guardado antes de enviarse, el `uuid` del subtitulado como `reference`, el idioma de la voz como origen y los demás idiomas de destino; el subtitulado pasa a `translation_requested`, y a `translating` con `translation_started`.

- con `bus`, como la orden `translate_content`;
- con `api`, como `POST /v1/translations`, con la clave de `TRANSLATION_KEY_FILE`;
- con `both`, como la orden, con la API como alternativa.

El subtitulado guarda `translation.uuid`, y cada idioma traducido queda `pending` con ese `request.uuid` como su propio `translation.uuid`.

El servicio de traducción responde por idioma:

| Respuesta | Qué hace este servicio |
|---|---|
| `translation_completed` para un idioma, en una o varias partes ordenadas | Guarda cada parte; cuando han llegado todas, las une, comprueba su huella y escribe la pista |
| `translation_failed` con `target_language` | Hace fallar ese idioma con `translation_<code>` y publica `caption_failed` |
| `translation_failed` sin `target_language` | Hace fallar todas las pistas traducidas aún pendientes |
| `translation_request_completed` | Hace fallar las pistas de los idiomas que indica como fallidos, y con `translation_not_reported` las de los idiomas que no nombra; los idiomas hechos esperan a sus resultados, que pueden estar todavía en camino |
| `translation_canceled` | Nada cuando lo pidió este servicio; en otro caso, hace fallar las pistas traducidas abiertas con `translation_canceled` |

Cuando ninguna pista espera ya su texto, el subtitulado pasa a `publishing` y espera los guardados.

Con `api`, el `worker` consulta periódicamente `GET /v1/translations/{uuid}`, cada `POLL_INTERVAL_MS` y con menos frecuencia a medida que la traducción envejece, pasa el subtitulado a `translating` cuando está en marcha, y lee el resultado de cada idioma con `GET /v1/translations/{uuid}/targets/{language}/result` en cuanto está hecho.

## 6. Guardado de las pistas

Cada pista la guarda su propio trabajo, en cuanto está lista. La clave y la etiqueta del subtítulo proceden de `CAPTION_KEY_TEMPLATE` y `CAPTION_LABEL_TEMPLATE` (`en-auto` y `English (auto)` para el inglés, de forma predeterminada). El gestor de archivos solo la guarda si el archivo no tiene ningún subtítulo con esa clave, o si el que hay se generó automáticamente y no ha cambiado; un subtítulo puesto por una persona nunca se sustituye.

### Con `FILE_MANAGER_TRANSPORT=bus`

El `worker` envía la orden `store_attachment` con el subtítulo (tipo `caption`, clave, etiqueta, idioma, `origin: "generated"`, `media_type: "text/vtt"` y el contenido WebVTT) y `replace: "generated_only"`. Su `request.reference` es `<captioning uuid>:<language>`. El gestor de archivos responde:

| Respuesta | Pista |
|---|---|
| `attachment_stored` | `stored` |
| `attachment_refused` con `manual_exists` | `kept`: el subtítulo de una persona se mantiene |
| `attachment_refused` con `file_not_found` | Todo el subtitulado falla con `publication_file_not_found` |
| `attachment_refused` no reintentable (`invalid_attachment`, `superseded`, `exists`, `invalid_order`) | La pista falla con `publication_<reason_code>`: la misma orden se volvería a rechazar |
| `attachment_refused` reintentable (`retries_exhausted`) | La orden se vuelve a enviar tras una espera creciente (30 segundos, y el doble cada vez), como a través de la API; tras cinco rechazos la pista falla con `publication_retries_exhausted` |

La pista está en `storing` (`waiting_on: file_manager.store`) hasta que llega la respuesta. La orden se escribe solo mientras el subtitulado está en curso, en la transacción que lo comprueba.

### Con `FILE_MANAGER_TRANSPORT=api`

El `worker` lee el subtítulo con esa clave (`GET /v1/files/{uuid}/attachments/caption/{key}`). Si existe y su origen es `manual`, la pista termina en `kept` y no se escribe nada. En otro caso, escribe el subtítulo con `PUT` en la misma dirección, con `If-None-Match: *` cuando no existía ninguno o con `If-Match` y la versión que leyó cuando existía uno generado. Si el subtítulo cambió entre la lectura y la escritura, el gestor de archivos rechaza la escritura y el trabajo vuelve a intentarlo, leyendo de nuevo; si mientras tanto una persona puso allí un subtítulo, la pista termina en `kept`. La clave necesita el ámbito `attachments:write` del gestor de archivos.

Una vez guardada o conservada, el contenido de una traducción se olvida y se publica `caption_published`, con el uuid del idioma. Un idioma que falla publica `caption_failed` con su fallo.

## 7. Final

Cuando termina el último idioma, el subtitulado se cierra: `completed` cuando al menos un idioma está `stored` o `kept`, pase lo que pase con los demás, con el número de los que fallaron en el último paso de su historial (`1 of 3 languages failed`); `failed` cuando ninguno lo está, con el motivo de su idioma más fuerte (el del original cuando falló por sí mismo, si no el de la primera traducción fallida). Cada idioma mantiene su propio resultado: `captioning_completed` los enumera todos, con su uuid, su estado y, cuando falló, su motivo. El texto del original se olvida salvo que haya fallado algún idioma.

## 8. Reintento

Un idioma fallido se vuelve a pedir con `POST /v1/captionings/{uuid}/languages/{language}/retry` (véase [Reintentar un idioma](page:guides/retry-a-language)):

- Una traducción se traduce de nuevo a partir del texto del original, conservado para ello: un trabajo `RETRANSLATION` envía una solicitud propia, con un `request.uuid` nuevo derivado del subtitulado, del idioma y de su intento, y con ese único idioma como destino. Sus respuestas solo cambian ese idioma.
- El original se guarda de nuevo, cuando falló su guardado.
- Un subtitulado que había terminado vuelve a `translation_requested` o a `publishing`, con el motivo en su historial, y se cierra de nuevo según las mismas reglas cuando terminan sus idiomas, con un `captioning_completed` o un `captioning_failed` nuevo.

Un subtitulado cuya transcripción falló no tiene texto desde el que reintentar: se vuelve a pedir entero. Se borran las partes de resultados que aún se conservaban, y se revocan los permisos de lectura del subtitulado a través de la API del gestor de archivos cuando `FILE_MANAGER_URL` está definida.

## Cuando un servicio no está disponible

| Servicio no disponible | Qué ocurre |
|---|---|
| El gestor de archivos, accesible por el bus | Las órdenes esperan en el broker de mensajes hasta que las lee; los subtitulados esperan en `waiting` a su permiso, o las pistas en `storing` a su respuesta, hasta el plazo de la etapa |
| El gestor de archivos, accesible a través de su API | Cada llamada que falla gasta un intento de su trabajo y se vuelve a intentar tras una espera creciente; tras `WORKER_MAX_ATTEMPTS`, el subtitulado falla con `file_manager_unavailable`, o solo la pista cuando se estaba guardando una |
| El servicio de transcripción o de traducción, accesible por el bus | Las órdenes esperan en el broker de mensajes; los subtitulados se quedan en su etapa hasta que llega la respuesta, o hasta su plazo |
| Cualquiera de ellos rechaza la clave de este servicio (`401`, `403`) | El trabajo espera un minuto y vuelve a intentarlo, sin gastar un intento; los operadores reciben `notification_generated` con `service_access_denied`, como mucho cada quince minutos; el plazo de la etapa termina el subtitulado si nadie corrige la clave |
| El servicio de transcripción o de traducción, accesible a través de su API | La llamada para pedir el trabajo, o la consulta periódica, gasta intentos y se vuelve a intentar; tras el último, el subtitulado falla con `transcription_unavailable` o `translation_unavailable` |
| Cualquiera de ellos ocupado (`408`, `425`, `429`, `503`) | El trabajo espera de 5 a 7.5 segundos y vuelve a intentarlo, sin gastar un intento |
| El bus de mensajes | Los eventos y las órdenes de este servicio esperan en su bandeja de salida; lo que envían los demás espera en sus bandejas de salida. No se pierde nada |
| Este servicio | Todo está en su base de datos y en el broker de mensajes; cuando vuelve, continúa donde estaba. Un mensaje que no pudo guardar tras `ORDER_MAX_ATTEMPTS` (por ejemplo, con su base de datos caída) está en su cola de mensajes fallidos: devuélvalo con `node dist/main.replay.js` (véase [Operación](page:guides/operations)) |

## Plazos

Cada etapa de un subtitulado puede pasar un tiempo propio sin avanzar: `TIMEOUT_<ESTADO>_SECONDS`, generoso para las colas de los servicios de transcripción y de traducción (tres días hasta que empiezan, doce horas mientras trabajan) y de seis horas para las demás etapas. El tiempo cuenta desde el último avance: cada cambio de estado y cada mensaje de los otros servicios sobre el subtitulado (`media_requested`, `transcription_started`, `language_detected`, una parte de un resultado, `translation_started`, una respuesta del gestor de archivos) lo vuelve a empezar, con el reloj de la base de datos, en `deadline_at`.

El `worker` busca los subtitulados con el plazo vencido cada `SWEEP_INTERVAL_MS`. La primera vez, vuelve a enviar la orden de la etapa, la misma orden con el mismo `request.uuid`, que el otro servicio toma una sola vez; a través de la API, vuelve a poner en cola la consulta de la etapa. La segunda vez, la etapa falla con `<etapa>_timeout`: antes de la traducción, falla el subtitulado; en la traducción, fallan sus idiomas traducidos abiertos y sigue con lo que tiene; en `publishing`, fallan sus idiomas abiertos y se cierra con lo que se guardó. Después, un idioma fallido se puede reintentar.

Una orden que el publicador no puede entregar porque ninguna cola está enlazada a su clave de enrutamiento se intenta cada `OUTBOX_ORDER_RETRY_MS` hasta `OUTBOX_ORDER_MAX_ATTEMPTS` veces; después, su etapa falla con `<etapa>_order_undelivered`.

Cada subtitulado se envía enseguida: las colas son las de los servicios de transcripción y de traducción, que trabajan tan deprisa como permiten sus motores y ponen primero las solicitudes de su propia API. `history` guarda cada estado por el que pasó el subtitulado, con su hora.

## Cancelación

Un subtitulado cancelado, o cuyo archivo ha borrado el gestor de archivos (`file_deleted`), avisa al servicio que trabaja en él: al servicio de transcripción mientras se transcribe y al servicio de traducción mientras se traduce. Con órdenes en el bus, envía `cancel_transcription` o `cancel_translation`; con `SERVICES_TRANSPORT=api`, un trabajo `REMOTE_CANCELLATION` llama a `DELETE /v1/transcriptions/{uuid}` o a `DELETE /v1/translations/{uuid}`. Una llamada a través de su API que estaba en camino cuando se canceló el subtitulado se cancela en cuanto vuelve. Los permisos de lectura del subtitulado se revocan: con la orden `revoke_read_grant` cuando al gestor de archivos se llega por el bus y `FILE_MANAGER_REVOKES_BY_BUS` es `true`; si no, a través de su API cuando `FILE_MANAGER_URL` está definida. Un `REMOTE_CANCELLATION` que falla espera más en cada ronda, hasta doce horas, y tras la última los operadores reciben `notification_generated` con `remote_cancel_undelivered`. Cada idioma que no había terminado se cancela, con `caption_canceled`. Lo que los otros servicios todavía produzcan para él se descarta cuando llega, salvo un subtítulo que el gestor de archivos guardó entretanto: el adjunto existe, así que el idioma se registra como `stored` y `caption_published` lo indica con `after_end`. Véase [Cancelar un subtitulado](page:guides/cancel-a-captioning).
