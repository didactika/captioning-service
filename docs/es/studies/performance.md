---
title: Rendimiento
summary: Cuánto tarda, según las mediciones, toda la cadena de cuatro servicios alrededor de los modelos, cómo se midió, las cifras, lo que dicen y lo que no dicen, y cómo repetir la medición.
order: 10
---

El servicio de subtitulado añade poco trabajo propio: pide un permiso de lectura, envía dos órdenes y guarda las pistas. Por eso, lo que se midió es toda la cadena: el tiempo que añaden en conjunto los cuatro servicios alrededor de los modelos de transcripción y de traducción, y la memoria que ocupa el servicio de subtitulado mientras lo hace.

## Qué se midió y cómo

| Aspecto | Configuración |
|---|---|
| Máquina | Una estación de trabajo con 32 núcleos, que ejecutaba todos los contenedores |
| Servicios | Contenedores reales del gestor de archivos, del servicio de transcripción, del servicio de traducción y del servicio de subtitulado, con PostgreSQL y RabbitMQ |
| Motores | Los motores de transcripción y de traducción ejecutaban *modelos sin pesos*, configurados como describe su propia documentación: sustitutos que responden al instante con un texto inventado en lugar de ejecutar una red neuronal |
| Medios | Audios de 192 segundos |
| Idiomas | Inglés y francés como idiomas de destino; en la ejecución de diez audios, la voz era en español |
| Medidas | El tiempo desde la petición hasta que se guardaron todas las pistas, y la memoria de cada proceso del servicio de subtitulado tras la ejecución |

Como los modelos no hacían un trabajo real, las cifras son lo que añaden los cuatro servicios alrededor de los modelos: colas, mensajes, permisos de lectura, unión de resultados y guardado de pistas. No incluyen el tiempo de transcribir ni de traducir.

## Las cifras

| Ejecución | Resultado |
|---|---|
| Un audio de 192 segundos pedido a través de `POST /v1/captionings`, al inglés y al francés | Completado en 3.9 segundos: transcripción, traducción y pistas en inglés y en francés guardadas |
| Diez audios de 192 segundos subidos a la vez al gestor de archivos y subtitulados por sí solos a partir de `file_available` | Los diez completados en 12.7 segundos, con 30 pistas guardadas: la original en español, inglés y francés para cada uno |
| Memoria de cada proceso del servicio de subtitulado tras la ejecución | De 78 a 96 MiB |

## Lo que dicen las cifras

- Alrededor de los modelos, la cadena tarda unos pocos segundos por subtitulado: 3.9 segundos para un audio y 12.7 segundos para diez a la vez. Con modelos reales, el tiempo de un subtitulado es el de la transcripción y la traducción de su audio; los servicios le añaden poco.
- Diez subtitulados iniciados a la vez por archivos nuevos se completaron juntos, con todas las pistas guardadas, en la misma máquina que todo lo demás.
- Cada proceso del servicio de subtitulado se mantuvo por debajo de 100 MiB tras la ejecución, lo que encaja con las peticiones y los límites de la base de Kubernetes (de 128 a 256 MiB pedidos, de 256 a 768 MiB permitidos).

## Lo que no dicen

- No miden los motores de transcripción ni de traducción con modelos reales, cuyo tiempo y cuya memoria se miden en los estudios de esos servicios.
- Proceden de una sola máquina con todos los servicios en ella, así que no incluyen latencia de red entre máquinas.
- Cubren como máximo diez subtitulados a la vez; las fuentes no indican qué límites de trabajos en curso se fijaron para la ejecución.

## Configuración recomendada

Con modelos reales, el tiempo es el de los modelos: los servicios de transcripción y de traducción llevan las colas y usan sus motores tanto como permiten sus ranuras.

## Cómo repetirlo

El repositorio no contiene un script para esta medición. Para repetirla:

1. Ejecute los cuatro servicios y sus motores en una sola máquina, con los motores de transcripción y de traducción ejecutando modelos sin pesos (vea su propia documentación), PostgreSQL y RabbitMQ, y el servicio de subtitulado conectado como en [Conectar los tres servicios](page:guides/connect-the-three-services).
2. Para la ejecución individual, configure `DEFAULT_TARGET_LANGUAGES` como desee y pida un audio con `"target_languages": ["en", "fr"]` y `"source_language": "es"`.
3. Para la ejecución en paralelo, configure `AUTO_CAPTION=true` y `DEFAULT_TARGET_LANGUAGES=en,fr`, y suba diez audios a la vez al gestor de archivos.
4. Tome los tiempos de los propios subtitulados: `created_at` y `finished_at` de cada uno en `GET /v1/captionings`, o el `fired_at` de `captioning_started` y `captioning_completed` en el bus.
5. Lea la memoria de cada contenedor del servicio de subtitulado una vez terminada la ejecución, por ejemplo con `docker stats --no-stream`.

