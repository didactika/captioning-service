---
title: Postman
summary: Cómo llamar al servicio desde Postman con la colección del repositorio, configurando la dirección y la clave como variables de colección, y qué hace y qué responde cada carpeta y cada petición.
order: 70
---

Postman es una aplicación de escritorio y web para enviar peticiones HTTP a mano. El repositorio incluye una *colección* lista para usar, un grupo guardado de peticiones, escrita a partir del documento OpenAPI del servicio. Esta guía la importa y recorre las peticiones principales. Una *variable de colección* es un valor que puede usar cada petición de la colección, escrito `{{name}}`.

## Qué necesita

| Qué | Dónde obtenerlo |
|---|---|
| La colección | [Colección de Postman](asset:postman/captioning-service.postman_collection.json), o `docs/_assets/postman/captioning-service.postman_collection.json` en el repositorio |
| La dirección del servicio | Para una instalación local, `http://localhost:3000` |
| Una clave de servicio | Véase [Autenticación](page:guides/authentication). Para todas las peticiones de esta guía necesita `captionings:read`, `captionings:write` y `operations:read`; las peticiones de una revisión necesitan además `captionings:review` |
| El `uuid` de un archivo | Un audio o un vídeo del gestor de archivos al que está conectado el servicio |

La colección la escribe `tools/build-postman.mjs` a partir de `docs/api/openapi.yaml`. Contiene una carpeta por grupo de operaciones del contrato, una petición por operación y por cuerpo de ejemplo, y cada respuesta de ejemplo del contrato guardada con su petición.

## 1. Importar la colección

1. En Postman, elija **Import**.
2. Seleccione el archivo `captioning-service.postman_collection.json`.

Postman crea la colección «Captioning service API».

## 2. Configurar la dirección y la clave

Abra la colección y vaya a su pestaña **Variables**:

| Variable | Valor | Significado |
|---|---|---|
| `baseUrl` | `http://localhost:3000`, o la dirección de su despliegue | Dónde responde la API. Cada petición empieza por `{{baseUrl}}` |
| `key` | Su clave de servicio, `svk_…`, o un token | Vacía en el archivo. Mantenga su valor fuera de los espacios de trabajo compartidos |

La colección ya usa la autorización **Bearer Token** con `{{key}}` como token, y cada petición la hereda. Las dos peticiones de estado de salud están marcadas para no enviar credencial.

## 3. Las carpetas y las peticiones

| Carpeta | Petición | Llamada | Ámbito |
|---|---|---|---|
| `captionings` | Ask for the captioning of a file | `POST /v1/captionings`, solo con el archivo: los idiomas predeterminados | `captionings:write` |
| `captionings` | Ask for the captioning of a file (Speech in Spanish, into English and Portuguese) | `POST /v1/captionings`, con todas las opciones | `captionings:write` |
| `captionings` | Ask for the captioning of a file (Caption again, replacing the automatic captions it has) | `POST /v1/captionings`, con `force: true` | `captionings:write` |
| `captionings` | List captionings, newest first | `GET /v1/captionings` | `captionings:read` |
| `captionings` | Read a captioning: status, languages, the requests sent to the other services and its history | `GET /v1/captionings/:uuid` | `captionings:read` |
| `captionings` | Cancel a captioning in progress, and the work asked of the other services | `DELETE /v1/captionings/:uuid` | `captionings:write` |
| `captionings` | Read one language of a captioning: its uuid, status, history, failure and attempts | `GET /v1/captionings/:uuid/languages/:language` | `captionings:read` |
| `captionings` | Read the text of a language, in WebVTT, while the service keeps it | `GET /v1/captionings/:uuid/languages/:language/content` | `captionings:read` o `captionings:review` |
| `captionings` | Ask again for a failed language of a captioning | `POST /v1/captionings/:uuid/languages/:language/retry` | `captionings:write` |
| `captionings` | Approve a captioning that waits for a review: its held tracks are stored | `POST /v1/captionings/:uuid/approve` | `captionings:review` |
| `captionings` | Send a captioning that waits for a review back to the transcription | `POST /v1/captionings/:uuid/retranscribe` | `captionings:review` |
| `captionings` | Send a captioning that waits for a review back to the transcription (Transcribe again without the repetitions, in regions of at most 30 seconds) | `POST /v1/captionings/:uuid/retranscribe`, con `transcript_mode` y `region_max_seconds` | `captionings:review` |
| `captionings` | Reject a captioning that waits for a review: its held languages fail and nothing more is stored | `POST /v1/captionings/:uuid/reject` | `captionings:review` |
| `contracts` | The contract of this HTTP API, as JSON | `GET /v1/openapi.json` | `captionings:read` |
| `contracts` | The contract of this HTTP API, as YAML | `GET /v1/openapi.yaml` | `captionings:read` |
| `contracts` | The contract of the messages of the service, as JSON | `GET /v1/asyncapi.json` | `captionings:read` |
| `contracts` | The contract of the messages of the service, as YAML | `GET /v1/asyncapi.yaml` | `captionings:read` |
| `operations` | Work waiting and in progress, by job type | `GET /v1/operations/queue` | `operations:read` |
| `operations` | Metrics of the service | `GET /v1/operations/metrics` | `operations:read` |
| `operations` | The process is up | `GET /health/live` | Ninguno |
| `operations` | The process can serve | `GET /health/ready` | Ninguno |

Cada petición muestra en su descripción lo que hace y el ámbito que necesita. Las respuestas de ejemplo del contrato se guardan bajo la primera petición de cada operación, como `201 waiting`, `409 inProgress` o `409 autoCaptionsExist`: ábralas para ver el aspecto de una respuesta antes de enviar nada.

