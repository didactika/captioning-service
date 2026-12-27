---
title: Compatibilidad
summary: Las versiones de Node.js, PostgreSQL, RabbitMQ y de los contratos de la API y de los mensajes con las que funciona el servicio, qué necesita de los otros servicios y cómo actualizar.
order: 50
---

Esta página describe la rama `main` del repositorio. La última versión publicada, `1.0.0`, y sus imágenes no incluyen los cambios que `CHANGELOG.md` enumera como no publicados.

## Entorno de ejecución e infraestructura

| Componente | Versión | Notas |
|---|---|---|
| Node.js | 20.19 o posterior | Las imágenes usan `node:24-alpine`, y la integración continua se ejecuta con Node.js 24 |
| PostgreSQL | 17 | La versión del archivo de Compose y de las pruebas |
| RabbitMQ | 4 | La versión del archivo de Compose y de las pruebas. No hace falta cuando ambos transportes son `api` y los eventos están desactivados |

## Contratos

| Contrato | Versión | Archivo |
|---|---|---|
| API HTTP, bajo `/v1` | OpenAPI 3.1.0, versión del contrato 1.0.0 | [Documento OpenAPI](asset:api/openapi.yaml) |
| Mensajes | AsyncAPI 3.0.0, versión del contrato 1.0.0 | [Documento AsyncAPI](asset:api/asyncapi.yaml) |

La versión del contrato no cambia con los cambios incompatibles aún no publicados: lea `CHANGELOG.md` antes de actualizar un cliente.

## Los otros servicios

El repositorio no indica ninguna versión de los servicios gestor de archivos, de transcripción y de traducción. Lo que exige es lo que cada uno debe saber hacer:

| Servicio | Debe aceptar | En caso contrario |
|---|---|---|
| Gestor de archivos | La variante `audio` en un permiso de lectura a través de su API | No se puede pedir un permiso de lectura a través de su API |
| Gestor de archivos | Bibliotecas nombradas como `{provider, external_id}` en sus eventos y en su API | No se puede leer `file.library` |
| Gestor de archivos | La orden `read_attachment`, con el gestor de archivos en el bus y `EXISTING_MANUAL_CAPTIONS=use` | Configure `EXISTING_MANUAL_CAPTIONS=ignore` |
| Gestor de archivos | La orden `revoke_read_grant`, con `FILE_MANAGER_REVOKES_BY_BUS=true` | Póngala en `false` |
| Transcripción | La orden `provide_media`, por el bus | Configure `TRANSCRIPTION_MEDIA_ON_DEMAND=false` |
| Transcripción | Las opciones `transcript_mode` y `region_max_seconds` | Una nueva transcripción que las pide falla con `transcription_option_unsupported` |

Para la traducción, el repositorio no exige nada más que su contrato.

## Actualizar desde la 1.0.0

1. Lea la sección `Unreleased` de `CHANGELOG.md`.
2. Adapte los clientes de la API y los consumidores de los eventos. Entre los cambios incompatibles: desaparece `completed_with_failures`, `tracks` pasa a llamarse `languages`, `GET /v1/captionings` responde una página HAL (`data`, `pagination`, `_links`), `file.library` es un objeto, los códigos de fallo ahora son `<etapa>_<causa>`, hay estados nuevos y para cancelar un subtitulado hay que ser su propietario.
3. Actualice la configuración:

   | Antes | Ahora |
   |---|---|
   | `TRANSCRIPTION_MAX_IN_FLIGHT`, `TRANSLATION_MAX_IN_FLIGHT` | Eliminadas |
   | `RETENTION_DELETED_RECORD_DAYS` | Eliminada |
   | `RETENTION_OUTBOUND_CALL_DAYS` | `RETENTION_SERVICE_CALL_DAYS` |
   | Métrica `outbound_calls` | `service_calls` |

4. Detenga el `subscriber` y el `worker`: la migración `20261216235000_mirror_deleted_record` renombra una columna en la que escriben.
5. Ejecute la imagen de migración de la versión nueva. La `1.0.0` tiene dos migraciones y `main` añade 19.
6. Arranque los procesos nuevos.

Dos migraciones pueden detenerse, e indican por qué:

| Migración | Se detiene cuando | Qué hacer |
|---|---|---|
| `20261215100000_drop_deleted_record` | `operations.deleted_record` tiene filas | Averigüe de dónde vienen antes de ejecutarla de nuevo |
| `20261216100100_one_active_captioning_per_file` | Un archivo tiene dos subtitulados en curso | Cancele los que sobren y ejecútela de nuevo |

Resultado esperado: la migración termina sin errores y `GET /health/ready` responde `200`.
