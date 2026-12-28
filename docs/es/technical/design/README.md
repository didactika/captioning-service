---
id: DES
status: draft
origin: code
sourceOfTruth: code
---

# Diseño

## Arquitectura

El servicio de subtitulado es un orquestador en TypeScript con NestJS y Fastify. No tiene motor propio: une un gestor de archivos, un servicio de transcripción y un servicio de traducción, guarda el estado de cada subtitulado en PostgreSQL y se comunica con los demás mediante órdenes y eventos en RabbitMQ, por sus API HTTP o por ambos.

El servicio es una sola imagen que se ejecuta como procesos separados. Cada uno carga solo los módulos que usa y valida solo las variables que lee:

| Proceso | Punto de entrada | Qué hace |
| --- | --- | --- |
| `api` | `src/main.api.ts` | Sirve la API HTTP: pide, lista, lee y cancela subtitulados, y toma las decisiones de una revisión; cola, métricas y salud. |
| `subscriber` | `src/main.subscriber.ts` | Consume sus órdenes y los eventos de los otros tres servicios; guarda lo que llega y encola trabajos, sin llamar a la red. |
| `worker` | `src/main.worker.ts` | Ejecuta los trabajos de la cola: inicios, consultas, resultados, publicaciones de pistas, retraducciones de idiomas reintentados, cancelaciones remotas y retención. Es el único proceso que llama a los demás servicios. |
| `publisher` | `src/main.publisher.ts` | Envía desde la bandeja de salida los eventos del servicio y sus órdenes a los demás servicios. |
| `keys` | `src/main.keys.ts` | Crea claves, las imprime y termina. |
| `replay` | `src/main.replay.ts` | Reenvía a la cola del suscriptor los mensajes de la cola muerta y termina; se ejecuta a mano, nunca desde un despliegue. |

Tres rasgos dan forma al diseño. Primero, **cada paso es un trabajo** guardado en la base de datos, así que un fallo repite un paso, cada pista se guarda en su propio trabajo y los límites de trabajo en curso frenan lo que los demás servicios no pueden asumir. Segundo, **cada mensaje se aplica una sola vez y se envía con su cambio**: una bandeja de entrada toma cada mensaje una vez, cada cambio depende del estado, así que cualquier orden de llegada lleva al mismo estado, y una bandeja de salida envía lo que se guardó. Tercero, **el transporte es configuración**: los mismos pasos llegan a los demás servicios por órdenes y eventos, por sus API o por ambos.

El código se organiza por funcionalidad en `src/modules`, y cada `interface` y `type` vive en un fichero de declaraciones `src/types/<funcionalidad>/<nombre>.types.d.ts` (tests: `tests/support/types/`); los valores de ejecución, como los esquemas zod y las constantes, se quedan en su módulo y los tipos los referencian con `import type`.

| Módulo | Responsabilidad |
| --- | --- |
| `auth`, `audit` | Claves de servicio y tokens con permisos; quién hizo qué por la API, y cada rechazo. |
| `captionings` | `CaptioningsService` inicia, cancela, lee y revisa subtitulados y reintenta sus idiomas; `CaptioningLedger` cambia su estado y el de cada idioma con su historial y su evento, retiene los idiomas que debe comprobar una revisión, reabre un subtitulado para un reintento y avisa a los demás servicios; `InboundService` recoge lo que dicen los demás; `AdmissionPolicy` decide si una petición puede empezar; `CaptioningSweeper`, en el worker, mantiene en marcha cada subtitulado pasado su plazo, salvo uno en `needs_review`, que espera a una persona. |
| `clients` | `FileManagerClient`, `TranscriptionClient` y `TranslationClient` sobre `HttpJsonClient`: cada llamada queda registrada y cada respuesta que no es un éxito se convierte en un `ServiceError` con un tipo. |
| `work` | `Dispatcher`, `FileManagerOrders`, los ejecutores de cada trabajo y `ServiceOutcomes`, que decide si esperar, reintentar o fallar. |
| `tracks` | `SubtitleFormats` escribe WebVTT; `TrackNaming` rellena las plantillas de clave y etiqueta; `SegmentFingerprint` calcula la huella de una lista de segmentos. |
| `orders` | El consumidor, enlazado con una clave de enrutado exacta por mensaje. |
| `events` | Bandeja de salida, publicador, firmas y campos sellados. |
| `queue`, `worker` | La cola de trabajos en PostgreSQL, su worker y la retención. |
| `operations` | Salud, cola y métricas. |
| `extensions` | Módulos de API que añade un despliegue y nombra en `EXTENSION_MODULES`. El servicio no trae ninguno. |

