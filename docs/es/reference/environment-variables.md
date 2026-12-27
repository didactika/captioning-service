---
title: Variables de entorno
summary: Todas las variables de los cuatro procesos, de la migración y del archivo de Compose, con su valor predeterminado, quién la lee, los valores que acepta y cuándo cambiarla.
order: 10
---

El servicio se configura solo mediante variables de entorno. Esta página las enumera todas.

Cómo leer las tablas:

- **Lo leen** indica los procesos que usan la variable: `api`, `worker`, `subscriber`, `publisher`, `migrate` (la imagen de migración) o `keys` (el comando que crea claves). «Todos» significa los cuatro procesos. Cada proceso valida solo los grupos de variables que necesita, y nunca pide una variable que no usa.
- **Valor predeterminado** es el valor que se usa cuando la variable no está configurada. Un valor vacío cuenta como no configurado. «Ninguno» significa que no hay valor predeterminado; «obligatoria» significa que el proceso no arranca sin ella.
- Cada proceso comprueba sus variables al arrancar. Con un valor ausente o incorrecto, se detiene de inmediato e indica todos los problemas.
- Las listas se escriben como valores separados por comas, sin que importen los espacios a su alrededor.
- Los valores de sí o no se escriben `true` o `false`.

En la configuración de Compose, cada proceso lee `captioning-service.env`. En Kubernetes, proceden del config map `captioning-service-config` y del secreto `captioning-service-env`.

## Servicio

| Variable | Valor predeterminado | Lo leen | Valores | Qué hace |
|---|---|---|---|---|
| `SERVICE_NAME` | `captioning-service` | Todos, `keys` | Texto | El nombre del servicio. No cambia ningún comportamiento en esta versión |
| `SERVICE_ENVIRONMENT` | `production` | Todos, `keys` | `development`, `test`, `production` | El tipo de entorno. Fija el nivel de registro predeterminado y, fuera de `production`, los procesos también leen un archivo `.env`. La imagen fija `production`; manténgalo así en cualquier despliegue |
| `SERVICE_LOG_LEVEL` | `INFO` en producción, `DEBUG` en otro caso | Todos, `keys` | `ERROR`, `WARN`, `INFO`, `DEBUG`, `VERBOSE`, `NONE` | Cuánto escribe cada proceso en su registro. Súbalo a `DEBUG` para investigar un problema, lo que también muestra por qué se omitieron trabajos; `NONE` silencia el registro |

Cada proceso fija `RUNTIME_NAME` por sí mismo al arrancar, en `api`, `worker`, `subscriber` o `publisher`; no la configure. La imagen fija `NODE_ENV=production`.

## Base de datos

| Variable | Valor predeterminado | Lo leen | Valores | Qué hace |
|---|---|---|---|---|
| `DATABASE_URL` | Se construye a partir de las variables `DB_*` | Todos, `migrate` | Una dirección que empieza por `postgres://` o `postgresql://` | La base de datos PostgreSQL del servicio. Configúrela, o configure las variables `DB_*` siguientes |
| `DB_HOST` | `localhost` | Todos, `migrate` | Nombre de host | Host de la base de datos; solo se usa cuando `DATABASE_URL` no está configurada |
| `DB_PORT` | `5432` | Todos, `migrate` | Puerto | Puerto de la base de datos; solo se usa cuando `DATABASE_URL` no está configurada |
| `DB_NAME` | `captioning` | Todos, `migrate` | Texto | Nombre de la base de datos; solo se usa cuando `DATABASE_URL` no está configurada |
| `DB_USERNAME` | `postgres` | Todos, `migrate` | Texto | Usuario; solo se usa cuando `DATABASE_URL` no está configurada |
| `DB_PASSWORD` | `postgres` | Todos, `migrate` | Texto | Contraseña; solo se usa cuando `DATABASE_URL` no está configurada. Cámbiela siempre |
| `DB_PGBOUNCER` | Sin configurar | Todos, `migrate` | `true` | Configúrela cuando `DB_HOST` sea un PgBouncer en modo transacción. Solo se escribe en la dirección cuando `DATABASE_URL` no está configurada. Cada conexión se abre con `jit=off` salvo detrás de un PgBouncer (esta variable, o `pgbouncer=true` en `DATABASE_URL`), que rechaza esa opción de arranque: allí, desactive JIT para el rol (`ALTER ROLE ... SET jit = off`) |
| `DB_CONNECTION_LIMIT` | `10` | Todos, `migrate` | Número entero, al menos 1 | El número máximo de conexiones del grupo de cada proceso. Se toma de esta variable, si no de `connection_limit` en `DATABASE_URL` y, si no, es 10. Súbalo para un `worker` con un `WORKER_CONCURRENCY` alto. También se escribe en la dirección compuesta, que usa la migración |
| `DB_POOL_TIMEOUT` | `20` | Todos, `migrate` | Segundos, al menos 0 | Cuánto espera una consulta a una conexión libre del grupo; `0` espera sin límite. Se toma de esta variable, si no de `pool_timeout` en `DATABASE_URL` y, si no, es 20. También se escribe en la dirección compuesta |
| `DB_TRANSACTION_MAX_WAIT_MS` | `30000` | Todos | Número entero, al menos 1 | Espera máxima para iniciar una transacción de base de datos |
| `DB_TRANSACTION_TIMEOUT_MS` | `300000` | Todos | Número entero, al menos 1 | Duración máxima de una transacción de base de datos |

