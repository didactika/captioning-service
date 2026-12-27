---
title: Instalación
summary: Qué necesita el servicio, cómo arrancarlo con Docker Compose paso a paso, cómo comprobar que funciona, cómo desplegarlo en Kubernetes y cómo actualizarlo.
order: 20
---

Esta página instala el servicio desde su repositorio. La primera parte usa Docker Compose en una sola máquina; la segunda usa Kubernetes. Ambas usan los archivos de `etc/` del repositorio. El servicio sirve de poco por sí solo: una vez en marcha, [Conectar los tres servicios](page:guides/connect-the-three-services) lo conecta con los servicios gestor de archivos, de transcripción y de traducción.

## Requisitos

| Qué | Para qué | Notas |
|---|---|---|
| Docker con el plugin Compose | Ejecuta los contenedores | El archivo de Compose es `etc/compose/docker-compose.yaml` |
| PostgreSQL | Guarda los subtitulados, las pistas, la cola y los mensajes | El archivo de Compose arranca PostgreSQL 17. Todo despliegue necesita una base de datos para el servicio |
| RabbitMQ | Transporta órdenes y eventos | Es necesario para el subtitulado automático y siempre que `SERVICES_TRANSPORT` o `FILE_MANAGER_TRANSPORT` usan el bus, como hacen de forma predeterminada. El archivo de Compose arranca RabbitMQ 4 con el perfil `events`. Para comunicarse con los otros servicios por el bus, todos deben usar el mismo broker de mensajes y el mismo exchange |
| Los otros tres servicios | Hacen el trabajo | Un gestor de archivos, un servicio de transcripción y un servicio de traducción, accesibles por el bus, por su API HTTP o de ambas formas |
| Memoria | Cada proceso ocupa poco | Un estudio midió de 78 a 96 MiB por proceso tras subtitular diez audios a la vez en una estación de trabajo de 32 núcleos; véase [Rendimiento](page:studies/performance). La base de Kubernetes pide de 128 a 256 MiB por proceso |
| Claves de los otros servicios | Solo para los transportes que usan sus API | Un archivo con la clave de servicio que cada servicio dio al servicio de subtitulado |

## Las imágenes

| Imagen | Se construye a partir de | Qué contiene |
|---|---|---|
| `ghcr.io/didactika/captioning-service:1.0.0` | `Dockerfile`, destino `runtime` | Los cuatro procesos y el comando `keys` |
| `ghcr.io/didactika/captioning-service:1.0.0-migrate` | `Dockerfile`, destino `migrate` | Las migraciones de la base de datos, aplicadas con `prisma migrate deploy` |

Ambas se ejecutan con el usuario `node`, no como root. La imagen de ejecución arranca la API de forma predeterminada (`node dist/main.api.js`); cada proceso se elige mediante su comando.

> [!IMPORTANT]
> Esta documentación describe la rama `main` del repositorio, que tiene cambios que las imágenes publicadas `1.0.0` no incluyen. Para ejecutar lo que aquí se describe, construya las imágenes desde el repositorio: añada `--build` a los comandos `docker compose up` de más abajo. Véase [Compatibilidad](page:reference/compatibility).

## Docker Compose

### 1. Preparar la configuración

```bash
cd etc/compose
cp captioning-service.env.example captioning-service.env
```

`captioning-service.env` lo leen `migrate`, `api`, `worker`, `subscriber` y `publisher`. El ejemplo:

| Variable | Valor de ejemplo | Significado |
|---|---|---|
| `DATABASE_URL` | `postgresql://captioning:change-me@postgres:5432/captioning` | El contenedor de PostgreSQL del archivo de Compose |
| `PUBLIC_BASE_URL` | `http://localhost:3000` | La dirección de la API, usada en las respuestas de error |
| `AUTH_KEYS_FILE` | `/run/secrets/captioning-service/keys.json` | El archivo de claves de servicio, creado en el paso 3 |
| `EVENTS_ENABLED`, `EVENT_NAMESPACE` | `true`, `captioning` | Eventos y órdenes en el bus |
| `RABBITMQ_URL` | `amqp://captioning:change-me@rabbitmq:5672` | El contenedor de RabbitMQ del archivo de Compose |
| `SERVICES_TRANSPORT`, `FILE_MANAGER_TRANSPORT` | `bus`, `bus` | A todos los demás servicios se llega mediante órdenes en el bus |
| `FILE_MANAGER_REVOKES_BY_BUS` | `true` | Revocar con la orden `revoke_read_grant` los permisos de lectura de un subtitulado terminado. Póngala en `false` mientras el gestor de archivos no acepte esa orden |
| `FILE_MANAGER_URL`, `TRANSCRIPTION_URL`, `TRANSLATION_URL` | `https://files.example.org` y similares | Las API de los otros servicios. Las dos últimas no se usan con `bus`; la primera sirve solo para revocar permisos cuando `FILE_MANAGER_REVOKES_BY_BUS` es `false`. Sustitúyalas por sus direcciones |
| `FILE_MANAGER_KEY_FILE`, `TRANSCRIPTION_KEY_FILE`, `TRANSLATION_KEY_FILE` | Archivos dentro de `/run/secrets/captioning-service/` | Las claves que le dieron los otros servicios |
| `DEFAULT_TARGET_LANGUAGES` | `en,fr,pt` | Cada archivo se subtitula al inglés, al francés y al portugués, además del idioma de su voz |

Todas las variables se describen en [Variables de entorno](page:reference/environment-variables).

### 2. Colocar las claves de los otros servicios

```bash
mkdir -p secrets
echo "svk_captioning.…" > secrets/file-manager-key
echo "svk_captioning.…" > secrets/transcription-key
echo "svk_captioning.…" > secrets/translation-key
```

La carpeta `secrets` se monta en solo lectura en cada contenedor, en `/run/secrets/captioning-service`. Cada archivo contiene la clave de servicio que el gestor de archivos, el servicio de transcripción y el servicio de traducción crearon para el servicio de subtitulado.

El `worker` lee las claves de transcripción y de traducción solo cuando `SERVICES_TRANSPORT` es `api` o `both`. La clave del gestor de archivos la lee siempre que `FILE_MANAGER_URL` tiene valor, como en el ejemplo, así que conserve ese archivo o quite `FILE_MANAGER_URL` y `FILE_MANAGER_KEY_FILE` de la configuración.

### 3. Crear una clave de servicio para la API

```bash
docker compose run --rm --no-deps --entrypoint node api dist/main.keys.js \
  --id admin --scopes captionings:read,captionings:write,captionings:read_all,captionings:review,operations:read
```

| Parte | Significado |
|---|---|
| `docker compose run --rm --no-deps` | Ejecuta una vez un contenedor del servicio `api`, sin arrancar la base de datos, y después lo elimina |
| `--entrypoint node api dist/main.keys.js` | Ejecuta el comando `keys` de la imagen en lugar de la API |
| `--id admin` | El nombre de la clave. Pasa a formar parte de la clave e identifica quién hizo cada solicitud |
| `--scopes …` | Lo que puede hacer la clave. Estos cinco ámbitos permiten todas las llamadas de las guías: `captionings:read_all` lee los subtitulados de todos los solicitantes, y `captionings:review` decide sobre un subtitulado que espera una revisión |

El comando muestra dos cosas:

```text
Key (shown once, give it to whoever will use it):
svk_admin.…

Entry for AUTH_KEYS_FILE:
{
  "id": "admin",
  "hash": "$argon2id$…",
  "scopes": ["captionings:read", "captionings:write", "captionings:read_all", "captionings:review", "operations:read"]
}
```

Guarde la clave: no se almacena en ningún sitio y no puede volver a mostrarse. Escriba la entrada en `secrets/keys.json`, dentro de una lista llamada `keys`:

```json
{
  "keys": [
    {
      "id": "admin",
      "hash": "$argon2id$…",
      "scopes": ["captionings:read", "captionings:write", "captionings:read_all", "captionings:review", "operations:read"]
    }
  ]
}
```