| Trabajo | Qué hace |
| --- | --- |
| `CAPTIONING_START` | Pide la transcripción enseguida: sin la dirección del medio por el bus (`TRANSCRIPTION_MEDIA_ON_DEMAND`), o con un permiso de lectura obtenido antes. |
| `MEDIA_PROVISION` | Con `media_requested`, obtiene un permiso de lectura de `MEDIA_GRANT_SECONDS` (o lo pide por orden) y da su dirección con `provide_media`. |
| `TRANSCRIPTION_POLL`, `TRANSLATION_POLL` | Leen la transcripción o la traducción por la API y se la pasan a `InboundService`. |
| `TRANSCRIPT_READY` | Une la transcripción, escribe la pista original y pide la traducción. |
| `TRANSLATION_READY` | Une un idioma y escribe su pista. |
| `TRACK_PUBLICATION` | Guarda una pista, por la API con una condición o con la orden `store_attachment`. |
| `RETRANSLATION` | Envía de nuevo al servicio de traducción un idioma fallido que se volvió a pedir, desde el texto del original, con una petición propia. |
| `REMOTE_CANCELLATION` | Cancela por su API la transcripción o la traducción que había pedido un subtitulado cancelado. |
| `RETENTION_CLEANUP` | Borra un tipo de registro que superó su retención, por lotes. |

## Clases de diseño

![Clases de diseño](./class-diagram.svg)

### Subtitulados

![Clases de diseño: subtitulados](./class-diagram-captionings.svg)

### Mensajería

![Clases de diseño: mensajería](./class-diagram-messaging.svg)

### Trabajos y operación

![Clases de diseño: trabajos y operación](./class-diagram-jobs.svg)

### Inicio, resultados y publicación

![Clases de diseño: inicio, resultados y publicación](./class-diagram-results.svg)

### Otros servicios

![Clases de diseño: otros servicios](./class-diagram-clients.svg)

## Componentes

![Componentes](./components/components.svg)

## Despliegue

![Despliegue](./deployment/deployment.svg)

La misma imagen se ejecuta con Docker Compose (`etc/compose/docker-compose.yaml`) y con Kubernetes (`etc/kubernetes/base`). En Kubernetes cada proceso tiene su deployment y un job aplica las migraciones. El worker solo necesita las direcciones y las claves de los demás servicios para los transportes que usan sus API.

## Modelo de datos

![Modelo de datos](./data-model/data-model.svg)

### Subtitulados

![Modelo de datos: subtitulados](./data-model/data-model-captioning.svg)

### Espejo de archivos, operación y mensajería

![Modelo de datos: espejo de archivos, operación y mensajería](./data-model/data-model-supporting.svg)