## API

| Variable | Valor predeterminado | Lo leen | Valores | Qué hace |
|---|---|---|---|---|
| `PUBLIC_BASE_URL` | Obligatoria | `api` | Una dirección `http://` o `https://` | La dirección a través de la que los clientes llegan al servicio. Construye el `type` de cada error, como `https://captioning.example.org/problems/not-found`. Se elimina la barra final |
| `APP_PORT` | `3000` | `api` | De 1 a 65535 | Puerto en el que escucha la API |
| `RATE_LIMIT_PER_MINUTE` | `600` | `api` | Número entero, al menos 1 | Peticiones por minuto permitidas a una identidad, y autenticaciones fallidas por minuto permitidas a una dirección. Por encima, la API responde `429 rate_limited` |
| `BODY_LIMIT_BYTES` | `16777216` | `api` | Número entero, al menos 1024 | Cuerpo de petición más grande, 16 MiB por defecto. Los cuerpos de esta API son pequeños; puede reducirlo si lo desea |
| `TRUST_PROXY` | `false` | `api` | `true`, `false` | Leer la dirección del cliente de las cabeceras que añade un proxy inverso. Fíjela en `true` solo cuando la API esté detrás de un proxy que usted controle; de lo contrario, quien llama podría falsificar su dirección. El ejemplo de Kubernetes fija `true` |
| `CORS_ORIGINS` | Vacía | `api` | Orígenes separados por comas | Orígenes web cuyas páginas pueden llamar a la API desde un navegador. Vacía, ese acceso queda desactivado |
| `EXTENSION_MODULES` | Vacía | `api` | Nombres separados por comas | Módulos de extensión que se cargan desde `src/modules/extensions/<name>/`. El servicio no incluye ninguno; déjela vacía salvo que haya construido los suyos |
| `CONTRACTS_DIR` | `docs/api` | `api` | Un directorio | De dónde se leen `openapi.yaml` y `asyncapi.yaml` para servirlos en `/v1/openapi.*` y `/v1/asyncapi.*`. La imagen los lleva en el lugar por defecto |
| `OPERATIONS_CACHE_SECONDS` | `15` | `api` | De 0 a 3600 | Cuánto se conservan los contadores de `/v1/operations/queue` y `/v1/operations/metrics` antes de volver a contarlos, en cada proceso; `0` cuenta cada vez |

## Acceso

| Variable | Valor predeterminado | Lo leen | Valores | Qué hace |
|---|---|---|---|---|
| `AUTH_KEYS_FILE` | Ninguno | `api` | Ruta de un archivo | El archivo JSON de claves de servicio. Debe configurarse al menos esta o `AUTH_JWT_ISSUER`. Los ejemplos usan `/run/secrets/captioning-service/keys.json` |
| `AUTH_KEYS_RELOAD_SECONDS` | `30` | `api` | Número entero, al menos 1 | Con qué frecuencia, como máximo, se comprueba si ha cambiado el archivo de claves. Un valor más bajo hace que una clave revocada deje de funcionar antes |
| `AUTH_JWT_ISSUER` | Ninguno | `api` | Texto | El emisor de los tokens aceptados, que se compara con el claim `iss`. Configurarla activa los tokens |
| `AUTH_JWT_AUDIENCE` | Ninguno | `api` | Texto | La audiencia que deben indicar los tokens, que se compara con `aud`. Obligatoria con `AUTH_JWT_ISSUER` |
| `AUTH_JWT_JWKS_URL` | Ninguno | `api` | Una dirección `http://` o `https://` | Dónde publica el emisor sus claves públicas. Con `AUTH_JWT_ISSUER` es obligatoria esta o `AUTH_JWT_PUBLIC_KEY_FILE` |
| `AUTH_JWT_PUBLIC_KEY_FILE` | Ninguno | `api` | Ruta de un archivo | Un archivo con la clave pública del emisor, como JWKS o PEM. Úsela cuando el servicio no pueda llegar al emisor |
| `AUTH_JWT_ALGORITHMS` | `RS256,PS256,ES256,EdDSA` | `api` | Nombres separados por comas | Algoritmos de firma aceptados. Redúzcalos al que use su emisor |
| `AUTH_JWT_SCOPE_CLAIM` | `scope` | `api` | Texto | Nombre del claim que lleva los ámbitos. Cámbiela cuando su emisor use otro nombre |

