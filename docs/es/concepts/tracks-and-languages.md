---
title: Pistas e idiomas
summary: Qué pistas recibe un archivo, cómo cada idioma es un registro propio que se reintenta por separado, cómo se nombran y se etiquetan, los idiomas de destino predeterminados, cómo se determina el idioma de la voz, qué medios se subtitulan por sí solos y cuándo se conservan o se sustituyen los subtítulos que ya tiene un archivo.
order: 40
---

Un subtitulado produce *pistas* de subtítulos: un archivo WebVTT por idioma, guardado como adjunto del tipo `caption` del archivo en el gestor de archivos. Esta página explica qué pistas recibe un archivo, cómo se llaman y qué ocurre con los subtítulos que el archivo ya tiene.

## Qué pistas recibe un archivo

| Pista | Idioma | Se obtiene de |
|---|---|---|
| Original (`kind: original`) | El idioma de la voz | La transcripción |
| Traducida (`kind: translated`) | Cada idioma de destino distinto del de la voz | La traducción de la transcripción |

Los idiomas de destino son los de la solicitud o, cuando la solicitud no indica ninguno, los de `DEFAULT_TARGET_LANGUAGES`. Un idioma de destino igual al idioma de la voz no recibe una segunda pista: la pista original ya lo cubre. Un idioma repetido en la solicitud se cuenta una sola vez.

Por ejemplo, con `DEFAULT_TARGET_LANGUAGES=en,fr,pt`, un vídeo hablado en español recibe cuatro pistas, `es-auto` (original), `en-auto`, `fr-auto` y `pt-auto`; un vídeo hablado en inglés recibe tres, `en-auto` (original), `fr-auto` y `pt-auto`.

Un medio sin voz no recibe ninguna pista: su subtitulado termina en `completed` con `language: null`.

## Cada idioma es un registro

Cada pista es un *idioma* de su subtitulado, con vida propia, listado en `languages` y legible por separado en `GET /v1/captionings/{uuid}/languages/{language}`:

| Campo | Significado |
|---|---|
| `uuid` | Derivado del subtitulado y del idioma (un UUID versión 5): el mismo en cada reintento y en cada evento sobre el idioma (`caption_published`, `caption_failed`, `caption_canceled`, `captioning_completed`) |
| `status` | `pending`, `ready`, `storing`, `held`, `stored`, `kept`, `failed` o `canceled` |
| `history` | Cada cambio, con su hora y, cuando importa, el motivo: un código de fallo, `review_approved`, `retry_requested` |
| `failure` | Por qué falló, por sí mismo (`cause: track`) o con su subtitulado (`cause: captioning`) |
| `attempts` | 1, y uno más por cada reintento |
| `translation.uuid` | El `request.uuid` de la traducción que lo produjo; un reintento envía uno nuevo |

El original y cada traducción comparten la única transcripción del subtitulado: una traducción se traduce a partir del texto del original.

Un subtitulado termina en `completed` cuando todos sus idiomas han terminado y al menos uno se guardó o se conservó, y en `failed` cuando ninguno. Un idioma que falla no hace fallar el subtitulado: mantiene su propio resultado, y se puede volver a pedir por separado.

## Reintentar un idioma

`POST /v1/captionings/{uuid}/languages/{language}/retry` vuelve a pedir un idioma fallido; véase [Seguir y cancelar](page:guides/follow-and-cancel).

- Una traducción se traduce de nuevo a partir del texto del original, con un `request.uuid` nuevo (`translation.uuid`) que cuenta los intentos; enviar el mismo reintento dos veces traduce una sola vez.
- El original se guarda de nuevo, cuando falló su guardado.
- Un subtitulado que había terminado se reabre y termina de nuevo.
- Un idioma que rechazó una revisión, o de un subtitulado cuya transcripción falló, no se puede reintentar (`409 language_not_retryable`): se vuelve a pedir el subtitulado entero.

### Cuánto tiempo se conserva el texto

El texto de una traducción se olvida en cuanto se guarda o falla: un reintento lo traduce de nuevo. El texto del original se conserva, incluso después de guardarse, mientras algún idioma del subtitulado esté fallido, para que un reintento pueda traducir a partir de él o guardarlo de nuevo; se olvida cuando todos los idiomas han terminado sin fallo (guardados, conservados o cancelados), y en cualquier caso con el subtitulado, `RETENTION_REQUEST_DAYS` después de terminar. `content_kept` indica si se conserva el texto de un idioma, y `GET /v1/captionings/{uuid}/languages/{language}/content` lo lee mientras se conserva, como WebVTT.

## Idiomas de destino

| Ajuste | Valor predeterminado | Efecto |
|---|---|---|
| `DEFAULT_TARGET_LANGUAGES` | Ninguno | Los idiomas a los que se subtitula cada archivo cuando no se pide otra cosa, como códigos separados por comas, por ejemplo `en,fr,pt`. Vacío significa solo la pista original |
| `target_languages` en la solicitud | `DEFAULT_TARGET_LANGUAGES` | Los idiomas de este subtitulado |
| `MAX_TARGETS` | 20 | El número máximo de idiomas de destino que puede tener un subtitulado |