| Esquema | Tabla | Guarda | Hasta |
| --- | --- | --- | --- |
| `captioning` | `captioning` | Cada subtitulado: quién lo inició y cómo, su `reference` y su prioridad, el archivo y la variante, los idiomas pedidos y detectados, los destinos, el estado y el historial, el fallo, las peticiones enviadas, cuántos permisos de lectura se renovaron, lo que debe comprobar una revisión (`review`) y cuántas veces una revisión lo devolvió a la transcripción (`retranscriptions`). | `RETENTION_REQUEST_DAYS` después de terminar |
| `captioning` | `captioning_tombstone` | El uuid de cada subtitulado que borró la retención, para que una orden entregada de nuevo no lo vuelva a empezar. | `RETENTION_TOMBSTONE_DAYS` después de borrarlo |
| `captioning` | `track` | Cada idioma, un registro propio: uuid derivado del subtitulado y del idioma, tipo, estado (`held` mientras decide una revisión), historial, fallo, intentos, la petición de su traducción, el contenido WebVTT mientras hace falta, huella, modelo y clave. | Con su subtitulado; el contenido de una traducción se vacía cuando termina, el del original cuando ningún idioma está fallido |
| `captioning` | `result_part` | Cada parte de un resultado recibido de otro servicio, con su índice y su número total. | Hasta que se unen las partes o termina el subtitulado |
| `mirror_file_manager` | `file` | El estado de cada archivo del gestor de archivos, por su `file.uuid` (`external_id`), alimentado solo por sus eventos y ordenado por `fired_at`, con `last_event_fired_at`, `last_event_uuid` y `last_synced_at`. | Hasta que `file_deleted` lo quita |
| `operations` | `deleted_record` | La marca que deja un `file_deleted`, para que un evento más antiguo del archivo que llegue después no lo vuelva a escribir. | `DELETED_RECORD_RETENTION_MS` después del borrado |
| `operations` | `process_queue` | Los trabajos anteriores con su estado, intentos, prioridad, disponibilidad y reserva; un `dedupe_key` único impide una segunda copia de un trabajo sin terminar. | `RETENTION_FINISHED_JOB_DAYS` o `RETENTION_FAILED_JOB_DAYS` |
| `operations` | `service_call` | Cada llamada a la API de otro servicio: nombre, estado, ruta sin identificadores, resultado y `durationMs`. | `RETENTION_SERVICE_CALL_DAYS` |
| `operations` | `audit_log` | Quién pidió, canceló, aprobó, devolvió o rechazó qué subtitulado por la API, y cada llamada rechazada. | `RETENTION_AUDIT_DAYS` |
| `resilientmq` | `inbox_events`, `outbox_events`, `metric_events` | Mensajes recibidos, eventos y órdenes por enviar y métricas de la librería de mensajería. | `RETENTION_MESSAGE_DAYS`, `RETENTION_METRIC_DAYS` |

En `public` solo vive la tabla de migraciones aplicadas, `_prisma_migrations`. Las pistas y las partes apuntan a su subtitulado con `ON DELETE CASCADE`. Cada cambio de estado es un `UPDATE` condicional que añade al historial en la misma sentencia. El servicio no guarda medios, ni subtítulos una vez guardados en el gestor de archivos, salvo el texto del original mientras un idioma fallido pueda necesitarlo para un reintento.

## Realizaciones de los casos de uso

| ID | Caso de uso | Secuencia |
| --- | --- | --- |
| UC-001 | [Subtitular por sí solo un medio nuevo](./use-cases/captionNewMedium/README.md) | [secuencia](./use-cases/captionNewMedium/sequence.svg) |
| UC-002 | [Pedir un subtitulado](./use-cases/requestCaptioning/README.md) | [secuencia](./use-cases/requestCaptioning/sequence.svg) |
| UC-003 | [Pedir un subtitulado por el bus](./use-cases/orderCaptioning/README.md) | [secuencia](./use-cases/orderCaptioning/sequence.svg) |
| UC-004 | [Subtitular un archivo](./use-cases/captionFile/README.md) | [secuencia](./use-cases/captionFile/sequence.svg) |
| UC-005 | [Seguir los subtitulados](./use-cases/followCaptioning/README.md) | [secuencia](./use-cases/followCaptioning/sequence.svg) |
| UC-006 | [Cancelar un subtitulado](./use-cases/cancelCaptioning/README.md) | [secuencia](./use-cases/cancelCaptioning/sequence.svg) |
| UC-007 | [Operar el servicio](./use-cases/operateService/README.md) | [secuencia](./use-cases/operateService/sequence.svg) |
| UC-008 | [Crear claves](./use-cases/createKeys/README.md) | [secuencia](./use-cases/createKeys/sequence.svg) |
| UC-009 | [Revisar un subtitulado](./use-cases/reviewCaptioning/README.md) | [secuencia](./use-cases/reviewCaptioning/sequence.svg) |
| UC-010 | [Reintentar un idioma](./use-cases/retryLanguage/README.md) | [secuencia](./use-cases/retryLanguage/sequence.svg) |
