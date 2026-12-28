---
id: DOM
status: draft
origin: code
sourceOfTruth: code
---

# Modelo de dominio

## Propósito

Subtitular una biblioteca de vídeos une tres trabajos de tres dominios distintos: guardar archivos, convertir el habla en texto y traducir texto. Si la unión se hace dentro de uno de esos servicios, lo ata a los otros dos; si se hace a mano, no llega a toda una biblioteca; si se hace sin cuidado, sobrescribe los subtítulos que escribió una persona o satura los motores con más trabajo del que pueden asumir. El servicio crea pistas de subtítulos para cada audio y vídeo de un gestor de archivos, en los idiomas elegidos, sin sustituir nunca un subtítulo escrito por una persona. Este modelo da nombre a los conceptos de ese trabajo.

## Jerarquía de entidades

La posición vertical de una entidad expresa su importancia para el objetivo del proyecto. No es herencia ni composición UML.

| Nivel | Significado | Entidades | Por qué están aquí |
| --- | --- | --- | --- |
| 1 | Núcleo: el proyecto no existe sin ellas | Subtitulado | El servicio existe para llevar el subtitulado de un archivo desde su inicio hasta sus pistas. |
| 2 | Estructurales: dependen directamente del núcleo | Archivo, Idioma (pista), Petición remota | Un subtitulado subtitula un archivo, produce un registro de idioma (su pista) por idioma y pide trabajo a los demás servicios. |
| 3 | Detalle: matizan o especializan el nivel 2 | Variante, Parte del resultado, Trabajo, Entrada de revisión | El audio se lee de una variante; las respuestas de los demás servicios llegan en partes; cada paso es un trabajo; lo que los demás servicios no pudieron hacer bien se guarda para que lo revise una persona. |
| 4 | Apoyo: catálogos, auditoría, configuración | Permiso de lectura, Credencial, Claves de mensajes, Mensaje | Deciden cómo se llega al audio, quién puede pedir y cómo se comunican los servicios. |

## Diagramas

![Modelo de dominio](./domain-model.svg)

![Modelo de dominio simplificado](./domain-model-simple.svg)

## Diccionario de entidades

| Entidad | Nivel | Definición | Atributos clave | Atributos omitidos y por qué |
| --- | --- | --- | --- | --- |
| Subtitulado | 1 | El trabajo de crear las pistas de subtítulos de un archivo, por la API, por una orden o por un anuncio del gestor de archivos. | `uuid`, `reference`, `priority`, `source`, `status`, `history`, `targets`, `failure`, `review`, las opciones de transcripción que pidió una revisión (`transcript_mode`, `region_max_seconds`) | Las peticiones enviadas y los contadores están en el [modelo de datos](../design/data-model/data-model.svg). |
| Archivo | 2 | Un audio o vídeo del gestor de archivos. El servicio solo lo nombra; nunca lo lee. | `uuid`, `media_type`, biblioteca, nombre | Lo guarda el gestor de archivos; el subtitulado copia solo lo que necesita. |
| Idioma (pista) | 2 | Un idioma de un subtitulado, un registro con vida propia: `original` para el idioma del habla, que comparte la única transcripción del subtitulado, `translated` para los demás, traducidos desde el original. Un idioma cuyo texto debe comprobar una revisión queda `held` y no se guarda hasta que se aprueba; uno `failed` se puede reintentar por su cuenta. | `uuid` (derivado del subtitulado y del idioma), `language`, `kind`, `status`, `history`, `failure`, `attempts`, `translation_uuid`, `key`, `sha256`, `model` | El texto WebVTT de una traducción se vacía cuando se guarda o falla; el texto del original se conserva mientras un idioma está fallido (RN-029). |
| Petición remota | 2 | La transcripción o traducción que pidió el subtitulado, identificada por el `request.uuid` que envió. | servicio, `request.uuid` | Se guarda como dos columnas del subtitulado; la traducción de un idioma pedido de nuevo se nombra en su registro de idioma. |
| Variante | 3 | Una variante del archivo; se transcribe la más ligera con audio. | `key`, `has_audio`, tamaño | |
| Parte del resultado | 3 | Una parte de una transcripción o de un idioma de una traducción, guardada hasta que llegan todas. | `origin`, `index`, `count`, segmentos, huella | Se borra al unir las partes. |
| Trabajo | 3 | Una unidad de trabajo de la cola: inicio, consulta, resultado listo, publicación, retraducción, cancelación remota o retención. | `type`, `status`, `attempts`, `available_at` | |
| Entrada de revisión | 3 | Un tramo del medio que el servicio de transcripción dejó fuera de la transcripción (`repetition`) o que el de traducción dejó sin traducir (`broken`), guardado para que lo compruebe una persona. | `stage` (`transcription` o `translation`), `language`, `start_ms`, `end_ms`, `reason` | Se guarda como la lista `review` del subtitulado, ordenada por etapa, idioma e inicio; una traducción se lleva a los tiempos del segmento que nombra. |
| Permiso de lectura | 4 | Una dirección de corta duración de una variante, que el gestor de archivos da al servicio de transcripción. | url, caducidad | Nunca se guarda; puede viajar sellada. |
| Credencial | 4 | Una clave de servicio o un token que identifica a un solicitante y lleva permisos. | id, permisos, caducidad | De una clave de servicio solo se guarda el hash, en un fichero. |
| Claves de mensajes | 4 | La clave Ed25519 con la que un servicio firma sus mensajes y la clave X25519 con la que abre los campos sellados. | namespace, types, clave pública | Se guardan en archivos; el comando `keys` las crea y no guarda nada. |
| Mensaje | 4 | Una orden o un evento recibido o enviado por el bus. | tipo, `uuid`, `fired_at` | Los guarda la librería de mensajería. |

