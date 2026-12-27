---
title: Resolución de problemas
summary: De un síntoma a su causa y a lo que hay que hacer, para la API, el arranque de los procesos, los subtitulados que no avanzan o fallan, las pistas, el subtitulado automático y los mensajes del bus.
order: 100
---

Busque el síntoma en la tabla y lea después la sección que indica. Los códigos se explican en [Errores](page:reference/errors); los registros y la cola, en [Operación](page:guides/operations).

| Síntoma | Causa más probable | Sección |
|---|---|---|
| Un proceso se detiene justo después de arrancar | Falta una variable o es incorrecta, o falta un archivo de claves | Arranque |
| `401` en todas las llamadas | La clave es incorrecta, se ha revocado, ha caducado o no se leyó el archivo de claves | API |
| Los subtitulados se quedan en `waiting` | No hay `worker`, el archivo todavía no está disponible o no llega el permiso de lectura pedido durante la espera | Atascado en `waiting` |
| Los subtitulados se quedan en `transcribing` | El servicio de transcripción va lento, no recibió la orden, no puede leer la dirección o sus eventos no llegan | Atascado en `transcribing` |
| Los subtitulados se quedan en `translating` con pistas `pending` o `ready` | El servicio de traducción o el gestor de archivos no responden, o sus eventos no llegan | Atascado en `translating` |
| Los subtitulados se quedan en `needs_review` | La transcripción o una traducción indicaron algo que revisar, y nadie ha decidido todavía | Revisión |
| Los subtitulados fallan | Véase `failure.reason_code` | Fallos |
| Una pista está `kept` en lugar de `stored` | Un subtítulo de una persona tenía esa clave | Pistas |
| Los archivos nuevos no se subtitulan | Subtitulado automático desactivado, `subscriber` no vinculado o el archivo no se toma | Subtitulado automático |
| Los mensajes se rechazan o se ignoran | Firmas, campos sellados o esquemas | Mensajes |

## Arranque

Un proceso que no puede usar su entorno se detiene de inmediato e indica todos los problemas:

```text
The worker environment is not usable:
  FILE_MANAGER_TRANSPORT=api needs FILE_MANAGER_URL
```

| Mensaje | Causa | Qué hacer |
|---|---|---|
| `set AUTH_KEYS_FILE, AUTH_JWT_ISSUER or both: nobody could call the API` | La API no tiene forma de comprobar una credencial | Configure al menos una |
| `AUTH_JWT_AUDIENCE is required with AUTH_JWT_ISSUER`, `AUTH_JWT_JWKS_URL or AUTH_JWT_PUBLIC_KEY_FILE is required with AUTH_JWT_ISSUER` | Tokens configurados a medias | Complételos |
| `PUBLIC_BASE_URL: …` | Falta o no es una dirección `http(s)` | Configure la dirección a través de la que se llega a la API |
| `CAPTION_KEY_TEMPLATE must contain {language}…` | La plantilla daría a todos los idiomas la misma clave | Incluya `{language}` en ella |
| `CAPTION_KEY_TEMPLATE must give keys of letters, digits, _ . : -…` | La plantilla da claves que el gestor de archivos no acepta, por ejemplo con `{language_name}` o con espacios | Use solo `{language}` y esos caracteres |
| `FILE_MANAGER_TRANSPORT=api needs FILE_MANAGER_URL` | El gestor de archivos a través de su API sin su dirección | Configúrela, o use `bus` |
| `EVENT_SIGNATURE_CHECK needs EVENT_TRUSTED_KEYS_FILE`, `EVENT_ENCRYPTION_CHECK needs EVENT_ENCRYPTION_KEY_FILE` | Una comprobación sin sus claves | Configure el archivo, o la comprobación en `off` |
| `EVENT_… (<file>) could not be read: …` | Falta un archivo de claves de mensajes o está mal formado | Compruebe la ruta y el contenido: claves PEM, o `{"keys": [...]}` |
| `SERVICES_TRANSPORT=api needs TRANSCRIPTION_URL`, `… needs TRANSLATION_URL` (también con `both`) | Un transporte por API sin la dirección de su servicio | Configure la dirección, o use `bus` |
| `EVENTS_ENABLED=false stops every order on the bus: …` | Los eventos están desactivados mientras un transporte sigue usando órdenes | Active los eventos, o configure `SERVICES_TRANSPORT=api` y `FILE_MANAGER_TRANSPORT=api` |
| `ENOENT … file-manager-key` (o transcription, translation) en el `worker` | Un `*_KEY_FILE` que se lee apunta a un archivo que no existe. Las claves de transcripción y de traducción se leen cuando `SERVICES_TRANSPORT` usa sus API; la del gestor de archivos, siempre que `FILE_MANAGER_URL` tiene valor | Cree el archivo, o corrija la ruta |
| `FILE_MANAGER_REVOKES_BY_BUS needs FILE_MANAGER_TRANSPORT=bus: …` | La revocación por órdenes está activada mientras se llega al gestor de archivos por su API | Desactívela, o configure `FILE_MANAGER_TRANSPORT=bus` |
| `DATABASE_URL: must be a PostgreSQL address` | La dirección no empieza por `postgres://` ni por `postgresql://` | Corríjala |
| `RABBITMQ_URL: must be an amqp:// or amqps:// address` | El `subscriber` o el `publisher` no tienen broker de mensajes | Configúrelo, o no los ejecute |

