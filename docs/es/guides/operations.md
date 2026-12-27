---
title: Operación
summary: Cómo saber que el servicio está sano, la cola y las métricas, los registros de cada proceso, qué se borra y cuándo, qué vigilar y qué alertas configurar.
order: 90
---

Esta guía es para quien mantiene el servicio en funcionamiento. Trata las rutas de estado de salud, la cola, las métricas, los registros, la retención y las señales de que algo va mal. [Resolución de problemas](page:guides/troubleshooting) va de un síntoma a su causa.

## Estado de salud

| Ruta | Respuesta | Para qué usarla |
|---|---|---|
| `GET /health/live` | `200 {"status": "ok"}` mientras el proceso está activo | Actividad: reiniciar la API cuando deja de responder |
| `GET /health/ready` | `200 {"status": "ok", "checks": {"database": "ok"}}`, o `503` con `"database": "unavailable"` | Disponibilidad: enviar tráfico solo a una API que llega a su base de datos |

Ninguna necesita credencial. Solo la `api` sirve HTTP. La imagen comprueba `/health/live` cada 30 segundos; el archivo de Compose desactiva esa comprobación para el `worker`, el `subscriber` y el `publisher`, que no tienen servidor HTTP. Vigile esos tres a través de sus registros y de la cola.

## La cola

```bash
curl -H "authorization: Bearer svk_monitor.…" $CP/v1/operations/queue
```

Necesita `operations:read`.

```json
{
  "types": [
    { "type": "CAPTIONING_START", "pending": 1, "processing": 2, "retrying": 0, "failed": 0, "oldest_pending_seconds": 4 },
    { "type": "TRACK_PUBLICATION", "pending": 18, "processing": 4, "retrying": 1, "failed": 0, "oldest_pending_seconds": 95 }
  ]
}
```

| Campo | Significado |
|---|---|
| `type` | El tipo de trabajo: `CAPTIONING_START`, `MEDIA_PROVISION`, `TRANSCRIPTION_POLL`, `TRANSCRIPT_READY`, `TRANSLATION_POLL`, `TRANSLATION_READY`, `TRACK_PUBLICATION`, `RETRANSLATION`, `REMOTE_CANCELLATION`, `RETENTION_CLEANUP` |
| `pending` | A la espera de un worker, incluidos los trabajos que esperan a la siguiente consulta periódica o a otro servicio |
| `processing` | En ejecución ahora |
| `retrying` | Han fallado al menos una vez y esperan su siguiente intento |
| `failed` | Agotaron sus intentos y siguen dentro de `RETENTION_FAILED_JOB_DAYS` |
| `oldest_pending_seconds` | Cuánto hace que venció el trabajo pendiente más antiguo |

Cómo leerla:

- Muchos subtitulados en `transcription_requested` o `translation_requested`: están en la cola del servicio de transcripción o de traducción, que trabaja al ritmo de su motor. Su `/v1/operations/queue` y la capacidad de su motor dicen a qué velocidad.
- Muchos `TRANSCRIPT_READY` o `TRANSLATION_READY` pendientes: los resultados llegan más rápido de lo que el worker los toma; compruebe que está en marcha y que su base de datos responde.
- Muchos `TRANSCRIPTION_POLL` o `TRANSLATION_POLL` pendientes: es normal con `api` o `both`; cada subtitulado en curso tiene uno, que vence en su siguiente intervalo.
- `retrying` creciente: otro servicio falla o no responde. Las métricas indican cuál.
- `REMOTE_CANCELLATION` en reintento o fallido: con `SERVICES_TRANSPORT=api`, no se pudo comunicar al servicio de transcripción o de traducción que un subtitulado cancelado ya no necesita su trabajo. El subtitulado queda cancelado de todos modos; el otro servicio termina ese trabajo para nada.
- `failed` distinto de cero: un trabajo agotó sus intentos; se publicó un `notification_generated` por cada uno.

Los propios subtitulados se listan con `GET /v1/captionings?status=waiting` (o `transcribing`, `translating`, `failed`) y una clave con `captionings:read_all`.

