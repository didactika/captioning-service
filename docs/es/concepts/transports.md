---
title: Transportes
summary: Cómo llega el servicio a los servicios gestor de archivos, de transcripción y de traducción, mediante órdenes y eventos en el bus, a través de sus API HTTP con consulta periódica o de ambas formas, qué necesita cada opción y cuándo usarla.
order: 30
---

Un *transporte* es la forma en que este servicio se comunica con otro servicio. Hay dos: *órdenes y eventos* en el bus de mensajes RabbitMQ, o llamadas a la API HTTP del otro servicio. Dos variables los eligen:

| Variable | Se aplica a | Valores | Valor predeterminado |
|---|---|---|---|
| `SERVICES_TRANSPORT` | Los servicios de transcripción y de traducción | `bus`, `api`, `both` | `bus` |
| `FILE_MANAGER_TRANSPORT` | El gestor de archivos | `bus`, `api` | `bus` |

Sean cuales sean los transportes, los eventos `file_available` y `file_deleted` del gestor de archivos llegan siempre por el bus, igual que las órdenes `caption_file` y `cancel_captioning` de este servicio. Solo el `worker` llama a las API de los otros servicios.

## Transcripción y traducción: `SERVICES_TRANSPORT`

### `bus`

El `worker` escribe las órdenes `transcribe_media`, `provide_media` (la dirección del medio, cuando el servicio de transcripción la pide), `translate_content`, `cancel_transcription` y `cancel_translation` en la bandeja de salida, y el `publisher` las envía por el exchange con las claves de enrutamiento `<TRANSCRIPTION_EVENT_NAMESPACE>.<name>` y `<TRANSLATION_EVENT_NAMESPACE>.<name>`. Las respuestas (`media_requested`, `transcription_started`, `language_detected`, `transcription_completed`, `transcription_failed`, `transcription_canceled`, `translation_started`, `translation_completed`, `translation_failed`, `translation_request_completed`, `translation_canceled`) llegan como eventos, que el `subscriber` guarda y convierte en trabajos.

| Necesita | No necesita |
|---|---|
| El mismo broker de mensajes y el mismo exchange que los otros dos servicios; `EVENTS_ENABLED=true`; el `publisher` y el `subscriber` en marcha | Sus direcciones ni sus claves |

- Los resultados llegan en cuanto existen, sin consulta periódica.
- Los resultados grandes llegan en partes ordenadas, que este servicio une y comprueba con su huella.
- Una cancelación avisa a los otros servicios, que detienen su trabajo.
- Una respuesta que se pierde deja el subtitulado donde está hasta el plazo de su etapa, que reenvía una vez la orden y después lo hace fallar.

Úselo cuando los cuatro servicios compartan un broker de mensajes de confianza. Es el valor predeterminado.

### `api`

El `worker` llama a `POST /v1/transcriptions` y a `POST /v1/translations` con los mismos cuerpos que las órdenes, y pone en cola una consulta periódica. Cada `POLL_INTERVAL_MS` (15 segundos por defecto, más hasta la mitad de ese valor al azar), la consulta lee el estado de la solicitud (`GET /v1/transcriptions/{uuid}`, `GET /v1/translations/{uuid}`) y, cuando hay un resultado, lo lee (`GET /v1/transcriptions/{uuid}/result`, `GET /v1/translations/{uuid}/targets/{language}/result`). Entrega lo que lee al mismo código que trata los eventos, así que el resultado es el mismo. Una consulta que encuentra el trabajo sin terminar vuelve más tarde sin gastar un intento.

| Necesita | No necesita |
|---|---|
| `TRANSCRIPTION_URL`, `TRANSLATION_URL` y una clave para cada uno (`TRANSCRIPTION_KEY_FILE` con `transcriptions:read` y `transcriptions:write`, `TRANSLATION_KEY_FILE` con `translations:read` y `translations:write`) | Órdenes ni eventos de esos dos servicios en el bus |

- Cada consulta es una llamada; los resultados se leen completos, en una sola respuesta.
- Un subtitulado cancelado o fallido pone en cola un trabajo `REMOTE_CANCELLATION`, que llama a `DELETE /v1/transcriptions/{uuid}` o a `DELETE /v1/translations/{uuid}` en el servicio que trabaja en él. Una solicitud que ese servicio ya no conoce cuenta como cancelada.
- Las llamadas se escriben en `operations.service_call`, de modo que su número, sus fallos y su tiempo medio aparecen en las métricas.

Úselo cuando no haya un bus compartido con esos servicios, o cuando uno de ellos no acepte órdenes.

Con `api` o `both`, el `worker` no arranca sin `TRANSCRIPTION_URL` y `TRANSLATION_URL`. Sus claves solo se leen con `api` o `both`.

### `both`

El `worker` envía las órdenes por el bus, como con `bus`, y además pone en cola una consulta periódica que se ejecuta por primera vez `POLL_FALLBACK_MS` más tarde (diez minutos por defecto). Si mientras tanto llegaron los eventos y el subtitulado avanzó, la consulta termina de inmediato. Si sigue esperando, la consulta lee la API cada `POLL_INTERVAL_MS` hasta que termina el trabajo, como con `api`.

| Necesita |
|---|
| Todo lo que necesita `bus`, más las direcciones y las claves que necesita `api` |

- Una respuesta que se pierde en el bus se recupera de la API.
- Una cancelación envía las órdenes de cancelación, como con `bus`.
- Una transcripción o una traducción larga se consulta en cuanto pasan sus primeros `POLL_FALLBACK_MS`, aunque sus eventos fueran a llegar.

Úselo cuando el bus sea compartido pero quiera recuperar una respuesta perdida antes del plazo de la etapa.