## API

| Respuesta | Causa | Qué hacer |
|---|---|---|
| `401 unauthorized` para una clave que funcionaba | Se retiró, se desactivó o caducó, o su archivo se sustituyó por uno que no puede leerse y la API mantuvo las claves anteriores | Busque `Loaded N service keys` o `The keys file could not be read` en el registro de la API |
| `401` para un token | Emisor, audiencia, algoritmo o clave incorrectos; caducado; sin `sub` | Compare el token con las variables `AUTH_JWT_*` |
| `403 insufficient_scope` | A la credencial le falta el ámbito que indica `detail` | Use otra credencial |
| `404 not_found` para un subtitulado que existe | Pertenece a otro solicitante: una orden (`order`), un archivo nuevo (`file-manager`) u otra clave | Use una clave con `captionings:read_all` |
| `409 request_uuid_taken` | Otro solicitante usó ese `request.uuid`, o era de un subtitulado que borró la retención | Use otro uuid |
| `409 captioning_in_progress` | El archivo ya tiene un subtitulado en curso (de `waiting` a `publishing`, o `needs_review`) | Espere a que termine o cancélelo |
| `409 auto_captions_exist` | `EXISTING_AUTO_CAPTIONS=keep` y el archivo tiene subtítulos automáticos guardados por este servicio | Envíe `"force": true` |
| `422 too_many_languages` | Más de `MAX_TARGETS` idiomas, contando `DEFAULT_TARGET_LANGUAGES` cuando no se indicó ninguno | Pida menos, o compruebe `DEFAULT_TARGET_LANGUAGES` |
| `429 rate_limited` | Más de `RATE_LIMIT_PER_MINUTE` llamadas en un minuto | Reduzca el ritmo; detrás de un proxy, compruebe `TRUST_PROXY` para que los clientes no se cuenten como una sola dirección |
| `503` en `/health/ready` | La API no llega a la base de datos | Compruebe `DATABASE_URL` y la base de datos |

## Atascado en `waiting`

Un subtitulado en `waiting` todavía no se ha enviado al servicio de transcripción. `transcription.uuid` es `null`. Las filas sobre el permiso de lectura se aplican aquí cuando el permiso se pide antes que la orden (`TRANSCRIPTION_MEDIA_ON_DEMAND=false`, o el servicio de transcripción a través de su API); con el medio entregado cuando se pide, las mismas causas detienen el subtitulado en `transcription_requested`.

| Causa | Cómo saberlo | Qué hacer |
|---|---|---|
| El archivo todavía no está disponible: no ha terminado su subida o su procesamiento | `waiting_on` es `file_manager.file` | Espere; el `worker` vuelve a mirar cada 30 segundos, hasta el plazo de la etapa |
| No hay ningún `worker` en marcha | `CAPTIONING_START` pendientes y ninguno en proceso | Arranque el `worker` |
| No hay ningún `publisher` en marcha, con el gestor de archivos en el bus | La bandeja de salida crece; el gestor de archivos nunca recibe `issue_read_grant` | Arranque el `publisher` (en Compose, el perfil `events`) |
| El gestor de archivos no acepta la orden | No le llega nada | Compruebe que ambos usan el mismo exchange, que `FILE_MANAGER_EVENT_NAMESPACE` es su espacio de nombres y que confía en la clave de firma de este servicio si comprueba firmas |
| La respuesta `read_grant_issued` no llega aquí | El `subscriber` no está en marcha, `FILE_MANAGER_TRANSPORT` es distinto en el `worker` y en el `subscriber`, o la respuesta indica un `requester` distinto de `EVENT_NAMESPACE` y se ignora | Ejecute el `subscriber` con la misma configuración que el `worker` |
| La respuesta se rechaza | El `subscriber` registra `Rejected the message file-manager.read_grant_issued …` | Una firma que no es de confianza, una dirección sellada que no abre ninguna clave de `EVENT_ENCRYPTION_KEY_FILE`, o una dirección en claro con `EVENT_ENCRYPTION_CHECK=require`. Corrija las claves y espere a que la orden se reenvíe al vencer el plazo, o cancele el subtitulado y pídalo de nuevo |
| El gestor de archivos lo rechazó con un motivo reintentable | El historial no muestra cambios; el siguiente intento es un minuto después, hasta `MEDIA_GRANT_RENEWALS` veces | Espere; tras el último, falla con `file_manager_<code>` |
| El gestor de archivos está ocupado o falla, a través de su API | `CAPTIONING_START` en reintento; llamadas fallidas a `file-manager` en las métricas | Corrija el gestor de archivos; el trabajo continúa por sí solo |