## Métricas

```bash
curl -H "authorization: Bearer svk_monitor.…" $CP/v1/operations/metrics
curl -H "authorization: Bearer svk_monitor.…" -H "accept: text/plain" $CP/v1/operations/metrics
```

Las cifras cubren la última hora:

```json
{
  "messaging": { "window_seconds": 3600, "published": 120, "consumed": 40, "retried": 0, "dead_lettered": 0, "reconnections": 0 },
  "queue": { "pending": 18, "processing": 6, "failed": 0 },
  "service_calls": [
    { "service": "file-manager", "total": 64, "failed": 2, "average_ms": 120 }
  ]
}
```

| Grupo | Campo | Significado |
|---|---|---|
| `messaging` | `published` | Mensajes que envió el `publisher`: eventos y órdenes |
| | `consumed` | Mensajes que tomó el `subscriber` |
| | `retried`, `dead_lettered` | Mensajes enviados a `ORDER_RETRY_QUEUE`, y a `ORDER_DEAD_LETTER_QUEUE` tras `ORDER_MAX_ATTEMPTS` |
| | `reconnections` | Veces que se volvió a abrir una conexión con el broker de mensajes |
| `queue` | `pending`, `processing`, `failed` | Trabajos de todos los tipos |
| `service_calls` | `service` | `file-manager`, `transcription` o `translation` |
| | `total`, `failed`, `average_ms` | Llamadas hechas a ese servicio a través de su API, las que fallaron y su duración media |

Las cifras de mensajería las escriben el `publisher` y el `subscriber`, cuando `RESILIENTMQ_METRICS_ENABLED` es `true` (el valor predeterminado). Las llamadas a otros servicios solo existen con los transportes que usan sus API; si todo va por el bus, `service_calls` está vacío.

Con `Accept: text/plain`, las mismas cifras en el formato de texto de Prometheus:

```text
service_messages_published_last_hour 120
service_messages_consumed_last_hour 40
service_messages_retried_last_hour 0
service_messages_dead_lettered_last_hour 0
service_messages_reconnections_last_hour 0
service_queue_pending 18
service_queue_processing 6
service_queue_failed 0
service_calls_last_hour{service="file-manager"} 64
service_calls_failed_last_hour{service="file-manager"} 2
service_call_average_ms{service="file-manager"} 120
```

La ruta necesita una clave con `operations:read`; un recolector de métricas debe enviarla.

## Registros

Cada proceso escribe en su salida estándar. `SERVICE_LOG_LEVEL` fija cuánto: `INFO` por defecto en producción, `DEBUG` para investigar.

| Proceso | Líneas que conviene conocer |
|---|---|
| `api` | `Listening on port 3000`; `Loaded N service keys`; `The keys file could not be read; the previous keys stay: …`; cada `500` con su traza, para poder investigarlo |
| `worker` | `Started, polling from 500ms up to 5000ms`; una línea por trabajo terminado: `TRACK_PUBLICATION #123 — succeeded in 0.4s · 3 running · 12 left`; un error por cada trabajo que falló o se va a reintentar, con el motivo; `Recovered N process(es) whose lease had expired` tras la muerte de un worker; `Received SIGTERM, finishing the work in flight` y `Returned N unfinished process(es) to the queue` al apagarse. Los trabajos que se omitieron indican por qué en `DEBUG` |
| `subscriber` | `Taking orders and events from captioning.inbox on the exchange events`; `Ignored the order <type> <id>: <problem>` para un mensaje que no sigue su esquema; `Rejected the message <type> <id>: <reason>` para uno que no supera las comprobaciones de firma o de sellado |
| `publisher` | `Publishing to <host> on the exchange events` |

Todo proceso que arranca con una variable ausente o incorrecta se detiene de inmediato y registra `The <runtime> environment is not usable:` con todos los problemas.

Las llamadas a otros servicios también se registran en la base de datos (`operations.service_call`), con su nombre, su ruta sin identificadores ni consulta, su resultado y su duración, nunca su cuerpo.

## Auditoría

