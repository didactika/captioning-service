---
id: RQ
status: draft
origin: code
sourceOfTruth: code
---

# Catálogo de requisitos

## Funcionales

| ID | Requisito | Prioridad | Origen | Casos de uso |
| --- | --- | --- | --- | --- |
| RF-001 | El servicio subtitula por sí solo cada audio o vídeo nuevo que anuncia el gestor de archivos, a los `DEFAULT_TARGET_LANGUAGES`, cuando `AUTO_CAPTION` está activo. | Imprescindible | `CaptioningsService.fromFileAvailable` | UC-001 |
| RF-002 | Un solicitante puede pedir el subtitulado de un archivo, con su propio `request.uuid`, una `reference`, una prioridad, el idioma del habla, los idiomas de destino y `force`. | Imprescindible | `CaptioningsController.create` | UC-002 |
| RF-003 | Otro servicio puede pedir un subtitulado y cancelarlo con las órdenes `caption_file` y `cancel_captioning` del bus de mensajes. | Imprescindible | `OrderSubscriberService` | UC-003, UC-006 |
| RF-004 | El servicio consigue un permiso de lectura del audio, lo hace transcribir, escribe la pista original, la hace traducir y guarda cada pista en el gestor de archivos en WebVTT. | Imprescindible | `StartRunner`, `TranscriptReadyRunner`, `TranslationReadyRunner`, `TrackPublicationRunner` | UC-004 |
| RF-005 | El servicio nunca sustituye un subtítulo escrito por una persona, y conserva los subtítulos automáticos que guardó salvo que se pida con `force`, según `EXISTING_AUTO_CAPTIONS`. | Imprescindible | `TrackPublicationRunner`, `CaptioningsService.keeps` | UC-001, UC-004 |
| RF-006 | El servicio envía cada subtitulado enseguida y sigue su etapa (`transcription_requested`, `transcribing`, `transcribed`, `translation_requested`, `translating`); las colas son las de los servicios de transcripción y de traducción. | Imprescindible | `TRANSCRIPTION_MEDIA_ON_DEMAND` | UC-004 |
| RF-007 | Un solicitante puede leer un subtitulado con sus idiomas, su historial y las peticiones enviadas, y listar sus subtitulados por estado, `reference`, prefijo de la referencia, archivo, idioma de destino o estado de un idioma, página a página, con cada filtro servido por un índice. | Imprescindible | `CaptioningsService.get`, `list` | UC-005 |
| RF-008 | Un subtitulado se puede cancelar por HTTP, por orden o al borrar su archivo; el trabajo pedido a los demás servicios también se cancela. | Imprescindible | `CaptioningLedger.cancel`, `RemoteCancellationRunner` | UC-006 |
| RF-009 | El servicio publica `captioning_started`, `caption_published`, `caption_failed`, `caption_canceled`, `captioning_review_required`, `captioning_completed`, `captioning_failed`, `captioning_canceled` y `notification_generated`; cada evento sobre un idioma lo nombra por su uuid. | Imprescindible | `EventOutbox`, `EventPublisherService` | UC-003, UC-006, UC-007, UC-009, UC-010 |
| RF-010 | El operador elige cómo llega el servicio a los demás: a transcripción y traducción por el bus, por su API o por ambos (`SERVICES_TRANSPORT`), y al gestor de archivos por el bus o por su API (`FILE_MANAGER_TRANSPORT`). | Imprescindible | `Dispatcher`, `FileManagerOrders` | UC-004 |
| RF-011 | El operador puede leer la salud, la cola y las métricas como JSON o texto de Prometheus. | Imprescindible | `OperationsController` | UC-007 |
| RF-012 | El servicio borra subtitulados, trabajos, registros de llamadas, entradas de auditoría, mensajes y métricas cuando superan su retención. | Imprescindible | `RetentionRunner` | UC-007 |
| RF-013 | El operador puede crear claves de servicio y las claves que firman y sellan los mensajes con el comando `keys`. | Imprescindible | `main.keys` | UC-008 |
| RF-014 | Cuando la transcripción o una traducción informa de tramos que no pudo hacer bien, el servicio los guarda con sus tiempos y retiene las pistas afectadas en vez de guardarlas, hasta que una persona decide. | Imprescindible | `TranscriptReadyRunner`, `TranslationReadyRunner`, `CaptioningLedger.trackReady`, `reviewRequired` | UC-004, UC-009 |
| RF-015 | Un revisor puede listar los subtitulados que esperan una revisión, ver qué comprobar, leer el texto retenido y aprobarlos (se guardan las pistas retenidas), devolverlos a la transcripción, con un modo de transcripción y una región más larga cuando los pide, o rechazarlos. | Imprescindible | `CaptioningsController.approve`, `retranscribe`, `reject`, `content`; `GET /v1/captionings?status=needs_review` | UC-005, UC-009 |
| RF-016 | Cada idioma de un subtitulado es un registro con su propio uuid, estado, historial, fallo e intentos; un subtitulado termina `completed` cuando al menos un idioma se guardó o se conservó y `failed` cuando ninguno, y cada idioma conserva su propio resultado. | Imprescindible | `CaptioningLedger.close`, `CaptioningViews.language` | UC-004, UC-005 |
| RF-017 | Un solicitante puede pedir de nuevo un idioma fallido de su subtitulado: una traducción se vuelve a traducir desde el texto del habla, el original se vuelve a guardar, y un subtitulado que había terminado se reabre y vuelve a terminar. | Imprescindible | `CaptioningsController.retry`, `CaptioningLedger.languageRetried`, `RetranslationRunner` | UC-010 |