## Subtitulado

| Variable | Valor predeterminado | Lo leen | Valores | Qué hace |
|---|---|---|---|---|
| `AUTO_CAPTION` | `true` | `api`, `worker`, `subscriber` | `true`, `false` | Subtitular cada medio nuevo que anuncia el gestor de archivos con `file_available`. Con `false`, cada subtitulado se pide a través de la API o de la orden `caption_file`. Actúa sobre ella el `subscriber` |
| `CAPTION_MEDIA_TYPES` | `video/,audio/` | `api`, `worker`, `subscriber` | Prefijos separados por comas | Tipos de medio que se subtitulan por sí solos: un archivo cuyo tipo de medio empieza por uno de ellos. Redúzcala, por ejemplo a `video/`, para no tocar los archivos de audio |
| `DEFAULT_TARGET_LANGUAGES` | Vacía | `api`, `worker`, `subscriber` | Códigos de idioma separados por comas | Los idiomas a los que se subtitula cada archivo, además del de su voz, cuando una solicitud no indica ninguno y para cada medio nuevo. Vacía, solo se obtiene la pista original. Los códigos se convierten a minúsculas |
| `CAPTION_KEY_TEMPLATE` | `{language}-auto` | `api`, `worker`, `subscriber` | Texto de 1 a 100 caracteres con `{language}` | La clave de cada pista automática en el gestor de archivos: `es-auto`. Debe contener `{language}` y dar claves de letras, dígitos y `_ . : -`, que empiecen por una letra o un dígito; se comprueba al arrancar con `es` y `pt-br`. Cámbiela para nombrar las pistas de otro modo; las pistas ya guardadas conservan sus nombres |
| `CAPTION_LABEL_TEMPLATE` | `{language_name} (auto)` | `api`, `worker`, `subscriber` | Texto de 1 a 120 caracteres | La etiqueta de cada pista automática: `Español (auto)`. `{language}` es el código y `{language_name}`, el nombre del idioma en ese idioma. En un archivo de entorno, ponga el valor entre comillas por el espacio |
| `EXISTING_AUTO_CAPTIONS` | `replace` | `api`, `worker`, `subscriber` | `replace`, `keep` | Qué hace un subtitulado nuevo con los subtítulos automáticos que tiene un archivo. `replace`: se sustituyen. `keep`: un archivo cuyos subtítulos automáticos guardó este servicio solo se subtitula de nuevo con `force: true`; la API responde `409 auto_captions_exist`, la orden termina en `captioning_failed` y un medio anunciado de nuevo no se toca |
| `EXISTING_MANUAL_CAPTIONS` | `use` | `api`, `worker`, `subscriber` | `use`, `ignore` | `use`: si el archivo tiene un subtítulo escrito por una persona en el idioma de la voz, los demás idiomas se traducen desde él y no se escribe ninguna pista automática en ese idioma; con `source_language` no se transcribe nada. `ignore`: el audio se transcribe siempre. Véase [Pistas e idiomas](../concepts/tracks-and-languages.md) |
| `MANUAL_CAPTION_WAIT_SECONDS` | `300` | `worker` | De 1 a 86400 | Con `FILE_MANAGER_TRANSPORT=bus`, cuánto se espera la respuesta a `read_attachment`; después, el subtitulado sigue desde la transcripción |
| `MAX_TARGETS` | `20` | `api`, `worker`, `subscriber` | De 1 a 200 | El número máximo de idiomas de destino de un subtitulado. La API rechaza más con `422 too_many_languages`; una orden termina en `captioning_failed` con `request_too_many_languages`; el subtitulado automático usa los primeros `MAX_TARGETS` de `DEFAULT_TARGET_LANGUAGES` |
| `MEDIA_GRANT_RENEWALS` | `2` | `api`, `worker`, `subscriber` | De 0 a 20 | Cuántas veces se vuelve a pedir un permiso de lectura: después de que el servicio de transcripción responda `media_access_denied`, o después de que el gestor de archivos rechace un permiso con un motivo reintentable. Tras la última, el subtitulado falla |
| `TIMEOUT_WAITING_SECONDS` | `21600` | `api`, `worker`, `subscriber` | 60 o más | Cuánto puede estar un subtitulado en `waiting` sin avanzar (un permiso de lectura, el subtítulo de una persona, su trabajo de inicio) |
| `TIMEOUT_TRANSCRIPTION_REQUESTED_SECONDS` | `259200` | `api`, `worker`, `subscriber` | 60 o más | Cuánto puede esperar en la cola del servicio de transcripción sin avanzar. Generoso: esa cola puede durar horas. `media_requested` lo vuelve a empezar |
| `TIMEOUT_TRANSCRIBING_SECONDS` | `43200` | `api`, `worker`, `subscriber` | 60 o más | Cuánto puede durar una transcripción sin avanzar (`language_detected`, una parte del resultado) |
| `TIMEOUT_TRANSCRIBED_SECONDS` | `21600` | `api`, `worker`, `subscriber` | 60 o más | Cuánto puede esperar la transcripción a que se pida la traducción |
| `TIMEOUT_TRANSLATION_REQUESTED_SECONDS` | `259200` | `api`, `worker`, `subscriber` | 60 o más | Cuánto puede esperar en la cola del servicio de traducción sin avanzar |
| `TIMEOUT_TRANSLATING_SECONDS` | `43200` | `api`, `worker`, `subscriber` | 60 o más | Cuánto puede durar una traducción sin una parte de un resultado |
| `TIMEOUT_PUBLISHING_SECONDS` | `21600` | `api`, `worker`, `subscriber` | 60 o más | Cuánto pueden quedar sin respuesta los guardados de las pistas. Pasado cualquiera de estos plazos, la orden de la etapa se vuelve a enviar una vez; pasado el siguiente, la etapa falla con `<etapa>_timeout`. `needs_review` no tiene plazo: espera a una persona |

