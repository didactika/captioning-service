---
title: Despliegue y dimensionamiento
summary: Cuántos procesos de cada tipo ejecutar, los núcleos y la memoria que ocupan, cómo se relacionan los límites de trabajos en curso, la concurrencia del worker y las conexiones a la base de datos, y qué conviene saber sobre Docker Compose, Kubernetes, las network policies y las actualizaciones.
order: 80
---

El servicio de subtitulado hace poco trabajo propio: guarda subtitulados, envía unas pocas órdenes o llamadas, une resultados y escribe WebVTT. El trabajo pesado ocurre en los servicios de transcripción y de traducción. Dimensionarlo consiste sobre todo en decidir cuánto trabajo deja pasar hacia ellos, y en la base de datos.

## Cuántos procesos

| Proceso | Cuántos | Por qué |
|---|---|---|
| `api` | Dos o más detrás de un balanceador de carga | No guarda estado, así que las copias son intercambiables; dos mantienen la API disponible durante una actualización. La base de Kubernetes ejecuta dos |
| `worker` | Uno, o más para más trabajos a la vez | Los trabajos se reclaman con un bloqueo que salta las filas que tiene otro worker, de modo que nunca toman varios workers el mismo trabajo. La base ejecuta uno |
| `subscriber` | Uno | Lee la cola del servicio; la bandeja de entrada hace inofensiva una entrega repetida. La base ejecuta uno |
| `publisher` | Uno | Envía la bandeja de salida al broker de mensajes. La base ejecuta uno |
| Migración | Una vez por versión, antes que los demás | Aplica los cambios de la base de datos |

Sin bus de mensajes (ambos transportes en `api`, `EVENTS_ENABLED=false`), ejecute solo `api` y `worker`.

## Recursos

| Proceso | Base de Kubernetes: petición | Base de Kubernetes: límite | Medido |
|---|---|---|---|
| `api` | 100m núcleos, 192 MiB | 512 MiB | De 78 a 96 MiB por proceso |
| `worker` | 100m núcleos, 256 MiB | 768 MiB | |
| `subscriber` | 50m núcleos, 128 MiB | 256 MiB | |
| `publisher` | 50m núcleos, 128 MiB | 256 MiB | |
| Migración | 50m núcleos, 128 MiB | 512 MiB | |

La cifra medida procede de un estudio en el que los cuatro servicios subtitularon diez audios de 192 segundos a la vez en una estación de trabajo con 32 núcleos, con modelos sin pesos en los motores: tras la ejecución, cada proceso del servicio de subtitulado ocupaba de 78 a 96 MiB. Véase [Rendimiento](page:studies/performance). El procesador solo se usa en ráfagas cortas: validar mensajes, unir resultados, escribir WebVTT.

## Cómo se relacionan los ajustes

### Trabajo que se deja pasar a los otros servicios

| Ajuste | Valor predeterminado | Qué limita |
|---|---|---|
| `TRANSCRIPTION_MEDIA_ON_DEMAND` | true | Por el bus, el medio se da cuando el servicio de transcripción lo pide; desactívela solo mientras ese servicio no tenga `provide_media` |

Cada límite se comprueba contando los subtitulados en la base de datos justo antes de enviar uno nuevo, de modo que se cumple entre workers; dos workers que comprueban en el mismo instante pueden dejar pasar uno o dos más. Cuando se alcanza un límite, el trabajo espera de 5 a 7.5 segundos y vuelve a comprobar, sin gastar un intento. El resto espera aquí, en la cola, donde cambiar una prioridad o cancelar no cuesta nada.

Fije cada límite en lo que el otro servicio puede asumir a la vez sin acumular mucha cola: aproximadamente el número de transcripciones o traducciones que ejecuta en paralelo, algo más para mantenerlo ocupado. Súbalos a medida que crezcan esos servicios. Un límite más alto de lo que puede asumir el otro servicio solo traslada la cola allí, donde un permiso puede caducar mientras espera.

Los límites cuentan subtitulados, no pistas: un subtitulado en `translating` es una solicitud al servicio de traducción, sea cual sea su número de idiomas.

### El `worker`

| Ajuste | Valor predeterminado | Significado |
|---|---|---|
| `WORKER_PLAN_CONCURRENCY` | 2 | Trabajos de inicio que ejecuta a la vez un worker |
| `WORKER_CONCURRENCY` | 8 | Consultas periódicas, publicaciones de pistas y cancelaciones remotas que ejecuta a la vez un worker, para cada uno de esos cuatro tipos |
| Fijo | 2 | `TRANSCRIPT_READY` y `TRANSLATION_READY` a la vez |
| `WORKER_POLL_MIN_MS`, `WORKER_POLL_MAX_MS` | 500, 5000 | Con qué frecuencia busca trabajo un worker inactivo: desde 0.5 segundos, duplicándose hasta 5 segundos mientras no encuentra ninguno |

Un trabajo de inicio es corto: con el gestor de archivos en el bus, escribe una orden; a través de su API, hace hasta tres llamadas. Suba `WORKER_CONCURRENCY` cuando muchas pistas esperen en `TRACK_PUBLICATION` (véase la cola en [Operación](page:guides/operations)), o cuando se consulten periódicamente muchos subtitulados con `SERVICES_TRANSPORT` `api` o `both`.

### La base de datos