El archivo contiene solo la huella de la clave, nunca la propia clave. [Autenticación](page:guides/authentication) explica cómo añadir, rotar y revocar claves.

### 4. Arrancar

```bash
POSTGRES_PASSWORD=change-me docker compose --profile events up -d
```

`POSTGRES_PASSWORD` es la contraseña del contenedor de PostgreSQL; debe coincidir con la contraseña de `DATABASE_URL`. El contenedor de RabbitMQ usa `RABBITMQ_PASSWORD` (`change-me` por defecto), que debe coincidir con la de `RABBITMQ_URL`. Use sus propias contraseñas en ambos sitios.

A continuación, Docker Compose:

1. arranca PostgreSQL y espera hasta que responde;
2. ejecuta `migrate` una vez, lo que crea los esquemas y las tablas;
3. arranca `api` y `worker` cuando ha terminado la migración;
4. con el perfil `events`, arranca RabbitMQ, el `subscriber` y el `publisher`.

La API escucha en el puerto 3000 de la máquina (`CAPTIONING_PORT` lo cambia). Ningún otro proceso publica un puerto.

> [!IMPORTANT]
> Con la configuración de ejemplo, a todos los demás servicios se llega mediante órdenes en el bus, así que el perfil `events` es obligatorio: sin el `publisher`, las órdenes se quedan en la bandeja de salida y todos los subtitulados se quedan en `waiting`. El contenedor de RabbitMQ del archivo de Compose es un broker de mensajes propio; para trabajar con los otros servicios, apunte `RABBITMQ_URL` al broker que comparten y, si lo desea, ejecute el archivo de Compose sin ese contenedor.

Para funcionar sin ningún bus de mensajes, ambos transportes deben usar las API: configure `SERVICES_TRANSPORT=api`, `FILE_MANAGER_TRANSPORT=api`, `EVENTS_ENABLED=false` y `AUTO_CAPTION=false`, indique las tres direcciones y las tres claves, y arranque sin el perfil. El `worker` rechaza `EVENTS_ENABLED=false` con cualquier transporte en el bus, y un transporte por API sin su dirección.

```bash
POSTGRES_PASSWORD=change-me docker compose up -d
```

En ese caso, los subtitulados solo se piden a través de la API. Véase [Transportes](page:concepts/transports).

### 5. Comprobar

```bash
curl http://localhost:3000/health/ready
```

```json
{ "status": "ok", "checks": { "database": "ok" } }
```

Después, compruebe que la clave funciona:

```bash
curl -H "authorization: Bearer svk_admin.…" http://localhost:3000/v1/operations/queue
```

Un `200` con una lista de tipos de trabajo confirma que la API y la base de datos funcionan. `docker compose logs worker` muestra una línea por cada trabajo que ejecuta el `worker`; `docker compose logs subscriber` muestra `Taking orders and events from captioning.inbox on the exchange events` cuando se ha conectado al broker de mensajes.

[Primera solicitud](page:getting-started/first-request) subtitula un primer archivo.

### Para qué sirve cada archivo

| Archivo | Propósito |
|---|---|
| `etc/compose/docker-compose.yaml` | Los servicios `migrate`, `api`, `worker`, `subscriber`, `publisher`, `postgres` y `rabbitmq`, con un sistema de archivos raíz de solo lectura, sin capacidades de Linux y sin posibilidad de obtener privilegios |
| `etc/compose/captioning-service.env` | La configuración de los procesos y de la migración |
| `etc/compose/secrets/keys.json` | Las huellas de las claves de servicio de la API |
| `etc/compose/secrets/*-key` | Las claves de los otros servicios |

El archivo de Compose también lee del shell `CAPTIONING_IMAGE` y `CAPTIONING_MIGRATE_IMAGE` (las imágenes que se ejecutan), `CAPTIONING_ENV_FILE` (otro archivo de configuración) y `CAPTIONING_PORT` (el puerto de la API en la máquina).

## Kubernetes