## Transportes y espacios de nombres

Estas variables las validan `api`, `worker` y `subscriber`; dé a los tres procesos los mismos valores. Una cancelación, que puede aplicar cualquiera de ellos, decide a partir de `SERVICES_TRANSPORT` si envía órdenes de cancelación o pone en cola un trabajo `REMOTE_CANCELLATION`.

| Variable | Valor predeterminado | Lo leen | Valores | Qué hace |
|---|---|---|---|---|
| `SERVICES_TRANSPORT` | `bus` | `api`, `worker`, `subscriber` | `bus`, `api`, `both` | Cómo se llega a los servicios de transcripción y de traducción: órdenes y eventos, su API con consulta periódica, u órdenes con la API como alternativa. Véase [Transportes](page:concepts/transports). Con `api` o `both`, el `worker` necesita `TRANSCRIPTION_URL` y `TRANSLATION_URL` |
| `FILE_MANAGER_REVOKES_BY_BUS` | `false` | `api`, `worker`, `subscriber` | `true`, `false` | Con `FILE_MANAGER_TRANSPORT=bus`, revoca los permisos de lectura de un subtitulado que terminó con la orden `revoke_read_grant`, en la misma transacción que lo termina. Actívela cuando el contrato del gestor de archivos desplegado liste esa orden. Desactivada, los permisos se revocan por la API del gestor de archivos cuando hay `FILE_MANAGER_URL` y, si no, caducan tras `MEDIA_GRANT_SECONDS` |
| `FILE_MANAGER_TRANSPORT` | `bus` | `api`, `worker`, `subscriber` | `bus`, `api` | Cómo se llega al gestor de archivos: con las órdenes `issue_read_grant`, `read_attachment` y `store_attachment` en el bus, o por su API. El `subscriber` vincula las respuestas del gestor de archivos solo con `bus`. Con `api`, el `worker` necesita `FILE_MANAGER_URL` |
| `FILE_MANAGER_EVENT_NAMESPACE` | `file-manager` | `api`, `worker`, `subscriber` | Letras minúsculas, dígitos, `.`, `-`, `_` | El espacio de nombres del gestor de archivos en el bus: las claves de enrutamiento de sus eventos y de las órdenes que se le envían. Debe ser igual a su `EVENT_NAMESPACE` |
| `TRANSCRIPTION_EVENT_NAMESPACE` | `transcription` | `api`, `worker`, `subscriber` | Igual | El espacio de nombres del servicio de transcripción. También es el espacio de nombres cuya clave de destinatario sella `media.url` |
| `TRANSLATION_EVENT_NAMESPACE` | `translation` | `api`, `worker`, `subscriber` | Igual | El espacio de nombres del servicio de traducción |

