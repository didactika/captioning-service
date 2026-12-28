---
id: MAP
status: draft
origin: code
sourceOfTruth: code
---

# Mapa del código

| Elemento del modelo | Tipo | Ubicación en el código | Verificado |
| --- | --- | --- | --- |
| Subtitulado, Pista, Parte del resultado | tablas | `src/database/prisma/schemas/captioning.prisma` | sí |
| Trabajo | tabla | `src/database/prisma/schemas/operations.prisma` (`process_queue`) | sí |
| Mensaje | tablas | `src/database/prisma/schemas/resilientmq.prisma` | sí |
| Entrada y lectura de subtitulados | clase | `src/modules/captionings/captionings.service.ts` | sí |
| Cambios de estado de un subtitulado | clase | `src/modules/captionings/captioning-ledger.ts` | sí |
| Conjuntos de estados (con plazo, activos, finales; pistas abiertas, sin terminar, finales) | constantes | `src/modules/captionings/captioning-statuses.ts` | sí |
| Revisión de un subtitulado: lo informado, pistas retenidas, decisiones, opciones de transcripción | tipos, clase | `src/types/captionings/review.types.d.ts`, `src/modules/captionings/captioning-ledger.ts` (`trackReady`, `reviewRequired`, `approved`, `retranscribed`, `rejected`) | sí |
| Registros de idioma: uuid, historial, eventos, reintento, texto conservado | clase, tipos | `src/modules/captionings/captioning-ledger.ts` (`languageRetried`, `moveTracks`, `stepped`, `failTracks`, `closeTracks`, `close`, `releaseText`), `src/modules/captionings/request-uuids.ts`, `src/types/captionings/captioning-ledger.types.d.ts` | sí |
| Retraducción de un idioma reintentado | ejecutor | `src/modules/work/retranslation.runner.ts` | sí |
| Nombres de las peticiones a los demás servicios | clase | `src/modules/captionings/request-uuids.ts` | sí |
| Plazos de un subtitulado | clase | `src/modules/worker/captioning-sweeper.ts` | sí |
| Lo que dicen los demás servicios | clase | `src/modules/captionings/inbound.service.ts` | sí |
| Espejo del estado de los archivos | tabla, clase | `src/database/prisma/schemas/mirror-file-manager.prisma`, `src/modules/captionings/file-mirror.ts` | sí |
| Marcas de los registros borrados de los espejos | tabla, clase | `src/database/prisma/schemas/operations.prisma` (`deleted_record`), `src/modules/captionings/deleted-record.service.ts` | sí |
| La variante que pide cada permiso de lectura | constante | `src/modules/clients/file-manager.rendition.ts` | sí |
| Si un archivo puede subtitularse | clase | `src/modules/work/file-availability.ts` | sí |
| Reloj de la base de datos | clase | `src/database/database-clock.ts` | sí |
| API HTTP | controladores | `src/modules/captionings/captionings.controller.ts`, `src/modules/operations/operations.controller.ts` | sí |
| Órdenes y eventos recibidos | clase | `src/modules/orders/order-subscriber.service.ts` | sí |
| Ejecutores de un subtitulado | clases | `src/modules/work/` | sí |
| Clientes de los demás servicios | clases | `src/modules/clients/` | sí |
| Pistas, nombres y huellas | clases | `src/modules/tracks/` | sí |
| Bandeja de salida y publicador | clases | `src/modules/events/event-outbox.ts`, `event-publisher.service.ts` | sí |
| Firmas y campos sellados | clases | `src/modules/events/security/` | sí |
| Cola de trabajos | clase | `src/modules/queue/process-queue.service.ts` | sí |
| Worker y retención | clases | `src/modules/worker/service.worker.ts`, `runners/retention.runner.ts` | sí |
| Credenciales y permisos | clases | `src/modules/auth/` | sí |
| Configuración por proceso | esquemas | `src/config/schemas/` | sí |
| Contrato de la API HTTP | fichero | `docs/api/openapi.yaml` | sí |
| Contrato de los mensajes | fichero | `docs/api/asyncapi.yaml` | sí |