## 4. Comprobar la conexión

Envíe **The process can serve**. No necesita clave:

```json
{ "status": "ok", "checks": { "database": "ok" } }
```

Después, envíe **Work waiting and in progress, by job type**. Un `200` confirma que la clave funciona y tiene `operations:read`. Un `401` significa que la variable `key` está vacía o es incorrecta.

## 5. Pedir un subtitulado

Abra **Ask for the captioning of a file**. Su cuerpo indica solo un archivo:

```json
{ "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" } }
```

Sustituya el `uuid` por el de su archivo y envíela. La respuesta es `201 Created` con el subtitulado en el estado `waiting`. El cuerpo no tiene `request.uuid`, así que cada envío pide un subtitulado nuevo; mientras el primero sigue en curso, un segundo envío para el mismo archivo responde `409 captioning_in_progress`, porque un archivo nunca tiene dos subtitulados en curso.

La petición **(Speech in Spanish, into English and Portuguese)** envía todas las opciones:

```json
{
  "request": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01", "priority": "high" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "source_language": "es",
  "target_languages": ["en", "pt"]
}
```

La primera vez, la respuesta es `201`. Enviarla de nuevo responde `200` con el mismo subtitulado y no crea trabajo nuevo. Para pedir un subtitulado nuevo, sustituya el `uuid` por `{{$guid}}`, que Postman rellena con un uuid nuevo en cada envío, o elimine `request.uuid`, cuando haya terminado el subtitulado anterior del archivo.

La petición **(Caption again, replacing the automatic captions it has)** añade `"force": true`, necesario cuando `EXISTING_AUTO_CAPTIONS=keep` y el archivo ya tiene subtítulos automáticos; sin él, esa respuesta es `409 auto_captions_exist`. `force` no permite que empiece un segundo subtitulado mientras hay uno en curso.

## 6. Seguirlo

Abra **Read a captioning…**. En la pestaña **Params**, la variable de ruta `uuid` contiene el uuid del ejemplo; cámbiela por el `uuid` de su subtitulado. Envíela cada pocos segundos hasta que `status` sea `completed`, `failed` o `canceled`. Para no copiar el uuid en cada petición, añada una variable de colección `uuid` y escriba `{{uuid}}` como valor de la variable de ruta.

La respuesta muestra `transcription.uuid` y `translation.uuid`, las solicitudes enviadas a los otros servicios, y los `languages` con sus claves en el gestor de archivos, su estado, su historial y sus intentos. Un idioma fallido se reintenta con **Ask again for a failed language of a captioning**, configurando las variables de ruta `uuid` y `language`. Los propios subtítulos se leen en el gestor de archivos.

## 7. Listar, cancelar y observar el servicio

**List captionings, newest first** tiene nueve parámetros de consulta, `page`, `limit`, `cursor`, `status`, `reference`, `reference_prefix`, `file_uuid`, `language` y `language_status`, todos desactivados, con valores de ejemplo. Marque solo los que use y configure sus valores: un valor de ejemplo que se deje marcado filtra el listado por ese valor, o lo empieza en el lugar equivocado.

**Cancel a captioning…** responde `202` con el subtitulado en el estado `canceled`, o sin cambios cuando ya había terminado.

| Petición | Muestra |
|---|---|
| **Work waiting and in progress, by job type** | Los trabajos por tipo: pendientes, en proceso, en reintento, fallidos, y cuánto ha esperado el pendiente más antiguo |
| **Metrics of the service** | Mensajes, cola y llamadas a los otros servicios en la última hora. Añada la cabecera `Accept: text/plain` para el formato de Prometheus |

## Importar en su lugar el documento OpenAPI

El documento OpenAPI puede importarse directamente: **Import**, después el archivo `docs/api/openapi.yaml` del repositorio o el [documento OpenAPI](asset:api/openapi.yaml), y elija crear una **Postman Collection**. Postman escribe entonces su propia colección; cómo nombra y agrupa las peticiones y si crea las variables depende de sus ajustes de importación. Cree las variables `baseUrl` y `key`, configure la autorización de la colección como **Bearer Token** con `{{key}}` y asegúrese de que cada petición empieza por `{{baseUrl}}`. La colección del repositorio ya tiene todo esto.

## Cuando una petición falla

| Respuesta | Causa | Qué hacer |
|---|---|---|
| `401 unauthorized` | La variable `key` está vacía o es incorrecta, o la petición no hereda la autorización | Compruebe la variable y la pestaña **Authorization** |
| `403 insufficient_scope` | A la clave le falta el ámbito; `detail` lo indica | Use una clave con ese ámbito |
| `400 invalid_request` | El cuerpo o un parámetro no se ajusta al contrato; `detail` indica el campo | Corríjalo |
| `404 not_found` | La variable de ruta `uuid` no es un subtitulado de esta clave | Compruebe el `uuid` |
| `409 request_uuid_taken` | Otro solicitante ya ha usado el `request.uuid` del cuerpo | Use un uuid nuevo |
| `409 captioning_in_progress` | El archivo ya tiene un subtitulado en curso | Espere a que termine o cancélelo con **Cancel a captioning…** |
| `409 auto_captions_exist` | El archivo tiene subtítulos automáticos y se conservan | Añada `"force": true` |
| Sin respuesta | `baseUrl` es incorrecta o el servicio no está en marcha | Compruebe `baseUrl` con la petición de estado de salud |