## Los otros servicios

El `worker` comprueba estas variables al arrancar, junto con los transportes y `EVENTS_ENABLED`, y no arranca cuando:

- `FILE_MANAGER_TRANSPORT=api` y falta `FILE_MANAGER_URL`;
- `FILE_MANAGER_REVOKES_BY_BUS=true` y `FILE_MANAGER_TRANSPORT` no es `bus`;
- `SERVICES_TRANSPORT` es `api` o `both` y falta `TRANSCRIPTION_URL` o `TRANSLATION_URL`;
- `EVENTS_ENABLED=false` mientras `SERVICES_TRANSPORT` no es `api` o `FILE_MANAGER_TRANSPORT` no es `api`.

| Variable | Valor predeterminado | Lo leen | Valores | Qué hace |
|---|---|---|---|---|
| `FILE_MANAGER_URL` | Ninguno | `worker` | Una dirección `http://` o `https://` | La API del gestor de archivos. Obligatoria con `FILE_MANAGER_TRANSPORT=api`; con `bus` se usa solo para revocar permisos mientras `FILE_MANAGER_REVOKES_BY_BUS` sea `false` |
| `FILE_MANAGER_KEY_FILE` | Ninguno | `worker` | Ruta de un archivo | Archivo con la clave de servicio que dio el gestor de archivos a este servicio, con `files:read`, `grants:create` y `attachments:write`. Se lee al arrancar el `worker`, siempre que `FILE_MANAGER_URL` tiene valor |
| `FILE_MANAGER_KEY` | Ninguno | `worker` | Texto | La propia clave, que se lee cuando `FILE_MANAGER_URL` tiene valor y `FILE_MANAGER_KEY_FILE` no. Prefiera el archivo |
| `TRANSCRIPTION_URL` | Ninguno | `worker` | Una dirección `http://` o `https://` | La API del servicio de transcripción. Obligatoria con `SERVICES_TRANSPORT` `api` o `both` |
| `TRANSCRIPTION_KEY_FILE` | Ninguno | `worker` | Ruta de un archivo | Archivo con la clave del servicio de transcripción, con `transcriptions:read` y `transcriptions:write`. Solo se lee con `SERVICES_TRANSPORT` `api` o `both` |
| `TRANSCRIPTION_KEY` | Ninguno | `worker` | Texto | La propia clave; solo se lee con `api` o `both` y cuando `TRANSCRIPTION_KEY_FILE` no está configurada |
| `TRANSLATION_URL` | Ninguno | `worker` | Una dirección `http://` o `https://` | La API del servicio de traducción. Obligatoria con `SERVICES_TRANSPORT` `api` o `both` |
| `TRANSLATION_KEY_FILE` | Ninguno | `worker` | Ruta de un archivo | Archivo con la clave del servicio de traducción, con `translations:read` y `translations:write`. Solo se lee con `SERVICES_TRANSPORT` `api` o `both` |
| `TRANSLATION_KEY` | Ninguno | `worker` | Texto | La propia clave; solo se lee con `api` o `both` y cuando `TRANSLATION_KEY_FILE` no está configurada |
| `SERVICE_TIMEOUT_MS` | `60000` | `worker` | Número entero, al menos 1000 | Espera máxima de una llamada a otro servicio. Una llamada que tarda más cuenta como fallida y se vuelve a intentar |
| `POLL_INTERVAL_MS` | `15000` | `worker` | Número entero, al menos 100 | Con `api` y `both`: con qué frecuencia se lee una transcripción o una traducción, más hasta la mitad de ese valor al azar. Un valor más bajo da resultados antes y más llamadas. Una solicitud remota con más de diez veces esta antigüedad se lee cada décima parte de su edad |
| `POLL_MAX_INTERVAL_MS` | `600000` | `worker` | Número entero, al menos 100 | La espera más larga entre dos lecturas de una solicitud remota, sea cual sea su antigüedad |
| `POLL_FALLBACK_MS` | `600000` | `worker` | Número entero, al menos 1000 | Con `both`: cuánto tiempo tienen los eventos antes de que se consulte la API. Fíjela por encima de lo que tardan la mayoría de las transcripciones, para que la consulta solo recupere mensajes perdidos |
| `MEDIA_GRANT_SECONDS` | `3600` | `worker` | De 60 a 604800 | Vida de un permiso de lectura del audio, una hora por defecto. Debe cubrir el tiempo que una transcripción puede esperar en la cola del servicio de transcripción antes de leer el audio. Redúzcala para acortar la vida de la dirección |
| `TRANSCRIPTION_MEDIA_ON_DEMAND` | `true` | `worker` | `true`, `false` | Por el bus, `transcribe_media` va sin la dirección del medio; el servicio de transcripción la pide con `media_requested` cuando le llega el turno, y entonces se obtiene un permiso de lectura de `MEDIA_GRANT_SECONDS` y se da con `provide_media`. Solo hay unos pocos permisos abiertos a la vez. `false`: el permiso se obtiene antes y se envía con la orden (para un servicio de transcripción sin `provide_media`) |
| `DELETED_RECORD_RETENTION_MS` | `86400000` | `api`, `worker`, `subscriber` | 60000 o más | Cuánto se guarda la marca de un archivo borrado del espejo del gestor de archivos desde el `fired_at` de `file_deleted`, un día por defecto: un evento más antiguo del archivo que llegue mientras tanto se descarta, y un subtitulado del archivo falla al empezar con `file_manager_file_deleted`. La retención del `worker` borra las marcas caducadas |

