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
| 1 | Núcleo: el proyecto no existe sin ellas | Captioning | El servicio existe para llevar el subtitulado de un archivo desde su inicio hasta sus pistas. |
| 2 | Estructurales: dependen directamente del núcleo | File, Track, Remote request | Un subtitulado subtitula un archivo, produce una pista por idioma y pide trabajo a los demás servicios. |
| 3 | Detalle: matizan o especializan el nivel 2 | Rendition, Result part, Job, Review entry | El audio se lee de una versión; las respuestas de los demás servicios llegan en partes; cada paso es un trabajo; lo que los demás servicios no pudieron hacer bien se guarda para que lo revise una persona. |
| 4 | Apoyo: catálogos, auditoría, configuración | Read grant, Credential, Message | Deciden cómo se llega al audio, quién puede pedir y cómo se comunican los servicios. |

## Diagramas

![Modelo de dominio](./domain-model.svg)

![Modelo de dominio simplificado](./domain-model-simple.svg)

## Diccionario de entidades

| Entidad | Nivel | Definición | Atributos clave | Atributos omitidos y por qué |
| --- | --- | --- | --- | --- |
| Captioning | 1 | El trabajo de crear las pistas de subtítulos de un archivo, por la API, por una orden o por un anuncio del gestor de archivos. | `uuid`, `reference`, `priority`, `source`, `status`, `history`, `targets`, `failure`, `review` | Las peticiones enviadas y los contadores están en el [modelo de datos](../design/data-model/data-model.svg). |
| File | 2 | Un audio o vídeo del gestor de archivos. El servicio solo lo nombra; nunca lo lee. | `uuid`, `media_type`, biblioteca, nombre | Lo guarda el gestor de archivos; el subtitulado copia solo lo que necesita. |
| Track | 2 | Los subtítulos de un idioma: `original` para el idioma del habla, `translated` para los demás. Una pista cuyo texto debe comprobar una revisión queda `held` y no se guarda hasta que se aprueba. | `language`, `kind`, `status`, `key`, `sha256`, `model` | Su contenido WebVTT se vacía cuando la pista termina. |
| Remote request | 2 | La transcripción o traducción que pidió el subtitulado, identificada por el `request.uuid` que envió. | servicio, `request.uuid` | Se guarda como dos columnas del subtitulado. |
| Rendition | 3 | Una versión del archivo; se transcribe la más ligera con audio. | `key`, `has_audio`, tamaño | |
| Result part | 3 | Una parte de una transcripción o de un idioma de una traducción, guardada hasta que llegan todas. | `origin`, `index`, `count`, segmentos, huella | Se borra al unir las partes. |
| Job | 3 | Una unidad de trabajo de la cola: inicio, consulta, resultado listo, publicación, cancelación remota o retención. | `type`, `status`, `attempts`, `available_at` | |
| Review entry | 3 | Un tramo del medio que el servicio de transcripción dejó fuera de la transcripción (`repetition`) o que el de traducción dejó sin traducir (`broken`), guardado para que lo compruebe una persona. | `stage` (`transcription` o `translation`), `language`, `start_ms`, `end_ms`, `reason` | Se guarda como la lista `review` del subtitulado, ordenada por etapa, idioma e inicio; una traducción se lleva a los tiempos del segmento que nombra. |
| Read grant | 4 | Una dirección de corta duración de una versión, que el gestor de archivos da al servicio de transcripción. | url, caducidad | Nunca se guarda; puede viajar sellada. |
| Credential | 4 | Una clave de servicio o un token que identifica a un solicitante y lleva permisos. | id, permisos, caducidad | De una clave de servicio solo se guarda el hash, en un fichero. |
| Message | 4 | Una orden o un evento recibido o enviado por el bus. | tipo, `uuid`, `fired_at` | Los guarda la librería de mensajería. |

## Reglas de negocio