La carpeta `etc/kubernetes` contiene una base y un overlay de ejemplo para Kustomize.

| Archivo | Qué crea |
|---|---|
| `base/service-account.yaml` | Una cuenta de servicio sin token montado |
| `base/migrate-job.yaml` | Un job que aplica las migraciones |
| `base/api-deployment.yaml` | Dos copias de la API, con disponibilidad en `/health/ready` y actividad en `/health/live` |
| `base/api-service.yaml` | Un service en el puerto 80 delante de la API |
| `base/worker-deployment.yaml` | Un `worker`, con las claves de los otros servicios montadas en `/run/secrets/captioning-service-services` |
| `base/subscriber-deployment.yaml`, `base/publisher-deployment.yaml` | Un `subscriber` y un `publisher` |
| `base/pod-disruption-budget.yaml` | Al menos un pod de la API sigue activo durante las interrupciones voluntarias |
| `base/network-policy.yaml` | Solo la API recibe tráfico, desde su espacio de nombres y desde el espacio de nombres `ingress`; los demás pods no reciben ninguno |
| `base/kustomization.yaml` | El config map `captioning-service-config` y los nombres de las imágenes |
| `overlays/example/kustomization.yaml` | El espacio de nombres `captioning-service`, las direcciones de los otros servicios, los idiomas predeterminados y tres secretos |

La base espera tres secretos, que el overlay de ejemplo genera a partir de archivos:

| Secreto | A partir de | Contiene |
|---|---|---|
| `captioning-service-env` | `captioning-service.env` | `DATABASE_URL` y `RABBITMQ_URL` |
| `captioning-service-keys` | `secrets/keys.json` | Las claves de servicio de la API, montadas en `/run/secrets/captioning-service` |
| `captioning-service-services` | `secrets/file-manager-key`, `secrets/transcription-key`, `secrets/translation-key` | Las claves de los otros servicios, montadas en el `worker` |

### Pasos

1. Copie el overlay y escriba sus archivos:

   ```bash
   cp -r etc/kubernetes/overlays/example etc/kubernetes/overlays/production
   cd etc/kubernetes/overlays/production
   cp captioning-service.env.example captioning-service.env
   mkdir -p secrets
   ```

2. Configure `DATABASE_URL` y `RABBITMQ_URL` en `captioning-service.env`, escriba `secrets/keys.json` como en el paso 3 de Docker Compose, y los tres archivos de claves de los otros servicios.
3. En `kustomization.yaml`, configure en el config map `PUBLIC_BASE_URL`, las direcciones de los otros servicios, `DEFAULT_TARGET_LANGUAGES` y cualquier otra variable.
4. Aplique:

   ```bash
   kubectl apply -k etc/kubernetes/overlays/production
   ```

5. Compruebe:

   ```bash
   kubectl -n captioning-service get pods
   kubectl -n captioning-service logs deploy/captioning-service-worker
   ```

El overlay de ejemplo configura `TRUST_PROXY=true`, porque a la API se llega a través de un ingress, y `WORKER_CONCURRENCY=4`. La base no monta las claves para firmar y sellar mensajes; añada un secreto y un volumen propios cuando las active (véase [Seguridad](page:concepts/security)).

## Actualización

1. Lea `CHANGELOG.md` para la versión y [Compatibilidad](page:reference/compatibility).
2. Ejecute la imagen de migración de la versión nueva antes de que arranquen los procesos de la versión nueva. Con Docker Compose, `docker compose pull` y `docker compose --profile events up -d` hacen ambas cosas, porque todos los procesos esperan a `migrate`. Con Kubernetes, cambie las etiquetas de las imágenes en el overlay; el job de migración tiene el mismo nombre en todas las versiones, así que borre el job terminado de la versión anterior antes de aplicar.
3. Los procesos se detienen de forma ordenada con `SIGTERM`: el `worker` termina o devuelve sus trabajos en diez segundos, y el `subscriber` y el `publisher` terminan los mensajes que tienen. No se pierde nada de lo que está en cola: los trabajos y los mensajes viven en la base de datos.