## Eventos

| Variable | Valor predeterminado | Lo leen | Valores | Qué hace |
|---|---|---|---|---|
| `EVENTS_ENABLED` | `true` | Todos | `true`, `false` | Escribir eventos y órdenes en la bandeja de salida. Con `false` no se escribe nada: ni eventos ni órdenes a los otros servicios. El `worker` rechaza `false` salvo que `SERVICES_TRANSPORT=api` y `FILE_MANAGER_TRANSPORT=api`. Véase [Transportes](page:concepts/transports) |
| `EVENT_NAMESPACE` | `captioning` | Todos | Letras minúsculas, dígitos, `.`, `-`, `_` | La primera parte de las claves de enrutamiento de este servicio: sus eventos, las órdenes que toma y el `requester` al que responde el gestor de archivos. Cámbiela solo a la vez que todos los sistemas que envían órdenes aquí o escuchan los eventos |
| `EVENT_MAX_BYTES` | `1048576` | Todos | Número entero, al menos 4096 | El mensaje más grande que escribe el servicio, 1 MiB por defecto, medido como JSON en UTF-8. Las órdenes `translate_content` y `store_attachment` llevan una transcripción o una pista completa; un mensaje por encima del límite no se escribe y su trabajo falla. Súbala para medios muy largos, dentro de los límites del broker de mensajes |

## Bus de mensajes

| Variable | Valor predeterminado | Lo leen | Valores | Qué hace |
|---|---|---|---|---|
| `RABBITMQ_URL` | Obligatoria | `subscriber`, `publisher` | Una dirección `amqp://` o `amqps://` con usuario, contraseña y host virtual | El broker de mensajes. Use `amqps://` para que los mensajes viajen cifrados |
| `EVENT_EXCHANGE` | `events` | `subscriber`, `publisher` | Letras minúsculas, dígitos, `.`, `-`, `_` | El exchange de tipo topic compartido con los otros servicios |
| `PUBLISH_INTERVAL_MS` | `2000` | `publisher` | Número entero, al menos 100 | Con qué frecuencia lee el `publisher` la bandeja de salida. Un valor más bajo hace que los eventos y las órdenes salgan antes |
| `PUBLISH_BATCH_SIZE` | `100` | `publisher` | De 1 a 10000 | Mensajes enviados como máximo en cada lectura |
| `OUTBOX_ORDER_RETRY_MS` | `60000` | `publisher` | 1000 o más | Espera antes de volver a enviar una orden cuyo receptor aún no tiene cola. Un hecho del servicio que nadie escucha no se vuelve a enviar: cuenta como publicado |
| `OUTBOX_ORDER_MAX_ATTEMPTS` | `60` | `publisher` | De 1 a 10000 | Cuántas veces se intenta una orden cuyo receptor no tiene cola antes de abandonarla; después, el `worker` hace fallar su etapa con `<etapa>_order_undelivered` |
| `RESILIENTMQ_METRICS_ENABLED` | `true` | `subscriber`, `publisher` | `true`, `false` | Registrar las métricas de mensajería que muestra `GET /v1/operations/metrics` |
| `ORDER_QUEUE` | `captioning.inbox` | `subscriber` | Letras minúsculas, dígitos, `.`, `-`, `_` | La cola de la que el `subscriber` lee sus órdenes y los eventos de los otros servicios |
| `ORDER_RETRY_QUEUE` | `<ORDER_QUEUE>.retry` | `subscriber` | Letras minúsculas, dígitos, `.`, `-`, `_` | Cola en la que espera `ORDER_RETRY_DELAY_MS` un mensaje que no se pudo guardar antes de volver a intentarse |
| `ORDER_DEAD_LETTER_QUEUE` | `<ORDER_QUEUE>.dead` | `subscriber` | Letras minúsculas, dígitos, `.`, `-`, `_` | Cola de los mensajes que agotaron sus intentos. Puede ser una sola cola compartida con otros servicios |
| `ORDER_PREFETCH` | `16` | `subscriber` | De 1 a 1000 | Mensajes que tiene a la vez el `subscriber` |
| `ORDER_MAX_ATTEMPTS` | `5` | `subscriber` | De 1 a 100 | Intentos de guardar un mensaje antes de que vaya a `ORDER_DEAD_LETTER_QUEUE` |
| `ORDER_RETRY_DELAY_MS` | `10000` | `subscriber` | Número entero, al menos 100 | Cuánto espera en `ORDER_RETRY_QUEUE` un mensaje que no pudo guardarse |