Un idioma es un código de dos o tres letras en minúscula, con una región opcional tras un guion: `es`, `pt-br`, `ast`. La API acepta mayúsculas y las convierte a minúsculas.

A través de la API, se rechazan más idiomas que `MAX_TARGETS` con `422 too_many_languages`, también cuando proceden de `DEFAULT_TARGET_LANGUAGES`. A través de la orden `caption_file`, el subtitulado se guarda y termina de inmediato en `captioning_failed` con `request_too_many_languages`. El subtitulado automático usa los primeros `MAX_TARGETS` idiomas de `DEFAULT_TARGET_LANGUAGES`.

Que un idioma pueda traducirse depende del servicio de traducción. Un idioma al que no puede traducir hace fallar solo su propia pista, con un código como `translation_pair_unsupported`; las demás pistas se guardan y el subtitulado se completa.

## El idioma de la voz

El idioma de la voz es el idioma de la pista original y el idioma desde el que parte la traducción. Se toma, por este orden, de:

1. el idioma que indica el servicio de transcripción en su transcripción;
2. el idioma que anunció con `language_detected`;
3. el idioma pedido: `source_language` de la solicitud o, en el subtitulado automático, el único idioma que el gestor de archivos indica para el archivo;
4. `und`, el código de un idioma indeterminado, cuando no se conoce ninguno de los anteriores.

Cuando se pide el idioma, se pasa al servicio de transcripción en `options.languages`, que entonces transcribe en ese idioma en lugar de detectarlo. Cuando no se pide, la lista está vacía y el servicio de transcripción lo detecta. El subtitulado automático nunca pide un idioma: un archivo no dice en qué idioma se habla, así que siempre se detecta.

Un segmento que el servicio de transcripción marca en un idioma distinto del principal se escribe en la pista dentro de un span de idioma de WebVTT, `<lang en>…</lang>`.

## Nombres y etiquetas

Cada pista se guarda con una *clave*, su nombre en el gestor de archivos, y una *etiqueta*, el texto que muestra un reproductor. Ambas proceden de plantillas:

| Variable | Valor predeterminado | Resultado para el español | Resultado para el portugués de Brasil |
|---|---|---|---|
| `CAPTION_KEY_TEMPLATE` | `{language}-auto` | `es-auto` | `pt-br-auto` |
| `CAPTION_LABEL_TEMPLATE` | `{language_name} (auto)` | `Español (auto)` | `Português (Brasil) (auto)` |

En ambas plantillas:

- `{language}` es el código de idioma de la pista, como `es`;
- `{language_name}` es el nombre del idioma escrito en ese mismo idioma, con la primera letra en mayúscula, tal como lo dan los datos de idiomas de Node.js. Un idioma sin nombre, como el idioma indeterminado `und`, se muestra con su código tal cual, así que esa pista se etiqueta `und (auto)` de forma predeterminada.

La plantilla de la clave se comprueba cuando arranca cada proceso que la lee:

- debe contener `{language}`, para que cada idioma reciba su propia clave;
- rellenada con `es` y con `pt-br`, debe dar una clave formada por letras, dígitos y `_ . : -`, que empiece por una letra o un dígito, de 120 caracteres como máximo. Una plantilla de clave con `{language_name}` no supera esta comprobación, porque nombres como `Español` contienen letras fuera de ese conjunto.

La plantilla de la clave puede tener hasta 100 caracteres, y la de la etiqueta hasta 120.

Cambiar una plantilla cambia los nombres de las pistas que se escriban a partir de entonces. Las pistas ya guardadas con los nombres anteriores se quedan en el gestor de archivos.

## El formato de una pista

Cada pista es WebVTT: la línea `WEBVTT`, una línea en blanco y, a continuación, una entrada por segmento con su inicio y su final como `HH:MM:SS.mmm` y su texto. Los caracteres `&`, `<` y `>` del texto se escapan.

```text
WEBVTT

00:00:01.200 --> 00:00:04.380
Bienvenidos a la primera sesión del curso.

00:00:04.600 --> 00:00:08.120
Hoy veremos cómo se organiza el material.
```

Se guarda con el tipo de medio `text/vtt`, el origen `generated`, su clave, su etiqueta y su idioma.

## Subtítulos escritos por personas

Una persona puede poner un subtítulo en un archivo del gestor de archivos, por ejemplo una pista en español corregida. Los subtítulos escritos por personas se suben directamente al gestor de archivos, por sus propios medios, no a través de este servicio. El gestor de archivos los marca con el origen `manual`.

Este servicio nunca los sustituye. Cada pista se escribe con una condición: solo se guarda si el archivo no tiene ningún subtítulo con esa clave, o si el subtítulo que hay se generó automáticamente y no ha cambiado desde que se leyó. Cuando un subtítulo de una persona ocupa la clave:

- no se escribe nada;
- la pista termina en `kept`, lo que cuenta como éxito;
- se publica `caption_published` con `status: kept`.