## Atascado en `transcribing`

`transcription.uuid` tiene valor y el estado es `transcription_requested` o `transcribing`: lea esa solicitud en el servicio de transcripción.

| Causa | Cómo saberlo | Qué hacer |
|---|---|---|
| La transcripción es larga o está en cola allí | El servicio de transcripción la muestra en cola o en curso; `transcription_requested` durante mucho tiempo indica una cola larga | Espere. Los medios largos tardan lo que tarda su transcripción; mire su cola y la capacidad de su motor |
| La orden no llegó al servicio de transcripción | No conoce el `uuid` | Compruebe el `publisher`, el exchange, `TRANSCRIPTION_EVENT_NAMESPACE` y que confía en la clave de este servicio si comprueba firmas |
| Sus eventos no llegan a este servicio | Muestra la transcripción completada o fallida | Compruebe que el `subscriber` está en marcha y que los espacios de nombres coinciden; puede que el `subscriber` los haya rechazado (véase Mensajes). Con `SERVICES_TRANSPORT=bus`, al vencer el plazo de la etapa la orden se reenvía una vez y después la etapa falla con `transcription_timeout`; con `both`, además se consulta la API |
| No puede leer la dirección | Falló con un rechazo del host o del acceso | Añada los hosts del gestor de archivos y de su proveedor de almacenamiento a su lista de hosts de medios permitidos; véase [Conectar los tres servicios](page:guides/connect-the-three-services) |
| La pista original espera a guardarse | `languages` contiene el original `ready` y ningún idioma que traducir | Véase Pistas |

## Atascado en `translating`

| Causa | Cómo saberlo | Qué hacer |
|---|---|---|
| Espera en la cola del servicio de traducción | `translation_requested` durante mucho tiempo | Es normal con una cola larga; mire la cola y la capacidad del motor del servicio de traducción |
| La traducción está en curso allí | `translation.uuid` la muestra en curso en el servicio de traducción | Espere |
| Sus eventos no llegan a este servicio | Muestra la traducción terminada | Como en la transcripción |
| Las pistas se quedan en `storing` | El gestor de archivos no ha respondido a `store_attachment` | Compruebe el gestor de archivos y sus eventos; pasado `TIMEOUT_PUBLISHING_SECONDS` el guardado se reenvía una vez, y después las pistas fallan con `publication_timeout` |
| Las pistas se quedan en `ready` | `TRACK_PUBLICATION` se está reintentando a través de la API del gestor de archivos | Compruebe el gestor de archivos y la cola |
| Subtitulados en curso durante días | Un mensaje perdido, o un servicio que dejó de responder | Lea `waiting_on` y `deadline_at`: pasado el plazo, el `worker` reenvía una vez la orden y después hace fallar la etapa con `<etapa>_timeout`. Los mensajes que fallaron en el `subscriber` están en su cola de mensajes muertos: devuélvalos con `node dist/main.replay.js` |

## Revisión

| Síntoma | Causa | Qué hacer |
|---|---|---|
| Se queda en `needs_review` días | Nada lo da por perdido: espera a una persona | Lístelos con `GET /v1/captionings?status=needs_review`, lea `review` y apruébelos, transcríbalos de nuevo o rechácelos con una clave con `captionings:review`. Véase [Revisar un subtitulado](page:guides/review-a-captioning) |
| `409 not_in_review` | El subtitulado no está en `needs_review`, u otra decisión lo movió antes | Vuelva a leerlo |
| `403 insufficient_scope` en una decisión | A la clave le falta `captionings:review` | Use una clave que lo tenga |

## Fallos