`NODE_EXTRA_CA_CERTS`, una variable del propio Node.js, apunta a un archivo de certificados en los que confiar; configúrela en el `subscriber` y en el `publisher` cuando el certificado del broker de mensajes proceda de una autoridad de certificación privada. El `worker` también la necesita cuando una API de otro servicio usa un certificado de ese tipo.

## Seguridad de los mensajes

Todas las variables de este apartado las validan `api`, `worker` y `subscriber`, que cargan los archivos al arrancar. La columna **La usa** indica qué proceso usa cada una.

| Variable | Valor predeterminado | La usa | Valores | Qué hace |
|---|---|---|---|---|
| `EVENT_SIGNING_KEY_FILE` | Vacía | `api`, `worker`, `subscriber` | Ruta de un archivo con una clave privada Ed25519 en PEM | Firma cada mensaje que el servicio escribe en su bandeja de salida. Vacía: los mensajes salen sin firmar |
| `EVENT_SIGNATURE_CHECK` | `off` | `subscriber` | `off`, `verify`, `require` | Cómo se comprueban las firmas de los mensajes que se toman. `verify` rechaza las firmas incorrectas y las claves desconocidas y acepta los mensajes sin firmar; `require` también rechaza los que no están firmados. Necesita `EVENT_TRUSTED_KEYS_FILE` salvo con `off` |
| `EVENT_TRUSTED_KEYS_FILE` | Vacía | `subscriber` | Ruta de un archivo JSON `{"keys": [{"name", "public_key", "types"}]}` | Las claves públicas de confianza para firmar, cada una limitada opcionalmente a algunos tipos de mensaje (`file-manager.*`, `captioning.caption_file`) |
| `EVENT_ENCRYPTION_KEY_FILE` | Vacía | `subscriber` | Ruta de un archivo con una o varias claves privadas X25519 en PEM | Abre los campos sellados para este servicio, como `grant.url` de `read_grant_issued`. Varias claves permiten una rotación |
| `EVENT_ENCRYPTION_CHECK` | `off` | `subscriber` | `off`, `require` | `require` rechaza un `read_grant_issued` cuyo `grant.url` llegó en claro. Necesita `EVENT_ENCRYPTION_KEY_FILE` |
| `EVENT_RECIPIENT_KEYS_FILE` | Vacía | `worker` | Ruta de un archivo JSON `{"keys": [{"namespace", "public_key"}]}` | Las claves públicas X25519 de los receptores, por espacio de nombres. Con una entrada para `TRANSCRIPTION_EVENT_NAMESPACE`, `media.url` de `transcribe_media` se sella para el servicio de transcripción |

## Worker

| Variable | Valor predeterminado | Lo leen | Valores | Qué hace |
|---|---|---|---|---|
| `WORKER_POLL_MIN_MS` | `500` | `worker` | Número entero, al menos 50 | La primera espera después de que se vacía la cola |
| `WORKER_POLL_MAX_MS` | `5000` | `worker` | Número entero, al menos 100 | La espera más larga entre consultas a una cola vacía; la espera se duplica desde el mínimo hasta este valor |
| `WORKER_MAX_ATTEMPTS` | `10` | `worker` | De 1 a 50 | Intentos que tiene un trabajo; el intento que lo alcanza termina el trabajo en `FAILED`. Con 10, las esperas aleatorias entre intentos suben hasta 2, 4, 8 … 512 segundos, unos 8.5 minutos en total de media y 17 como máximo. Súbala para aguantar caídas más largas de los otros servicios |
| `WORKER_CONCURRENCY` | `8` | `worker` | De 1 a 256 | Consultas de transcripciones, consultas de traducciones, publicaciones de pistas, retraducciones y cancelaciones remotas que ejecuta a la vez un worker, cada tipo por separado |
| `WORKER_PLAN_CONCURRENCY` | `2` | `worker` | De 1 a 64 | Trabajos de inicio (`CAPTIONING_START`) y de entrega del medio (`MEDIA_PROVISION`) que ejecuta a la vez un worker, cada tipo por separado |
| `SWEEP_INTERVAL_MS` | `60000` | `worker` | 1000 o más | Con qué frecuencia busca el `worker` subtitulados con el plazo vencido, resultados con todas sus partes y órdenes que nadie tomó |