Cada proceso abre hasta `DB_CONNECTION_LIMIT` conexiones (10), o si no el `connection_limit` de `DATABASE_URL`, y una consulta espera hasta `DB_POOL_TIMEOUT` segundos (20) a que una quede libre antes de fallar. Una transacción nunca necesita una segunda conexión, así que un grupo menor que el trabajo simultáneo hace esperar al trabajo, nunca lo bloquea. Con los valores predeterminados, un worker puede ejecutar hasta 39 trabajos a la vez (2 inicios, 8 de cada una de las dos consultas periódicas, de las publicaciones y de las cancelaciones remotas, 2 de cada uno de los dos trabajos de resultado y 1 de retención), y cada uno de ellos usa la base de datos. Suba el límite de conexiones del `worker` cuando suba `WORKER_CONCURRENCY`, y compruebe que el servidor acepta las conexiones de todos los procesos juntos.

### Permisos y consulta periódica

| Ajuste | Valor predeterminado | Relación |
|---|---|---|
| `MEDIA_GRANT_SECONDS` | 21600 (6 horas) | Mayor que el tiempo que una transcripción puede esperar en la cola del servicio de transcripción antes de leer el audio |
| `MEDIA_GRANT_RENEWALS` | 2 | Cuántas veces se vuelve a intentar un permiso que dejó de funcionar, o un rechazo reintentable del gestor de archivos |
| `POLL_INTERVAL_MS` | 15000 | Con `api` o `both`: con qué frecuencia se lee una transcripción o una traducción. Cada subtitulado en curso hace una llamada por intervalo |
| `POLL_FALLBACK_MS` | 600000 (10 minutos) | Con `both`: cuánto tiempo tienen los eventos antes de que se consulte la API |
| `SERVICE_TIMEOUT_MS` | 60000 | Lo máximo que puede tardar una llamada a otro servicio antes de contar como fallida |

Con `api`, las llamadas por minuto a cada servicio son aproximadamente los subtitulados en curso multiplicados por 60 000 y divididos por `POLL_INTERVAL_MS`: 8 subtitulados cada 15 segundos hacen unas 32 llamadas por minuto.

### Mensajes

| Ajuste | Valor predeterminado | Relación |
|---|---|---|
| `EVENT_MAX_BYTES` | 1 MiB | El mensaje más grande que escribe el servicio. La orden `translate_content` lleva todos los segmentos de la transcripción, y `store_attachment` todo el WebVTT de una pista; un mensaje por encima del límite no puede escribirse, y su trabajo falla y se vuelve a intentar hasta agotar sus intentos. Súbalo para medios muy largos, junto con los límites del broker de mensajes |
| `ORDER_PREFETCH` | 16 | Mensajes que tiene a la vez el `subscriber` |
| `PUBLISH_INTERVAL_MS`, `PUBLISH_BATCH_SIZE` | 2000, 100 | Con qué frecuencia lee el `publisher` la bandeja de salida y cuántos mensajes envía cada vez |

## Docker Compose

El archivo de Compose ejecuta una copia de cada proceso en una sola máquina, con el sistema de archivos raíz de solo lectura, `/tmp` en memoria, sin capacidades de Linux y sin posibilidad de obtener privilegios. Arranca su propio PostgreSQL y, con el perfil `events`, su propio RabbitMQ. Para trabajar por el bus con los otros servicios, el servicio de subtitulado debe usar su broker de mensajes: apunte `RABBITMQ_URL` a él. Pueden arrancarse más workers con `docker compose --profile events up -d --scale worker=2`.

## Kubernetes

La base de `etc/kubernetes/base` ejecuta dos pods de la API detrás de un service en el puerto 80, un `worker`, un `subscriber` y un `publisher`, con un pod disruption budget que mantiene un pod de la API durante las interrupciones voluntarias. Cada pod se ejecuta con el usuario 1000, con un sistema de archivos raíz de solo lectura, sin capacidades, con el perfil seccomp predeterminado y sin token de cuenta de servicio. El `worker` tiene 60 segundos para detenerse; los demás, 30.

### Network policies

| Política | Efecto |
|---|---|
| `captioning-service` | Los pods de la API reciben tráfico en el puerto 3000 solo desde pods de su espacio de nombres y desde el espacio de nombres `ingress` |
| `captioning-service-no-ingress` | El `worker`, el `subscriber` y el `publisher` no reciben ningún tráfico |

El tráfico saliente no está restringido. Si su clúster lo restringe, permita: todos los procesos hacia PostgreSQL; el `subscriber` y el `publisher` hacia RabbitMQ; el `worker` hacia las API de los servicios a los que llama a través de su API.

### Secretos

| Secreto | Montado en | Ruta |
|---|---|---|
| `captioning-service-env` | Todos los procesos y la migración, como variables | `DATABASE_URL`, `RABBITMQ_URL` |
| `captioning-service-keys` | `api` | `/run/secrets/captioning-service/keys.json` |
| `captioning-service-services` | `worker` | `/run/secrets/captioning-service-services/{file-manager,transcription,translation}-key` |

La base fija las tres variables `*_KEY_FILE` en estas rutas en el config map y monta el secreto `captioning-service-services` en el `worker`, así que el secreto debe existir; el `worker` solo lee cada clave cuando el transporte de su servicio usa la API, y el overlay de ejemplo construye el secreto a partir de tres archivos. La base no monta los archivos de claves de mensajes (`EVENT_*_FILE`): añada un secreto y móntelo en `api`, `worker` y `subscriber` cuando active las firmas o los campos sellados.

## Actualización

1. Lea `CHANGELOG.md`.
2. Aplique primero la migración de la versión nueva.
3. Renueve los procesos. La API se actualiza pod a pod sin ningún pod no disponible. El `worker` termina los trabajos en curso en los diez segundos siguientes a `SIGTERM` y devuelve los demás a la cola; el `subscriber` y el `publisher` terminan los mensajes que tienen. Los trabajos y los mensajes viven en la base de datos y en el broker de mensajes, así que no se pierde nada de lo que está en cola.
4. Un subtitulado en curso continúa con la versión nueva donde lo dejó la anterior.