### Cómo elegir

| | `bus` | `api` | `both` |
|---|---|---|---|
| Pide el trabajo mediante | Orden | Llamada HTTP | Orden |
| Lee el resultado mediante | Eventos | Consulta periódica cada `POLL_INTERVAL_MS` | Eventos y, después, consulta periódica tras `POLL_FALLBACK_MS` |
| Claves de los otros servicios | No | Sí | Sí |
| Broker de mensajes compartido con ellos | Sí | No | Sí |
| Cancela su trabajo mediante | Orden | Llamada `DELETE` (`REMOTE_CANCELLATION`) | Orden |
| Un mensaje perdido | La orden se reenvía al vencer el plazo, y después falla la etapa | No aplica | La consulta periódica lo recupera |

## Gestor de archivos: `FILE_MANAGER_TRANSPORT`

### `bus`

El `worker` envía las órdenes `issue_read_grant` (un permiso de lectura del audio), `read_attachment` (el subtítulo que escribió una persona), `store_attachment` (una pista de subtítulos) y, con `FILE_MANAGER_REVOKES_BY_BUS`, `revoke_read_grant`, cada una con `requester` fijado en `EVENT_NAMESPACE`. El gestor de archivos responde con `read_grant_issued` o `read_grant_refused`, `attachment_read` o `attachment_read_refused`, y `attachment_stored` o `attachment_refused`; el `subscriber` vincula estos seis eventos solo con este transporte, e ignora aquellos cuyo `requester` es otro servicio. Un trabajo de inicio o de publicación termina en cuanto se escribe su orden; la respuesta hace avanzar el subtitulado.

| Necesita | No necesita |
|---|---|
| El mismo broker de mensajes y el mismo exchange que el gestor de archivos; `EVENTS_ENABLED=true`; el `publisher` y el `subscriber` en marcha | `FILE_MANAGER_URL` ni una clave, salvo que los permisos se revoquen a través de la API (`FILE_MANAGER_REVOKES_BY_BUS=false`) |

La dirección del permiso viaja sellada para este servicio cuando el gestor de archivos tiene su clave pública, y este servicio puede rechazarla en claro con `EVENT_ENCRYPTION_CHECK=require`; véase [Seguridad](page:concepts/security).

### `api`

El `worker` llama a la API del gestor de archivos:

| Llamada | Cuándo | Ámbito de la clave |
|---|---|---|
| `GET /v1/files/{uuid}` | Antes de cada inicio, para saber dónde está el archivo, su biblioteca y su nombre; nunca se piden sus variantes | `files:read` |
| `POST /v1/files/{uuid}/grants` | En cada inicio y en cada renovación | `grants:create` |
| `GET /v1/files/{uuid}/attachments/caption/{key}` | Antes de guardar cada pista | `files:read` |
| `PUT /v1/files/{uuid}/attachments/caption/{key}` | Al guardar cada pista, con `If-None-Match: *` o `If-Match` | `attachments:write` |

| Necesita |
|---|
| `FILE_MANAGER_URL` (el `worker` no arranca sin ella) y `FILE_MANAGER_KEY_FILE` o `FILE_MANAGER_KEY`, que se leen siempre que la dirección tiene valor |

Con este transporte, un subtitulado pedido a través de la API también conoce la biblioteca y el nombre de su archivo, que aparecen en `file.library` y `file.name`.

## Sin bus de mensajes

El servicio funciona sin RabbitMQ solo cuando ambos transportes usan las API:

```bash
SERVICES_TRANSPORT=api
FILE_MANAGER_TRANSPORT=api
EVENTS_ENABLED=false
AUTO_CAPTION=false
```

En ese caso, ejecute solo `api` y `worker`. Los subtitulados solo se piden a través de `POST /v1/captionings`; los archivos nuevos no se subtitulan por sí solos, porque `file_available` no puede llegar, y el servicio no publica eventos.

> [!IMPORTANT]
> `EVENTS_ENABLED=false` detiene todos los mensajes que escribe el servicio, incluidas sus órdenes a los otros servicios. Por eso, el `worker` se niega a arrancar con `EVENTS_ENABLED=false` salvo que `SERVICES_TRANSPORT=api` y `FILE_MANAGER_TRANSPORT=api`.

## Los espacios de nombres

Cada servicio publica y recibe bajo su propio *espacio de nombres*, la primera parte de sus claves de enrutamiento. Este servicio debe conocer los espacios de nombres de los otros tres exactamente como están configurados en ellos:

| Variable | Valor predeterminado | Debe ser igual a |
|---|---|---|
| `EVENT_NAMESPACE` | `captioning` | El espacio de nombres que usan los solicitantes para `caption_file` y `cancel_captioning`, y el `requester` al que responde el gestor de archivos |
| `FILE_MANAGER_EVENT_NAMESPACE` | `file-manager` | El `EVENT_NAMESPACE` del gestor de archivos |
| `TRANSCRIPTION_EVENT_NAMESPACE` | `transcription` | El `EVENT_NAMESPACE` del servicio de transcripción |
| `TRANSLATION_EVENT_NAMESPACE` | `translation` | El `EVENT_NAMESPACE` del servicio de traducción |

La `api`, el `worker` y el `subscriber` validan todos `SERVICES_TRANSPORT`, `FILE_MANAGER_TRANSPORT` y estos espacios de nombres al arrancar, y deben ver los mismos valores: una cancelación, que puede aplicar cualquiera de ellos, decide a partir de `SERVICES_TRANSPORT` si envía órdenes de cancelación o pone en cola un `REMOTE_CANCELLATION`.

[Conectar los tres servicios](page:guides/connect-the-three-services) configura todo esto paso a paso.