## Un lote de subtitulados, sin los modelos

Medido el 16 de diciembre de 2026, para saber lo que cuesta el servicio cuando se piden miles de subtitulados a la vez, como hace un script masivo (unos 2 000 subtitulados más 1 050 de archivos cuya voz ya tiene un subtítulo escrito por una persona).

| Aspecto | Configuración |
|---|---|
| Máquina | Una estación de trabajo; PostgreSQL 17, RabbitMQ 4, los tres procesos del servicio (`worker`, `publisher`, `subscriber`) y los sustitutos, todos en los mismos cuatro núcleos |
| Sustitutos | `tools/bench-flow.mjs` responde a cada orden del bus como lo harían el gestor de archivos, el servicio de transcripción y el de traducción, al momento, con 20 ms entre los eventos de una respuesta |
| Trabajo | Cada subtitulado con tres idiomas de destino; los que tienen un subtítulo escrito por una persona lo traducen en lugar de transcribir |
| Base de datos | Un commit cuesta 12 ms en esta máquina (medido), mucho más que en una base de datos gestionada, así que las cifras muestran en qué se gastan los commits |

| Ejecución | Antes | Después |
|---|---|---|
| 450 subtitulados (150 con subtítulo escrito por una persona) | 174 s (y, sin la corrección del grupo de conexiones, ningún avance: ver abajo) | 110 s |
| Commits por subtitulado | 209 | 84 |
| Reconexiones al broker (errores de heartbeat) | 136 | 0 |
| Mensajes recibidos dos veces | 4 300 | 0 |
| 3 050 subtitulados (1 050 con subtítulo escrito por una persona) | No se vaciaba: 121 terminados en cinco minutos | 809 s, todos completados, 11 150 pistas guardadas |
| Memoria residente máxima, 3 050 subtitulados | | `subscriber` 396 MiB, `worker` 348 MiB, `publisher` 283 MiB |
| CPU, 3 050 subtitulados | | `subscriber` 237 s, `worker` 202 s, `publisher` 25 s |
| Tiempo medio hasta completar, por prioridad (3 050) | | `high` 96 s, `normal` 448 s, `low` 752 s |

### Qué encontró la medición y qué cambió

- **El suscriptor se bloqueaba ante una ráfaga de órdenes.** El manejador de la orden comprobaba si la orden ya se conocía con el cliente compartido dentro de su propia transacción: cada orden ocupaba una conexión y esperaba una segunda. Con 16 órdenes a la vez (`ORDER_PREFETCH`) y 10 conexiones, todas esperaban hasta que sus transacciones caducaban a los 300 s. Las lecturas dentro de una transacción pasan ahora por ella; `tests/integration/connection-pool.spec.ts` envía 12 órdenes a la vez a un grupo de 2.
- **El grupo de conexiones ignoraba su configuración.** `DB_CONNECTION_LIMIT` y `DB_POOL_TIMEOUT` estaban documentadas y nunca llegaban al grupo, que mantenía 10 conexiones y esperaba una sin límite. Ahora se aplican.
- **Cada mensaje que nadie escuchaba reconectaba al publicador.** La biblioteca de mensajería responde a cualquier publicación fallida cerrando su conexión, y el broker devuelve un mensaje cuya clave de enrutamiento no tiene cola. El publicador solo se reconecta ahora cuando su conexión está caída (`SteadyEventPublisher`).
- **Dos commits por mensaje en el outbox.** El conector reclamaba cada mensaje con su propia sentencia y escribía cada publicación confirmada con otra. Ahora un lote se reclama con una sentencia y las publicaciones confirmadas juntas se escriben juntas (`BatchedOutbox`).
- **Un commit por evento de métricas.** Los eventos de métricas del bus se escriben en lotes de hasta 500, como mucho un segundo después (`BatchedMetricsSink`).
- **Una reclamación por tipo de trabajo.** El worker reclamaba cada uno de sus nueve tipos de trabajo con su propia sentencia cada vez que terminaba un trabajo; ahora los reclama en una sentencia y escribe juntos, en otra, los trabajos que terminaron.
- **Los subtitulados que esperan un subtítulo escrito por una persona miraban cada dos segundos.** Mil de ellos llenaban el carril de los inicios. Ahora la respuesta del gestor de archivos despierta el trabajo, que solo vuelve a mirar cada 15 segundos.