La API escribe una línea de auditoría por cada subtitulado nuevo pedido a través de ella (`request_captioning`), cada reintento de un idioma (`retry_language`), cada cancelación (`cancel_captioning`), cada decisión de revisión (`approve_captioning`, `retranscribe_captioning`, `reject_captioning`) y cada llamada rechazada (`unauthorized`, `forbidden`), con la identidad, la ruta o el subtitulado y el resultado. Las líneas se conservan en `operations.audit_log` durante `RETENTION_AUDIT_DAYS` (365).

## Qué se conserva y durante cuánto tiempo

El `worker` borra lo que ha superado su retención una vez cada `RETENTION_INTERVAL_MS` (una hora), en lotes de 5 000 filas para que ninguna sentencia mantenga un bloqueo grande.

| Dato | Tabla | Se conserva | Variable |
|---|---|---|---|
| Subtitulados terminados, con sus idiomas y su historial (y el texto del original mientras un idioma está fallido) | `captioning.captioning`, `captioning.track` | 30 días después de terminar | `RETENTION_REQUEST_DAYS` |
| Trabajos completados, cancelados u omitidos | `operations.process_queue` | 7 días | `RETENTION_FINISHED_JOB_DAYS` |
| Trabajos fallidos | `operations.process_queue` | 30 días | `RETENTION_FAILED_JOB_DAYS` |
| Llamadas a otros servicios | `operations.service_call` | 30 días | `RETENTION_SERVICE_CALL_DAYS` |
| Líneas de auditoría | `operations.audit_log` | 365 días | `RETENTION_AUDIT_DAYS` |
| Mensajes enviados, y mensajes recibidos y tratados | `resilientmq.outbox_events`, `resilientmq.inbox_events` | 7 días | `RETENTION_MESSAGE_DAYS` |
| Métricas de mensajería | `resilientmq.metric_events` | 30 días | `RETENTION_METRIC_DAYS` |
| Identificadores de los subtitulados que borró la retención, para que no se vuelvan a aceptar | `captioning.captioning_tombstone` | 365 días | `RETENTION_TOMBSTONE_DAYS` |
| Marcas de archivos y medios borrados, para un borrado que llega antes de lo que borra | `operations.deleted_record` | 24 horas | `DELETED_RECORD_RETENTION_MS` |

Con `EXISTING_AUTO_CAPTIONS=keep`, el recuerdo de qué archivos se subtitularon vive en los subtitulados: cuando la retención borra un subtitulado, su archivo puede volver a subtitularse.

## Qué vigilar

| Señal | Dónde | Significa |
|---|---|---|
| `notification_generated` | El bus, clave de enrutamiento `captioning.notification_generated` | Según `notification.kind`: `captioning_job_failed`, un trabajo agotó sus intentos e hizo fallar una pista o un subtitulado (`details` indica qué trabajo, qué subtitulado, qué idioma y por qué); `remote_cancel_undelivered`, no se pudo comunicar a los otros servicios, a través de su API, que un subtitulado terminó, tras cerca de un día de rondas (su transcripción o traducción pueden seguir en marcha y sus permisos de lectura funcionar hasta que caduquen); `service_access_denied`, otro servicio responde `401` o `403` a la clave de este, como mucho cada quince minutos por proceso |
| Subtitulados `failed` | `GET /v1/captionings?status=failed` | Lea el `failure.reason_code` de cada uno |
| Idiomas `failed` en subtitulados que se completaron | `GET /v1/captionings?language_status=failed`, o el evento `caption_failed` | Un subtitulado se completa cuando se guardó un idioma; lea el `failure` de cada idioma fallido y reinténtelo cuando se haya corregido la causa |
| `oldest_pending_seconds` de `CAPTIONING_START` | La cola | Cuánto tarda el worker en empezar los subtitulados; se envían enseguida al servicio de transcripción, que lleva su propia cola |
| Subtitulados en `needs_review` | `GET /v1/captionings?status=needs_review` con `captionings:read_all`, o el evento `captioning_review_required` | Subtitulados cuyas pistas están retenidas hasta que una persona decide; no tienen plazo y esperan indefinidamente. Véase [Revisar un subtitulado](page:guides/review-a-captioning) |
| `deadline_at` y `waiting_on` de los subtitulados en curso | `GET /v1/captionings/{uuid}`, o la lista por estado | Qué espera cada uno y hasta cuándo. Pasado su plazo, el `worker` vuelve a enviar una vez la orden de la etapa, y después la hace fallar con `<etapa>_timeout`; el registro del `worker` dice `Swept:` con cuántos se reenviaron, vencieron, se reconciliaron y se abandonaron |
| Subtitulados fallidos con `<etapa>_timeout` o `<etapa>_order_undelivered` | La lista por estado | Un servicio que dejó de responder, un mensaje perdido o un receptor sin cola enlazada |
| `service_calls[].failed` | Las métricas | Otro servicio falla a través de su API |
| `dead_lettered` | Las métricas, y la cola `ORDER_DEAD_LETTER_QUEUE` (`captioning.inbox.dead` por defecto) | Mensajes que no pudieron guardarse tras `ORDER_MAX_ATTEMPTS` |
| `Rejected the message` | El registro del `subscriber` | Un mensaje no superó las comprobaciones de firma o de sellado; su subtitulado puede quedarse donde estaba |
| El estado de salud de la API | `/health/ready` | La API llega a su base de datos |