Con la plantilla de clave predeterminada, las pistas automáticas terminan en `-auto`, así que un subtítulo de una persona con otra clave, como `es`, nunca coincide con ellas; ambos se quedan en el archivo.

## Traducir desde un subtítulo escrito por una persona

Un subtítulo que una persona escribió en el idioma de la voz está revisado, así que es mejor origen para los demás idiomas que una transcripción nueva. Con `EXISTING_MANUAL_CAPTIONS=use`, el valor predeterminado:

- el servicio busca, entre los subtítulos del archivo con el origen `manual`, uno en el idioma de la voz: primero el mismo código (`es`) y después el mismo idioma principal (`es-mx` para `es`);
- si lo encuentra, los idiomas de destino se traducen desde su texto, con sus tiempos, en lugar de desde la transcripción;
- no se escribe ninguna pista automática en ese idioma: la pista original termina en `kept` con la clave del subtítulo de la persona y se publica `caption_published` con `status: kept`; el historial muestra el paso `translation_requested` con el motivo `manual_caption`;
- si el subtitulado indica `source_language`, el subtítulo se busca antes que nada y, si se encuentra, no se transcribe nada; si no, primero se transcribe el audio para conocer el idioma y entonces se busca el subtítulo.

Cómo se lee el subtítulo depende de `FILE_MANAGER_TRANSPORT`. Con `api`, se lista y se lee a través de la API del gestor de archivos. Con `bus`, se envía la orden `read_attachment` y se espera la respuesta `attachment_read` o `attachment_read_refused`, como mucho `MANUAL_CAPTION_WAIT_SECONDS`; si la respuesta no llega a tiempo no se espera más y el subtitulado sigue desde la transcripción. Cuando el evento `file_available` lista los adjuntos del archivo y ninguno es un subtítulo de una persona, no se pregunta nada.

Con `EXISTING_MANUAL_CAPTIONS=ignore`, el audio se transcribe siempre y la pista automática del idioma de la voz se escribe junto al subtítulo de la persona, como antes.

## Subtitular de nuevo un archivo

Un archivo puede subtitularse más de una vez, por ejemplo después de añadir idiomas nuevos. Lo que ocurre con los subtítulos automáticos que ya tiene depende de `EXISTING_AUTO_CAPTIONS`:

| `EXISTING_AUTO_CAPTIONS` | Subtitular de nuevo |
|---|---|
| `replace` (valor predeterminado) | Se permite. Las pistas automáticas nuevas sustituyen a los subtítulos automáticos con las mismas claves; los subtítulos de las personas se mantienen |
| `keep` | Un archivo cuyos subtítulos automáticos ha guardado este servicio solo se subtitula de nuevo cuando la solicitud indica `force: true` |

Con `keep` y sin `force`:

| Vía | Resultado |
|---|---|
| `POST /v1/captionings` | `409 auto_captions_exist`; no se guarda nada |
| La orden `caption_file` | El subtitulado se guarda fallido de inmediato, sin iniciarse, con `captioning_failed` con `request_auto_captions_exist` |
| `file_available` anuncia de nuevo el archivo | El archivo no se toca; no se crea ningún subtitulado |

«Ha guardado» significa que un subtitulado de este servicio que sigue en su base de datos guardó al menos una pista del archivo (`stored`, no `kept`). Los subtitulados se borran `RETENTION_REQUEST_DAYS` después de terminar (30 días por defecto); a partir de entonces, el servicio ya no sabe que el archivo se subtituló, y `keep` deja de retenerlo. Una solicitud que repite el `request.uuid` de un subtitulado existente nunca se rechaza: responde con ese subtitulado.

`force` nunca sustituye un subtítulo escrito por una persona.

Sea cual sea el ajuste, un archivo solo se subtitula de nuevo cuando ha terminado su subtitulado anterior: un archivo nunca tiene dos subtitulados en curso. La API responde `409 captioning_in_progress`, una orden termina en `captioning_failed` con `request_captioning_in_progress` y `file_available` se ignora. `force` no cambia eso.

## Medios que se subtitulan por sí solos

Con `AUTO_CAPTION=true`, un archivo anunciado por `file_available` se subtitula cuando:

| Condición | Ajuste |
|---|---|
| Su tipo de medio empieza por uno de los prefijos | `CAPTION_MEDIA_TYPES`, `video/,audio/` por defecto. Un prefijo puede ser más estrecho, como `video/mp4` |
| Al menos una de sus variantes tiene audio | |
| No tiene ningún subtitulado en curso (de `waiting` a `publishing`, o `needs_review`) | |
| `EXISTING_AUTO_CAPTIONS` no lo retiene | Véase más arriba |

Los subtitulados pedidos a través de la API o de una orden no se comprueban con `CAPTION_MEDIA_TYPES`. Con `AUTO_CAPTION=false`, no se subtitula nada por sí solo: todos los subtitulados se piden a través de la API o de la orden `caption_file`. Véase [Subtitular cada medio nuevo](page:guides/caption-every-new-medium).