El tiempo de un subtitulado en esta ejecución es el de la cola en que espera, no el de su propio trabajo: se respetan las prioridades (`high` primero) y todos los subtitulados avanzaron; la espera más larga sin que terminara ninguno, 61 s, fue al principio, antes de que los primeros llegaran a sus pistas.

### Las sentencias de la base de datos

`tools/bench-database.mjs` siembra 2 000 o 20 000 subtitulados con sus pistas, historial y permisos, 146 000 trabajos, 120 000 mensajes en el outbox, 160 000 en el inbox y 400 000 eventos de métricas, y cronometra cada sentencia caliente con `EXPLAIN (ANALYZE, BUFFERS)`. Con 20 000 subtitulados, todas las lecturas de la API, el barrido, las reclamaciones y el espejo tardan menos de 2 ms por un índice. La retención lee tablas enteras (cola de procesos 16 ms, outbox 21 ms, inbox 25 ms, métricas 47 ms, subtitulados 234 ms por un lote de 5 000 con sus pistas), una vez por hora; un índice para cada una costaría una escritura en cada mensaje para ahorrar eso, así que no se añadió ninguno.

### Configuración recomendada

- `DB_CONNECTION_LIMIT`: 10 basta para el `subscriber` y el `publisher`; dé 20 al `worker` cuando `WORKER_CONCURRENCY` siga en 8.
- Memoria: con un lote, el `subscriber` y el `publisher` llegaron a 300-400 MiB en esta máquina, por encima del límite de 256 MiB de la base de Kubernetes; deles 512 MiB.
- `WORKER_PLAN_CONCURRENCY` 8 en lugar de 2 acortó la ejecución de 450 solo un 8 %: la limitan las colas de los otros servicios y los commits, así que el valor predeterminado se mantiene.

### Cómo repetirlo

1. `npm run build`, y una base de datos PostgreSQL y un RabbitMQ propios, nunca los de un despliegue.
2. `DATABASE_URL=<base de datos> npx prisma migrate deploy`.
3. `BENCH_DATABASE_URL=<base de datos> BENCH_RABBITMQ_URL=<broker> BENCH_CAPTIONINGS=2000 BENCH_MANUAL=1050 node tools/bench-flow.mjs`. La base de datos se vacía, así que su nombre debe contener `bench`. `BENCH_LATENCY_MS` retrasa cada respuesta de los sustitutos, `BENCH_STAGGER_MS` separa los eventos de una respuesta y, con `pg_stat_statements` instalado, también se imprimen las sentencias más usadas.
4. `BENCH_DATABASE_URL=<base de datos> BENCH_CAPTIONINGS=20000 node tools/bench-database.mjs` para las sentencias.

## El worker, el grupo de conexiones y las tablas de la cola, como en los otros servicios

Medido el 16 de diciembre de 2026 del mismo modo, después de que los servicios de transcripción y de traducción encontraran esto en sus propias colas: `jit=off` en cada conexión, la reclamación de todos los tipos actualizando sus filas por un array de ids, los tipos encontrados vacíos omitidos durante un segundo salvo que termine un trabajo que los alimenta, un único resultado escrito sin transacción, las operaciones contando solo los trabajos abiertos y las cifras del bus de su espacio de nombres, y umbrales de autovacuum para las tablas más activas.

| Sentencia, 20 000 subtitulados y 3 050 inicios esperando | Antes (ms) | Después (ms) |
|---|---|---|
| Reclamación de todos los tipos | 3,9 (unida al conjunto elegido) | 4,6 (por un array de ids) |
| Recuentos de la cola de las operaciones | 26,9 | 1,5 |
| Cifras del bus de la última hora | 4,1 | 0,5 |

Las reclamaciones de este servicio son lo bastante baratas para que PostgreSQL nunca las compilara (con JIT o sin él tardan lo mismo) y el planificador unía las filas elegidas por la clave primaria, así que ninguno de los dos cambios las mueve aquí; se mantienen para que una cola mayor o una estimación peor no las convierta en los planes lentos que encontraron los otros servicios. Un lote de 450 subtitulados se vació en 95 s de media antes y después (84, 92 y 110 s antes; 97, 91 y 98 s después), con las mismas sentencias y commits: casi todos los trabajos de este servicio los encola el suscriptor, no otro trabajo, así que un tipo encontrado vacío se vuelve a pedir como mucho un segundo después, algo que esta ejecución no mostró.