| `reason_code` | Causa | Qué hacer |
|---|---|---|
| `file_manager_no_audio` | Ninguna variante del archivo tiene audio | No hay nada que subtitular; compruebe el archivo en el gestor de archivos |
| `file_manager_not_found` | El archivo no existe, o se borró | Compruebe el `uuid` |
| `file_manager_rejected` | El gestor de archivos rechazó una llamada: a menudo, una clave sin `files:read`, `grants:create` o `attachments:write` | Compruebe la clave y sus ámbitos |
| `file_manager_<code>` | El gestor de archivos rechazó la orden `issue_read_grant` con ese código | Consulte su código en la documentación del servicio gestor de archivos |
| `file_manager_unavailable` | Su API no respondió tras todos los intentos | Compruebe el gestor de archivos y `FILE_MANAGER_URL` |
| `transcription_media_access_denied` | La dirección dejó de funcionar tras `MEDIA_GRANT_RENEWALS` renovaciones | Suba `MEDIA_GRANT_SECONDS` si las transcripciones esperan mucho antes de leer; compruebe los hosts permitidos del servicio de transcripción |
| `transcription_<code>` | La transcripción falló con ese código | Consulte su código en la documentación del servicio de transcripción |
| `transcription_rejected`, `transcription_unavailable`, `translation_rejected`, `translation_unavailable` | A través de su API: rechazado (a menudo, una clave o sus ámbitos) o sin respuesta | Compruebe la dirección, la clave y el servicio |
| `transcription_result_mismatch` | Las partes de la transcripción no coincidían con su huella | Pídalo de nuevo; si se repite, comuníquelo a quien opera el servicio de transcripción |
| `<etapa>_timeout` | Nada movió el subtitulado antes del plazo de su etapa, ni tras reenviar su orden | Compruebe el servicio de esa etapa y su cola; suba `TIMEOUT_<ESTADO>_SECONDS` si su cola es así de larga |
| `<etapa>_order_undelivered` | Ninguna cola tomó la orden de la etapa tras `OUTBOX_ORDER_MAX_ATTEMPTS` | Compruebe que el receptor está desplegado y suscrito |
| `publication_file_not_found` | El archivo ya no existía cuando se guardaron sus pistas | No hay nada que subtitular |
| `request_auto_captions_exist` | Una orden sin `force` con `EXISTING_AUTO_CAPTIONS=keep` | Envíe la orden con `force: true` |
| `request_captioning_in_progress` | Una orden para un archivo que ya tenía un subtitulado en curso | Espere a que termine ese, o cancélelo, y envíe de nuevo la orden con un `request.uuid` nuevo |
| `request_too_many_languages` | Una orden con más idiomas de destino que `MAX_TARGETS` | Pida menos idiomas |
| `captioning_retries_exhausted`, `captioning_internal_error` | Un trabajo siguió fallando por otro motivo, como un error de la base de datos | Busque los errores de ese trabajo en el registro del `worker` |

Cuando no se guardó ni se conservó ningún idioma, el subtitulado falla con el motivo de su idioma más fuerte, de la lista siguiente. Cuando al menos uno sí, termina en `completed` y cada idioma fallido mantiene su propio motivo.

Un idioma que falla por sí solo (publica `caption_failed` y se puede reintentar):

| `reason_code` | Causa |
|---|---|
| `translation_pair_unsupported` | El servicio de traducción no puede traducir el idioma de la voz a ese idioma |
| `translation_<code>` | La traducción a ese idioma falló con ese código |
| `translation_not_reported` | La traducción terminó sin nombrar ese idioma |
| `translation_result_mismatch` | Las partes de ese idioma no coincidían con su huella |
| `translation_timeout`, `publication_timeout` | Nada la movió antes del plazo de su etapa |
| `publication_rejected` | El gestor de archivos no aceptó el subtítulo |
| `publication_unavailable`, `publication_retries_exhausted` | Su publicación agotó sus intentos |

## Pistas