## No funcionales

| ID | Atributo de calidad | Requisito | Medida | Prioridad |
| --- | --- | --- | --- | --- |
| RNF-001 | Respeto del trabajo de las personas | Ningún camino del servicio sustituye un subtítulo cuyo origen es `manual`. | Cada pista se escribe con una condición; probado por la API y por el bus | Imprescindible |
| RNF-002 | Fiabilidad | Cada paso es un trabajo de una cola en PostgreSQL, que se reintenta con esperas crecientes; los mensajes se aplican una sola vez, en cualquier orden. | Trabajos reservados con `FOR UPDATE SKIP LOCKED` bajo una reserva con plazo; probado con los eventos de la traducción en todos los órdenes | Imprescindible |
| RNF-003 | Contención | Solo hay unos pocos permisos de lectura abiertos a la vez. | Por el bus el medio se da solo cuando el servicio de transcripción lo pide, con un permiso de `MEDIA_GRANT_SECONDS` (una hora); ese servicio pide a la vez tantos como ranuras tiene su motor. | Imprescindible |
| RNF-004 | Mínima exposición de los medios | El servicio nunca lee los medios. | Entrega al servicio de transcripción un permiso de lectura corto de una variante, que puede viajar sellado | Imprescindible |
| RNF-005 | Flexibilidad de despliegue | A los demás servicios se puede llegar por el bus, por sus API o por ambos. | `SERVICES_TRANSPORT`, `FILE_MANAGER_TRANSPORT`; probado sin un solo mensaje en el bus | Recomendable |
| RNF-006 | Seguridad | Todas las rutas salvo las de salud necesitan una clave de servicio o un token con su permiso; los mensajes se pueden firmar, comprobar y llevar campos sellados. | `AuthGuard`, `@RequireScope`, `EVENT_SIGNATURE_CHECK`, `EVENT_ENCRYPTION_CHECK` | Imprescindible |
| RNF-007 | Trazabilidad | Cada subtitulado guarda su historial y los identificadores de las peticiones que envió. | `captioning.history`, `transcription_uuid`, `translation_uuid` | Imprescindible |
| RNF-008 | Operabilidad | Cada proceso valida solo las variables que lee y se detiene al arrancar con todos los problemas listados. | `src/config/environment.validator.ts` | Imprescindible |
| RNF-009 | Interoperabilidad | La API HTTP sigue OpenAPI 3.1 y los mensajes AsyncAPI 3.0, y las pruebas contrastan el servicio con ambos. | `docs/api/openapi.yaml`, `docs/api/asyncapi.yaml`, `tests/contract/` | Imprescindible |
| RNF-010 | Seguridad de los subtítulos publicados | Ningún subtítulo con un tramo del que informó la transcripción o una traducción se guarda sin la decisión de una persona, y un subtitulado que espera esa decisión nunca caduca. | Solo `approve` encola el guardado de las pistas retenidas; `needs_review` no tiene plazo; probado en `tests/integration/review.spec.ts` | Imprescindible |
