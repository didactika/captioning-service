---
title: Datos
summary: La base de datos del servicio, sus tres esquemas, todas las tablas, qué guarda cada una y durante cuánto tiempo.
order: 20
---

# Datos

El servicio usa una base de datos PostgreSQL con tres esquemas: `captioning` para los subtitulados y sus pistas, `operations` para el trabajo del servicio y `resilientmq` para los mensajes. En `public` solo vive `_prisma_migrations`, el registro de las migraciones aplicadas. La imagen de migración aplica las migraciones con Prisma antes de que arranque una versión nueva. El servicio no conserva medios ni subtítulos una vez guardados.

## `captioning`

![Las tablas del esquema captioning y cómo se relacionan](./data-model.svg)

| Tabla | Guarda | Hasta |
|---|---|---|
| `captioning` | Cada subtitulado: quién lo inició (`owner`), cómo (`source`: `api`, `order` o `event`), su `reference` y su `priority`; el archivo (`file_uuid`, y `library`, `file_name` y `rendition` cuando se conocen); el idioma pedido (`source_language`) y el encontrado (`language`); los idiomas de destino; el estado, su historial y su fallo; el `request.uuid` enviado a transcripción y a traducción; si la traducción ha terminado (`translation_done`); cuántos permisos de lectura se volvieron a pedir (`grant_renewals`) | `RETENTION_REQUEST_DAYS` después de terminar |
| `track` | Cada pista de un subtitulado, una por idioma: su tipo, su estado, el contenido WebVTT mientras espera a guardarse, la huella de sus segmentos, el modelo que indicó el otro servicio, su clave en el gestor de archivos, su fallo y cuándo se guardó | Con su subtitulado. Su contenido se vacía cuando se guarda, se conserva, falla o se cancela |
| `result_part` | Cada parte de un resultado recibido de otro servicio (`origin` es `transcription` o `translation:<language>`), con su índice, el número de partes y sus segmentos, su idioma, su huella y su modelo | Hasta que se unen las partes o termina el subtitulado |

Las pistas y las partes se borran con su subtitulado (`ON DELETE CASCADE`).

| Columna de estado | Valores |
|---|---|
| `captioning.status` | `WAITING`, `TRANSCRIBING`, `TRANSLATING`, `COMPLETED`, `FAILED`, `CANCELED` |
| `track.status` | `PENDING`, `READY`, `STORED`, `KEPT`, `FAILED`, `CANCELED` |

`captioning.history` es una lista JSON de cada estado por el que pasó el subtitulado, cada uno con su momento según el reloj de la base de datos y, cuando lo hay, su motivo. Cada cambio de estado es un `UPDATE` condicional que añade al historial en la misma sentencia; no hace nada cuando el subtitulado no está en un estado que el cambio espera.

| Índice | Sirve para |
|---|---|
| `file_uuid, status` | Los subtitulados en curso de un archivo, para `file_available` y `file_deleted` |
| `transcription_uuid`, `translation_uuid` | Asociar las respuestas de los otros servicios |
| `owner, created_at, uuid`; `created_at, uuid` | Listar, por solicitante o para todos, con el cursor |
| `status, finished_at` | Contar los subtitulados en curso, y la retención |
| `reference` | El filtro por referencia |

## `operations`

| Tabla | Guarda | Hasta |
|---|---|---|
| `process_queue` | Cada trabajo: tipo, estado, detalles (el subtitulado, el idioma en un trabajo de una pista, el permiso en un inicio que recibió uno, los identificadores de las solicitudes que cancelar en una cancelación remota, el motivo de su último fallo), prioridad, intentos, el momento en que vence, la reserva y el último error. Una `dedupe_key` única (tipo, subtitulado, idioma en un trabajo de una pista y, en un inicio, si lleva un permiso) rechaza una segunda copia de un trabajo sin terminar | `RETENTION_FINISHED_JOB_DAYS` una vez completado, cancelado u omitido; `RETENTION_FAILED_JOB_DAYS` una vez fallido |
| `webservice_log` | Cada llamada a la API de otro servicio: su nombre (`file-manager.grant`, `transcription.submit`…), su estado, su ruta sin identificadores, su resultado y su duración | `RETENTION_OUTBOUND_CALL_DAYS` |
| `audit_log` | Quién pidió o canceló cada subtitulado a través de la API, y cada llamada rechazada | `RETENTION_AUDIT_DAYS` |
| `deleted_record` | Marcas de registros borrados. Esta versión no escribe ninguna; la retención recorre la tabla | `RETENTION_DELETED_RECORD_DAYS` |

| Columna | Valores |
|---|---|
| `process_queue.type` | `CAPTIONING_START`, `TRANSCRIPTION_POLL`, `TRANSCRIPT_READY`, `TRANSLATION_POLL`, `TRANSLATION_READY`, `TRACK_PUBLICATION`, `REMOTE_CANCELLATION`, `RETENTION_CLEANUP` |
| `process_queue.status` | `PENDING`, `PROCESSING`, `COMPLETED`, `FAILED`, `RETRYING`, `CANCELED`, `SKIPPED`, `MISSING_INFORMATION` |
| `process_queue.priority` | 50 para `high`, 100 para `normal`, 150 para `low`; el valor más bajo se reclama primero |

## `resilientmq`

Las tablas de la biblioteca de mensajería.

| Tabla | Guarda | Hasta |
|---|---|---|
| `outbox_events` | Cada evento y cada orden que escribe el servicio, con su clave de enrutamiento, sus propiedades (incluidas las cabeceras de firma) y su cuerpo, hasta que el `publisher` lo envía | Una vez enviado, `RETENTION_MESSAGE_DAYS` después de escribirse |
| `inbox_events` | Cada mensaje recibido, por su identificador de mensaje, para que una entrega repetida se trate una sola vez | `RETENTION_MESSAGE_DAYS` una vez tratado |
| `metric_events` | Las cifras de mensajería del `publisher` y del `subscriber`, que lee `GET /v1/operations/metrics` | `RETENTION_METRIC_DAYS` |

## Retención

El `worker` pone en cola un trabajo `RETENTION_CLEANUP` por tipo de registro cada `RETENTION_INTERVAL_MS`. Cada trabajo borra en lotes de 5 000 filas hasta que un lote vuelve más pequeño, para que ninguna sentencia mantenga un bloqueo grande. Los subtitulados solo se borran cuando han terminado (`COMPLETED`, `FAILED`, `CANCELED`), según `finished_at`.