| Síntoma | Causa | Qué hacer |
|---|---|---|
| Un subtitulado está `completed` pero un idioma está `failed` | Ese idioma falló por sí solo; los demás se guardaron | Lea su `failure`, corrija la causa y reinténtelo con `POST /v1/captionings/{uuid}/languages/{language}/retry`; lístelos todos con `?language_status=failed` |
| Un reintento responde `409 language_not_retryable` | Una revisión rechazó el texto, el texto de la voz ya no se conserva, o la transcripción falló y no hay texto | Pida de nuevo el subtitulado del archivo con un `request.uuid` nuevo |
| Un reintento responde `409 captioning_in_progress` | El archivo tiene otro subtitulado en curso, al que contradiría reabrir este | Espere a que termine, o cancélelo |
| Un idioma reintentado volvió a fallar | La causa sigue ahí; `attempts` cuenta los reintentos y `history` cada fallo | Lea `failure` y la documentación del servicio de su etapa |
| `.../content` responde `404 content_not_kept` | El texto ya no se conserva: el idioma se guardó, o no falló nada | Lea el subtítulo en el gestor de archivos |
| Un consumidor sigue esperando `completed_with_failures` | Ese estado ya no se produce, y las filas antiguas pasaron a `completed` | Trate `completed` como el final, y lea el resultado de cada idioma en `languages` o en `captioning_completed` |
| Una pista está `kept` | Un subtítulo con el origen `manual` ocupa su clave en el gestor de archivos | Nada: el subtítulo de una persona nunca se sustituye. Retírelo antes en el gestor de archivos si debe estar el automático |
| Las pistas tienen nombres distintos de los esperados | Cambió `CAPTION_KEY_TEMPLATE` o `CAPTION_LABEL_TEMPLATE`; las pistas escritas antes conservan sus nombres anteriores | Retire las anteriores en el gestor de archivos si ya no se quieren |
| Una pista tiene la etiqueta `und (auto)` | El idioma de la voz era desconocido (`und`) | Indique `source_language`, o compruebe por qué la transcripción no encontró ningún idioma |
| Se sustituyó un subtítulo automático | `EXISTING_AUTO_CAPTIONS=replace`, el valor predeterminado | Use `keep` para subtitular de nuevo un archivo solo con `force` |

## Subtitulado automático

Véase [Subtitular cada medio nuevo](page:guides/caption-every-new-medium) para las condiciones. En resumen: `AUTO_CAPTION=true`, el `subscriber` vinculado a `file-manager.file_available` en el mismo exchange, un tipo de medio que empieza por un prefijo de `CAPTION_MEDIA_TYPES`, una variante con audio, ningún subtitulado en curso del archivo y, con `keep`, ningún subtítulo automático guardado antes.

## Mensajes

| Línea de registro del `subscriber` | Causa | Qué hacer |
|---|---|---|
| `Ignored the order <type> <id>: <field>: <problem>` | El mensaje no sigue su esquema, o trae algo que el servicio no puede guardar: un carácter NUL o UTF-16 roto en cualquier parte, el uuid nulo como archivo, un nombre de archivo de más de 1024 caracteres, un proveedor de más de 40 o un `external_id` de más de 255, un idioma de más de 16, una parte cuyo `index` no es menor que su `count`, un tiempo negativo | Corrija el emisor. El mensaje no se reintenta |
| `Rejected the message <type> <id>: it is not signed` | `EVENT_SIGNATURE_CHECK=require` y el mensaje no tiene firma | Haga que el emisor firme, o use `verify` mientras tanto |
| `… it is signed by an unknown key (<fingerprint>)` | La clave no está en `EVENT_TRUSTED_KEYS_FILE` | Añada la entrada del emisor y reinicie el `subscriber` |
| `… its signature by <name> does not hold` | El mensaje se cambió, o se firmó sobre otro cuerpo u otro tipo | Compruebe el emisor; véanse las reglas de firma en [Firmar y sellar los mensajes](page:guides/sign-and-seal-messages) |
| `… <name> may not sign <type>` | Los `types` de esa clave no incluyen este tipo | Añada el tipo a su entrada |
| `… a sealed field could not be opened: …` | Ninguna clave de `EVENT_ENCRYPTION_KEY_FILE` abre el campo, o se selló para otro tipo u otra ruta | Dé al gestor de archivos la clave pública actual de este servicio |
| `… fields expected sealed came in clear: grant.url` | `EVENT_ENCRYPTION_CHECK=require` y el gestor de archivos no selló la dirección | Dé al gestor de archivos la clave pública de este servicio, o use `off` mientras tanto |

Un mensaje rechazado o ignorado se confirma y nunca se reintenta; no se guarda nada de él. Si era una respuesta a este servicio, el subtitulado al que se refería se queda donde estaba hasta el plazo de su etapa: entonces la orden se reenvía una vez, y después la etapa falla con `<etapa>_timeout`. Corrija la causa, y cancele el subtitulado y pídalo de nuevo si no quiere esperar.

Los mensajes que no pudieron guardarse van a `ORDER_RETRY_QUEUE` (`captioning.inbox.retry` por defecto) y, tras `ORDER_MAX_ATTEMPTS`, a `ORDER_DEAD_LETTER_QUEUE` (`captioning.inbox.dead` por defecto); véase [Operación](page:guides/operations).
