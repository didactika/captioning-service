---
title: Casos de uso
summary: Quién usa el servicio y para qué, en forma de siete casos de uso, con las reglas de negocio que rigen cada uno.
order: 20
---

# Casos de uso

Este documento indica quién usa el servicio, los siete casos de uso y las reglas que los rigen. Las reglas se numeran de `BR-1` a `BR-14`; [Trazabilidad](../implementation/traceability.md) relaciona cada una con el código y las pruebas.

| Actor | Quién |
|---|---|
| Solicitante | Una aplicación o una persona con una clave de servicio o un token |
| Servicio que envía órdenes | Un servicio que envía órdenes por el bus de mensajes y escucha los eventos |
| Gestor de archivos | El servicio que guarda los archivos, los anuncia, da permisos de lectura y guarda los subtítulos |
| Servicio de transcripción, servicio de traducción | Los servicios que hacen el trabajo de cada paso |
| Operador | Quien opera el servicio |

## UC-1 Subtitular un medio nuevo por sí solo

El gestor de archivos anuncia un archivo nuevo con `file_available`. Cuando el subtitulado automático está activado y el archivo cumple las condiciones, el servicio inicia su subtitulado a los idiomas predeterminados.

- **BR-1** Un medio nuevo solo se subtitula cuando `AUTO_CAPTION` está activado, su tipo de medio empieza por uno de `CAPTION_MEDIA_TYPES`, una de sus variantes tiene audio y no tiene ningún subtitulado en curso. Se usa la variante más ligera con audio; un archivo con exactamente un idioma lo toma como idioma de la voz.

## UC-2 Pedir un subtitulado

El solicitante, a través de la API, o el servicio que envía órdenes, a través de la orden `caption_file`, indica un archivo y, de forma opcional, el idioma de la voz, los idiomas de destino y una prioridad. El servicio guarda el subtitulado y pone en cola su inicio.

- **BR-2** Un `request.uuid` repetido no crea trabajo nuevo; uno usado por otro solicitante se rechaza, salvo que quien llama vea todos los subtitulados. Un archivo nunca tiene dos subtitulados en curso: la API lo rechaza con `409 captioning_in_progress`, una orden falla con `captioning_in_progress` y un anuncio nuevo no se toca.
- **BR-3** Los idiomas de destino son los pedidos, o `DEFAULT_TARGET_LANGUAGES`, contados una vez cada uno y como máximo `MAX_TARGETS`: la API rechaza más, una orden falla con `too_many_languages` y el subtitulado automático toma los primeros `MAX_TARGETS` de los predeterminados.
- **BR-4** Con `EXISTING_AUTO_CAPTIONS=keep`, un archivo cuyos subtítulos automáticos guardó el servicio solo se subtitula de nuevo con `force`: la API lo rechaza, la orden falla con `auto_captions_exist` y un anuncio nuevo no se toca.

## UC-3 Subtitular

El `worker` obtiene un permiso de lectura del audio, hace que el servicio de transcripción lo transcriba, escribe la pista original, hace que el servicio de traducción la traduzca y guarda cada pista en el gestor de archivos.

- **BR-5** El permiso de lectura se crea justo antes de pedir la transcripción, para `MEDIA_GRANT_SECONDS`, y se renueva cuando el servicio de transcripción no puede leerlo, hasta `MEDIA_GRANT_RENEWALS` veces.
- **BR-6** Como máximo hay `TRANSCRIPTION_MAX_IN_FLIGHT` subtitulados transcribiéndose y `TRANSLATION_MAX_IN_FLIGHT` traduciéndose; los demás esperan sin gastar intentos.
- **BR-7** Un resultado que llega en partes se une en orden y se comprueba con su huella antes de usarse.
- **BR-8** El idioma de la voz recibe la pista original; cada uno de los demás idiomas de destino recibe una pista traducida. Un medio sin voz se completa sin pistas.
- **BR-9** Cada pista la guarda su propio trabajo, nombrada según `CAPTION_KEY_TEMPLATE` y `CAPTION_LABEL_TEMPLATE`, como WebVTT. Un idioma que no se puede traducir hace fallar solo su propia pista.
- **BR-10** Una pista solo se escribe si ningún subtítulo tiene su clave, o si el subtítulo que hay se generó automáticamente y no ha cambiado. Un subtítulo de una persona nunca se sustituye; la pista termina en `kept`.
- **BR-11** Un subtitulado termina en `completed` cuando al menos una pista está guardada o conservada, o el medio no tenía voz; en otro caso, en `failed`.

## UC-4 Seguir

El solicitante lee un subtitulado, con su estado, sus pistas, su historial y los identificadores de las solicitudes enviadas a los otros servicios, o lista sus subtitulados por estado, referencia o archivo.

- **BR-12** Un solicitante solo ve sus propios subtitulados, salvo que tenga `captionings:read_all`; un subtitulado de otro responde `404`.

## UC-5 Cancelar

El solicitante cancela un subtitulado a través de la API o de la orden `cancel_captioning`; el gestor de archivos borra el archivo.

- **BR-13** Un subtitulado en curso se cancela con sus pistas abiertas; también se cancela la transcripción o la traducción en curso, mediante órdenes en el bus o, con `SERVICES_TRANSPORT=api`, a través de su API. Una cancelación que llega antes que su orden deja el subtitulado cancelado. Un subtitulado que ha terminado se queda como está.

## UC-6 Integrarse a través del bus

El servicio que envía órdenes envía órdenes y escucha los eventos; el servicio se comunica con los otros tres mediante órdenes y eventos, a través de sus API o de ambas formas.

- **BR-14** Cada mensaje que se toma se aplica una sola vez a través de una bandeja de entrada, y se llega al mismo estado en cualquier orden; el `subscriber` nunca llama a la red. Cada mensaje que se envía se escribe en una bandeja de salida en la misma transacción que su cambio.

## UC-7 Operar

El operador vigila el estado de salud, la cola, las métricas y las alertas, y el servicio borra lo que ha superado su retención.

Este caso de uso no tiene ninguna regla propia. El servicio se comporta así: un trabajo que agota sus intentos hace fallar su pista o su subtitulado y emite `notification_generated` en la misma transacción; otro servicio que está ocupado hace que un trabajo espere sin gastar un intento; cada tipo de registro se borra tras su periodo `RETENTION_*`.