| ID | Regla | Entidades | Origen |
| --- | --- | --- | --- |
| RN-001 | Un medio nuevo solo se subtitula si `AUTO_CAPTION` está activo, su tipo de medio empieza por uno de `CAPTION_MEDIA_TYPES`, una de sus versiones tiene audio y no tiene un subtitulado en curso; se usa la versión más ligera con audio, y el idioma del habla se detecta. | Captioning, File, Rendition | `CaptioningsService.fromFileAvailable` |
| RN-002 | Un `request.uuid` repetido no crea trabajo nuevo; uno usado por otro solicitante se rechaza, salvo que quien llama vea todos los subtitulados. | Captioning | `CaptioningsService.create`, `repeated` |
| RN-003 | Un archivo nunca tiene dos subtitulados en curso, `needs_review` incluido: la API rechaza con `409 captioning_in_progress`, una orden falla con `request_captioning_in_progress` y un anuncio nuevo se deja como está. | Captioning, File | `AdmissionPolicy.refusal`, índice único `captioning_one_active_per_file` |
| RN-004 | Los idiomas de destino son los pedidos, o `DEFAULT_TARGET_LANGUAGES`, contados una vez cada uno y como mucho `MAX_TARGETS`: la API rechaza más, una orden falla con `request_too_many_languages` y el subtitulado automático toma los primeros `MAX_TARGETS`. | Captioning | `CaptioningsService.submit`, `refusalOf` |
| RN-005 | Con `EXISTING_AUTO_CAPTIONS=keep`, un archivo cuyos subtítulos automáticos guardó el servicio solo se vuelve a subtitular con `force`. | Captioning, Track | `CaptioningsService.keeps` |
| RN-006 | El permiso de lectura se crea justo antes de pedir la transcripción, durante `MEDIA_GRANT_SECONDS`, y se renueva cuando el servicio de transcripción no puede leerlo, hasta `MEDIA_GRANT_RENEWALS` veces. | Read grant | `StartRunner`, `InboundService.transcriptionFailed` |
| RN-007 | Cada subtitulado se envía enseguida; los servicios de transcripción y de traducción llevan las colas. Por el bus el medio se da solo cuando el servicio de transcripción lo pide, con un permiso de `MEDIA_GRANT_SECONDS`. | Captioning, Job | `StartRunner`, `MediaProvisionRunner` |
| RN-008 | Un resultado que llega en partes se une en orden y se comprueba con su huella antes de usarse. | Result part | `TranscriptReadyRunner`, `TranslationReadyRunner`, `SegmentFingerprint` |
| RN-009 | El idioma del habla recibe la pista original; cada otro idioma de destino, una pista traducida; un medio sin habla se completa sin pistas. | Track | `TranscriptReadyRunner`, `CaptioningLedger.completeWithoutSpeech` |
| RN-010 | Cada pista se guarda en su propio trabajo, con el nombre de `CAPTION_KEY_TEMPLATE` y `CAPTION_LABEL_TEMPLATE`, en WebVTT; un idioma que no se puede traducir hace fallar solo su pista. | Track, Job | `TrackPublicationRunner`, `TrackNaming` |
| RN-011 | Una pista solo se escribe si ningún subtítulo tiene su clave, o si el que hay fue generado y no ha cambiado; un subtítulo de una persona nunca se sustituye, y la pista termina `kept`. | Track | `TrackPublicationRunner` |
| RN-012 | Un subtitulado termina `completed` si todas las pistas se guardaron o conservaron, o el medio no tenía habla; `completed_with_failures` si al menos una sí y al menos una falló; `failed` en otro caso, con el motivo de su pista más fuerte. Nunca termina mientras una pista está `held`: con todas las demás terminadas espera en `needs_review` (RN-021). Su fila se bloquea antes de cada cambio, así que dos pistas que terminan a la vez lo cierran una sola vez. | Captioning, Track | `CaptioningLedger.settle` |
| RN-013 | Un solicitante solo ve sus propios subtitulados, salvo que tenga `captionings:read_all`; un subtitulado de otro responde `404`. Solo cancela los suyos y nunca usa el `request.uuid` de otro, tenga los ámbitos que tenga. | Captioning, Credential | `CaptioningsService.visible` |
| RN-014 | Un subtitulado en curso, `needs_review` incluido, se cancela con sus pistas abiertas y retenidas y la transcripción o traducción que pidió; una cancelación que llega antes que su orden deja el subtitulado cancelado; un subtitulado que ya terminó se queda como está. | Captioning, Remote request | `CaptioningLedger.cancel`, `RemoteCancellationRunner` |
| RN-015 | Cada mensaje recibido se aplica una sola vez mediante una bandeja de entrada y se llega al mismo estado en cualquier orden; el consumidor nunca llama a la red; cada mensaje enviado se escribe en una bandeja de salida en la transacción de su cambio. | Message | `OrderSubscriberService`, `EventOutbox` |
| RN-016 | Un trabajo que agota sus intentos hace fallar su pista, si es un trabajo de una pista, o su subtitulado, y lanza `notification_generated` en la misma transacción. | Job, Track, Captioning | `ServiceWorker` |
| RN-017 | Con la comprobación de firmas activa, se rechaza un mensaje sin firma, alterado o ajeno; si se exige cifrado, se rechaza en claro un campo que debía llegar sellado. | Message, Read grant | `MessageGuard` |
| RN-018 | Una clave de servicio quitada de `AUTH_KEYS_FILE` deja de aceptarse sin reiniciar. | Credential | `ServiceKeyStore` |
| RN-019 | Otro servicio ocupado hace esperar a un trabajo sin gastar intento; un recurso que falta falla con `<service>_not_found` y otro rechazo con `<service>_rejected`. | Job, Remote request | `ServiceOutcomes` |
| RN-020 | Lo que informan la transcripción (`transcript.review`) o una traducción (`target.review`) se guarda en el `review` del subtitulado, y las pistas afectadas quedan `held` en vez de guardarse. Si informó la transcripción, se retienen todas las pistas, porque todas las traducciones salen de ese texto; si informó una traducción, solo la suya. Las demás pistas se guardan como siempre. | Captioning, Track, Review entry | `TranscriptReadyRunner`, `TranslationReadyRunner`, `CaptioningLedger.trackReady` |
| RN-021 | Cuando todos los textos están listos, algunas pistas están `held` y las demás han terminado, el subtitulado espera en `needs_review` (`waiting_on` `captioning.review`). No tiene plazo: el barrido y el reenvío de órdenes no entregadas no lo tocan. Se revocan sus permisos de lectura, se borran las partes de sus resultados y `captioning_review_required` dice qué comprobar. | Captioning, Read grant, Message | `CaptioningLedger.reviewRequired`, `CaptioningSweeper` |
| RN-022 | Solo se decide sobre un subtitulado en `needs_review`, comprobado en su fila bloqueada, así que dos decisiones a la vez se aplican una sola vez; cualquier otro estado responde `409 not_in_review`. `approve` lo pasa a `publishing` y guarda las pistas retenidas. `retranscribe` descarta sus pistas, partes y revisión y lo vuelve a empezar en `waiting` con el mismo uuid, idiomas y prioridad y nombres de petición nuevos. `reject` lo hace fallar con `review_rejected` junto con sus pistas retenidas. | Captioning, Track, Remote request | `CaptioningLedger.approved`, `retranscribed`, `rejected` |
| RN-023 | Una decisión necesita el permiso `captionings:review` y actúa sobre el subtitulado de cualquier solicitante; queda en el registro de auditoría como `approve_captioning`, `retranscribe_captioning` o `reject_captioning`. | Captioning, Credential | `CaptioningsController`, `CaptioningsService.review` |
| RN-024 | El nombre de cada petición a los demás servicios cuenta las retranscripciones, así que un subtitulado devuelto a la transcripción recibe trabajo nuevo, mientras que reintentar el mismo paso nunca se paga dos veces. | Remote request | `RequestUuids.of` |
| RN-025 | Un resultado o mensaje sin `review` significa que no hay nada que comprobar, así que las versiones anteriores de los servicios de transcripción y traducción siguen funcionando. Una transcripción en la que se dejaron fuera todas las palabras no se toma por un medio sin habla: su pista original vacía se retiene y no se traduce nada. | Review entry, Track | `OrderSubscriberService`, `TranscriptReadyRunner` |

## Ciclos de vida

Diagrama de estados de un subtitulado. `completed`, `completed_with_failures`, `failed` y `canceled` son finales. `needs_review` es el único estado sin plazo: espera a una persona (RN-021, RN-022).

![Ciclo de vida de un subtitulado](./entity-states/entity-states.svg)

Diagrama de estados de una pista. Cada idioma avanza por su cuenta; una pista `held` espera la decisión de una revisión (RN-020).

![Ciclo de vida de una pista](./entity-states/track-states.svg)

Diagrama de estados de un trabajo de la cola.

![Ciclo de vida de un trabajo](./entity-states/job-states.svg)