### Alertas que configurar

| Alerta | Condición |
|---|---|
| Trabajo de subtitulado fallido | Cualquier `notification_generated` |
| Subtitulados que fallan | Más `captioning_failed` de lo habitual en una hora |
| Trabajo atascado | Subtitulados que fallan con `<etapa>_timeout`, o un subtitulado en curso cuyo `deadline_at` pasó hace más de `SWEEP_INTERVAL_MS` (el `worker` no está barriendo) |
| Clave rechazada | Cualquier `notification_generated` con `service_access_denied` |
| Revisiones pendientes | Subtitulados en `needs_review` más tiempo del que su equipo acordó para revisarlos |
| Mensajes muertos | `service_messages_dead_lettered_last_hour` por encima de cero, o mensajes en `ORDER_DEAD_LETTER_QUEUE` (`captioning.inbox.dead` por defecto) |
| Otro servicio que falla | `service_calls_failed_last_hour` creciente |
| API caída | `/health/ready` distinto de `200` |

## La cola de mensajes muertos

Un mensaje que no pudo guardarse tras `ORDER_MAX_ATTEMPTS` intentos (5) acaba en `ORDER_DEAD_LETTER_QUEUE` (`captioning.inbox.dead` por defecto). Suele deberse a una base de datos que estuvo caída más tiempo que `ORDER_MAX_ATTEMPTS` × `ORDER_RETRY_DELAY_MS`. Una vez corregida la causa, devuélvalos al `subscriber` con la orden `replay`, que se ejecuta una vez y termina:

```bash
node dist/main.replay.js --limit 1000
node dist/main.replay.js --type transcription.transcription_completed
```

Lee las mismas variables que el `subscriber` (`RABBITMQ_URL`, `ORDER_QUEUE`, `ORDER_DEAD_LETTER_QUEUE`, `EVENT_NAMESPACE`, la base de datos). Cada mensaje vuelve a la propia `ORDER_QUEUE`, no al exchange, de modo que ningún otro servicio lo recibe de nuevo; conserva su firma y pierde las cabeceras que contaban sus fallos; su línea en la bandeja de entrada, que quedó como fallida, se reabre para que se aplique y no se tome por un duplicado. Un mensaje se quita de la cola de mensajes muertos solo cuando el broker confirmó su vuelta. Con `--type`, los mensajes de otros tipos se quedan en la cola de mensajes muertos, que es lo que conviene cuando se comparte con otros servicios. En Kubernetes, ejecútelo como Job desde `etc/kubernetes/jobs/replay-dead-letters.yaml`, que ningún despliegue incluye. Mover los mensajes a mano con el shovel no funciona: sus líneas en la bandeja de entrada harían que parecieran ya tratados.