## Reglas de negocio

| ID | Regla | Entidades | Origen |
| --- | --- | --- | --- |
| RN-001 | Un medio nuevo solo se subtitula si `AUTO_CAPTION` está activo, su tipo de medio empieza por uno de `CAPTION_MEDIA_TYPES`, una de sus variantes tiene audio y no tiene un subtitulado en curso; se usa la variante más ligera con audio, y el idioma del habla se detecta. | Subtitulado, Archivo, Variante | `CaptioningsService.fromFileAvailable` |
| RN-002 | Un `request.uuid` repetido no crea trabajo nuevo; uno usado por otro solicitante se rechaza, salvo que quien llama vea todos los subtitulados. | Subtitulado | `CaptioningsService.create`, `repeated` |
| RN-003 | Un archivo nunca tiene dos subtitulados en curso, `needs_review` incluido: la API rechaza con `409 captioning_in_progress`, una orden falla con `request_captioning_in_progress` y un anuncio nuevo se deja como está. | Subtitulado, Archivo | `AdmissionPolicy.refusal`, índice único `captioning_one_active_per_file` |
| RN-004 | Los idiomas de destino son los pedidos, o `DEFAULT_TARGET_LANGUAGES`, contados una vez cada uno y como mucho `MAX_TARGETS`: la API rechaza más, una orden falla con `request_too_many_languages` y el subtitulado automático toma los primeros `MAX_TARGETS`. | Subtitulado | `CaptioningsService.submit`, `refusalOf` |
| RN-005 | Con `EXISTING_AUTO_CAPTIONS=keep`, un archivo cuyos subtítulos automáticos guardó el servicio solo se vuelve a subtitular con `force`. | Subtitulado, Pista | `CaptioningsService.keeps` |
| RN-006 | El permiso de lectura se crea justo antes de pedir la transcripción, durante `MEDIA_GRANT_SECONDS`, y se renueva cuando el servicio de transcripción no puede leerlo, hasta `MEDIA_GRANT_RENEWALS` veces. | Permiso de lectura | `StartRunner`, `InboundService.transcriptionFailed` |
| RN-007 | Cada subtitulado se envía enseguida; los servicios de transcripción y de traducción llevan las colas. Por el bus el medio se da solo cuando el servicio de transcripción lo pide, con un permiso de `MEDIA_GRANT_SECONDS`. | Subtitulado, Trabajo | `StartRunner`, `MediaProvisionRunner` |
| RN-008 | Un resultado que llega en partes se une en orden y se comprueba con su huella antes de usarse. | Parte del resultado | `TranscriptReadyRunner`, `TranslationReadyRunner`, `SegmentFingerprint` |
| RN-009 | El idioma del habla recibe la pista original; cada otro idioma de destino, una pista traducida; un medio sin habla se completa sin pistas. | Pista | `TranscriptReadyRunner`, `CaptioningLedger.completeWithoutSpeech` |
| RN-010 | Cada pista se guarda en su propio trabajo, con el nombre de `CAPTION_KEY_TEMPLATE` y `CAPTION_LABEL_TEMPLATE`, en WebVTT; un idioma que no se puede traducir hace fallar solo su pista. | Pista, Trabajo | `TrackPublicationRunner`, `TrackNaming` |
| RN-011 | Una pista solo se escribe si ningún subtítulo tiene su clave, o si el que hay fue generado y no ha cambiado; un subtítulo de una persona nunca se sustituye, y la pista termina `kept`. | Pista | `TrackPublicationRunner` |
| RN-012 | Un subtitulado termina `completed` cuando todos los idiomas han terminado y al menos uno se guardó o se conservó, o el medio no tenía habla, con el número de los que fallaron en su historial; `failed` cuando ninguno, con el motivo de su idioma más fuerte. `completed_with_failures` ya no se produce; cada idioma conserva su propio resultado. Nunca termina mientras un idioma está `held`: con todos los demás terminados espera en `needs_review` (RN-021). Su fila se bloquea antes de cada cambio, así que dos idiomas que terminan a la vez lo cierran una sola vez. | Subtitulado, Idioma | `CaptioningLedger.settle`, `close` |
| RN-013 | Un solicitante solo ve sus propios subtitulados, salvo que tenga `captionings:read_all`; un subtitulado de otro responde `404`. Solo cancela los suyos y nunca usa el `request.uuid` de otro, tenga los ámbitos que tenga. | Subtitulado, Credencial | `CaptioningsService.visible` |
| RN-014 | Un subtitulado en curso, `needs_review` incluido, se cancela con sus pistas abiertas y retenidas y la transcripción o traducción que pidió; una cancelación que llega antes que su orden deja el subtitulado cancelado; un subtitulado que ya terminó se queda como está. | Subtitulado, Petición remota | `CaptioningLedger.cancel`, `RemoteCancellationRunner` |
| RN-015 | Cada mensaje recibido se aplica una sola vez mediante una bandeja de entrada y se llega al mismo estado en cualquier orden; el consumidor nunca llama a la red; cada mensaje enviado se escribe en una bandeja de salida en la transacción de su cambio. | Mensaje | `OrderSubscriberService`, `EventOutbox` |
| RN-016 | Un trabajo que agota sus intentos hace fallar su pista, si es un trabajo de una pista, o su subtitulado, y lanza `notification_generated` en la misma transacción. | Trabajo, Pista, Subtitulado | `ServiceWorker` |
| RN-017 | Con la comprobación de firmas activa, se rechaza un mensaje sin firma, alterado o ajeno; si se exige cifrado, se rechaza en claro un campo que debía llegar sellado. | Mensaje, Permiso de lectura | `MessageGuard` |
| RN-018 | Una clave de servicio quitada de `AUTH_KEYS_FILE` deja de aceptarse sin reiniciar. | Credencial | `ServiceKeyStore` |
| RN-019 | Otro servicio ocupado hace esperar a un trabajo sin gastar intento; un recurso que falta falla con `<service>_not_found` y otro rechazo con `<service>_rejected`. | Trabajo, Petición remota | `ServiceOutcomes` |
| RN-020 | Lo que informan la transcripción (`transcript.review`) o una traducción (`target.review`) se guarda en el `review` del subtitulado, y las pistas afectadas quedan `held` en vez de guardarse. Si informó la transcripción, se retienen todas las pistas, porque todas las traducciones salen de ese texto; si informó una traducción, solo la suya. Las demás pistas se guardan como siempre. | Subtitulado, Pista, Entrada de revisión | `TranscriptReadyRunner`, `TranslationReadyRunner`, `CaptioningLedger.trackReady` |
| RN-021 | Cuando todos los textos están listos, algunas pistas están `held` y las demás han terminado, el subtitulado espera en `needs_review` (`waiting_on` `captioning.review`). No tiene plazo: el barrido y el reenvío de órdenes no entregadas no lo tocan. Se revocan sus permisos de lectura, se borran las partes de sus resultados y `captioning_review_required` dice qué comprobar. | Subtitulado, Permiso de lectura, Mensaje | `CaptioningLedger.reviewRequired`, `CaptioningSweeper` |
| RN-022 | Solo se decide sobre un subtitulado en `needs_review`, comprobado en su fila bloqueada, así que dos decisiones a la vez se aplican una sola vez; cualquier otro estado responde `409 not_in_review`. `approve` lo pasa a `publishing` y guarda las pistas retenidas. `retranscribe` descarta sus pistas, partes y revisión y lo vuelve a empezar en `waiting` con el mismo uuid, idiomas y prioridad y nombres de petición nuevos. `reject` hace fallar cada idioma retenido con `review_rejected` y después el subtitulado termina según RN-012. Una retranscripción puede llevar un modo de transcripción y una región más larga, que se guardan en el subtitulado y se envían con cada transcripción posterior (RN-031). | Subtitulado, Pista, Petición remota | `CaptioningLedger.approved`, `retranscribed`, `rejected` |
| RN-023 | Una decisión necesita el permiso `captionings:review` y actúa sobre el subtitulado de cualquier solicitante; queda en el registro de auditoría como `approve_captioning`, `retranscribe_captioning` o `reject_captioning`. | Subtitulado, Credencial | `CaptioningsController`, `CaptioningsService.review` |
| RN-024 | El nombre de cada petición a los demás servicios cuenta las retranscripciones, así que un subtitulado devuelto a la transcripción recibe trabajo nuevo, mientras que reintentar el mismo paso nunca se paga dos veces. | Petición remota | `RequestUuids.of` |
| RN-025 | Un resultado o mensaje sin `review` significa que no hay nada que comprobar, así que las versiones anteriores de los servicios de transcripción y traducción siguen funcionando. Una transcripción en la que se dejaron fuera todas las palabras no se toma por un medio sin habla: su pista original vacía se retiene y no se traduce nada. | Entrada de revisión, Pista | `OrderSubscriberService`, `TranscriptReadyRunner` |
| RN-026 | Cada idioma de un subtitulado tiene un `uuid` derivado del subtitulado y del idioma (un UUID versión 5), el mismo en cada reintento y en cada evento sobre él; la migración dio el mismo uuid a los idiomas que ya existían. | Idioma | `RequestUuids.language` |
| RN-027 | El registro de subtitulados escribe cada paso de un idioma en su propio `history` (`{status, at, reason?}`, con el reloj de la base de datos); publica `caption_published` cuando se guarda o se conserva, `caption_failed` cuando falla y `caption_canceled` cuando se cancela, y cada uno nombra el idioma por su uuid. | Idioma, Mensaje | `CaptioningLedger.moveTracks`, `failTracks`, `closeTracks` |
| RN-028 | Solo se puede reintentar un idioma `failed`, por el solicitante del subtitulado, en su fila bloqueada, así que dos reintentos a la vez traducen una sola vez (`409 language_not_failed` para el segundo). Una traducción se vuelve a traducir desde el texto del original, con un uuid de petición que cuenta sus intentos; el original se vuelve a guardar. Un subtitulado que terminó o que espera una revisión se reabre (`translation_requested` o `publishing`) y vuelve a terminar según RN-012; uno cuyo archivo tiene otro subtitulado en curso no (`409 captioning_in_progress`). No se puede reintentar un idioma que rechazó una revisión, un subtitulado sin el texto de su habla ni uno cuya transcripción falló (`409 language_not_retryable`). | Idioma, Subtitulado, Petición remota | `CaptioningLedger.languageRetried`, `RetranslationRunner` |
| RN-029 | El texto de una traducción se olvida cuando se guarda o falla. El texto del original, también el subtítulo de una persona desde el que se tradujo, se conserva mientras algún idioma del subtitulado está fallido, y se olvida cuando todos los idiomas han terminado sin fallo, o con el subtitulado por la retención. Se puede leer, en WebVTT, mientras se conserva. | Idioma | `CaptioningLedger.releaseText`, `forgetTranslations`, `CaptioningsService.content` |
| RN-030 | El texto de un idioma lo lee el solicitante de su subtitulado, quien tenga `captionings:read_all`, o un revisor (`captionings:review`) de cualquier solicitante; cuando ya no se conserva, la respuesta es `404 content_not_kept`. | Idioma, Credencial | `CaptioningsController.content` |
| RN-031 | Las opciones de transcripción que pidió una revisión (`transcript_mode` `verbatim` o `clean`, `region_max_seconds` mayor que 0 y hasta 600) se envían con cada transcripción posterior del subtitulado; un modelo que no puede respetar una hace fallar la transcripción con `transcription_option_unsupported`. | Subtitulado, Petición remota | `CaptioningLedger.retranscribed`, `StartRunner` |