## Retención

| Variable | Valor predeterminado | Lo leen | Valores | Qué hace |
|---|---|---|---|---|
| `RETENTION_INTERVAL_MS` | `3600000` | `worker` | Número entero, al menos 1000 | Con qué frecuencia borra el `worker` lo que ha superado su retención, una hora por defecto |
| `RETENTION_REQUEST_DAYS` | `30` | `worker` | Número entero, al menos 1 | Días que se conservan un subtitulado terminado, sus pistas y su historial. Con `EXISTING_AUTO_CAPTIONS=keep`, también cuánto tiempo recuerda el servicio que un archivo se subtituló |
| `RETENTION_TOMBSTONE_DAYS` | `365` | `worker` | Número entero, al menos 1 | Días que se recuerda el `uuid` de un subtitulado borrado, para que su orden entregada de nuevo no inicie nada |
| `RETENTION_FINISHED_JOB_DAYS` | `7` | `worker` | Número entero, al menos 1 | Días que se conserva un trabajo completado, cancelado u omitido |
| `RETENTION_FAILED_JOB_DAYS` | `30` | `worker` | Número entero, al menos 1 | Días que se conserva un trabajo fallido |
| `RETENTION_SERVICE_CALL_DAYS` | `30` | `worker` | Número entero, al menos 1 | Días que se conserva el registro de llamadas a otros servicios |
| `RETENTION_AUDIT_DAYS` | `365` | `worker` | Número entero, al menos 1 | Días que se conserva el registro de auditoría |
| `RETENTION_MESSAGE_DAYS` | `7` | `worker` | Número entero, al menos 1 | Días que se conservan los mensajes enviados y recibidos |
| `RETENTION_METRIC_DAYS` | `30` | `worker` | Número entero, al menos 1 | Días que se conservan las métricas de mensajería |

## Docker Compose

Estas variables las lee `docker compose` del shell, no los procesos.

| Variable | Valor predeterminado | Qué hace |
|---|---|---|
| `POSTGRES_PASSWORD` | Obligatoria | Contraseña del contenedor de PostgreSQL. Debe coincidir con la de `DATABASE_URL` |
| `RABBITMQ_PASSWORD` | `change-me` | Contraseña del contenedor de RabbitMQ, con el perfil `events`. Debe coincidir con la de `RABBITMQ_URL` |
| `CAPTIONING_IMAGE` | `ghcr.io/didactika/captioning-service:1.0.0` | La imagen de los cuatro procesos |
| `CAPTIONING_MIGRATE_IMAGE` | `ghcr.io/didactika/captioning-service:1.0.0-migrate` | La imagen de migración |
| `CAPTIONING_ENV_FILE` | `./captioning-service.env` | El archivo de configuración de los procesos |
| `CAPTIONING_PORT` | `3000` | El puerto de la máquina en el que se publica la API |

## Kubernetes

La base fija estos valores en el config map `captioning-service-config`: `SERVICE_ENVIRONMENT=production`, `APP_PORT=3000`, `AUTH_KEYS_FILE=/run/secrets/captioning-service/keys.json`, `FILE_MANAGER_KEY_FILE`, `TRANSCRIPTION_KEY_FILE` y `TRANSLATION_KEY_FILE` dentro de `/run/secrets/captioning-service-services/`, `EVENT_NAMESPACE=captioning`, `EVENT_EXCHANGE=events` y `ORDER_QUEUE=captioning.inbox`. El overlay de ejemplo añade `PUBLIC_BASE_URL`, `EVENTS_ENABLED=true`, `TRUST_PROXY=true`, `WORKER_CONCURRENCY=4`, las tres direcciones de los otros servicios y `DEFAULT_TARGET_LANGUAGES=en,fr,pt`, y toma `DATABASE_URL` y `RABBITMQ_URL` del secreto `captioning-service-env`.