## Ciclos de vida

Diagrama de estados de un subtitulado. `completed`, `failed` y `canceled` lo terminan, hasta que el reintento de un idioma fallido lo reabre (RN-028). `needs_review` es el único estado sin plazo: espera a una persona (RN-021, RN-022).

![Ciclo de vida de un subtitulado](./entity-states/entity-states.svg)

### Hasta la transcripción

![Ciclo de vida de un subtitulado: hasta la transcripción](./entity-states/entity-states-transcription.svg)

### De la transcripción al final

![Ciclo de vida de un subtitulado: de la transcripción al final](./entity-states/entity-states-translation.svg)

### Revisión

![Ciclo de vida de un subtitulado: revisión](./entity-states/entity-states-review.svg)

### Cancelación

![Ciclo de vida de un subtitulado: cancelación](./entity-states/entity-states-cancellation.svg)

### Reintentos

![Ciclo de vida de un subtitulado: reintentos](./entity-states/entity-states-retry.svg)

Diagrama de estados de un idioma. Cada idioma avanza por su cuenta, con cada paso en su historial (RN-027); uno `held` espera la decisión de una revisión (RN-020), y uno `failed` se puede reintentar (RN-028).

![Ciclo de vida de un idioma](./entity-states/track-states.svg)

### Guardado

![Ciclo de vida de un idioma: guardado](./entity-states/track-states-store.svg)

### Fallos, reintentos y cancelación

![Ciclo de vida de un idioma: fallos, reintentos y cancelación](./entity-states/track-states-end.svg)

Diagrama de estados de un trabajo de la cola.

![Ciclo de vida de un trabajo](./entity-states/job-states.svg)
