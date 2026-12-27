---
title: Primera solicitud
summary: Desde cero hasta los subtítulos de un archivo, pidiendo el subtitulado con curl, siguiéndolo hasta que termina y encontrando sus pistas en el gestor de archivos.
order: 30
---

Esta página subtitula un archivo a través de la API. Supone que el servicio funciona como se describe en [Instalación](page:getting-started/installation) y que está conectado a un gestor de archivos, a un servicio de transcripción y a un servicio de traducción, como en [Conectar los tres servicios](page:guides/connect-the-three-services). Todos los identificadores que siguen son inventados; use el `uuid` de un audio o un vídeo real de su gestor de archivos.

## 1. Disponer de una clave

Necesita una clave de servicio con los ámbitos `captionings:read` y `captionings:write`. La clave `admin` creada durante la instalación tiene ambos. Guárdela en una variable del shell:

```bash
export CP=http://localhost:3000
export AUTH="authorization: Bearer svk_admin.…"
```

## 2. Pedir el subtitulado

```bash
curl -H "$AUTH" -H "content-type: application/json" -X POST $CP/v1/captionings -d '{
  "request": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01", "priority": "high" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "source_language": "es",
  "target_languages": ["en", "pt"]
}'
```

| Campo | Significado |
|---|---|
| `request.uuid` | Su identificador del subtitulado, que pasa a ser su `uuid`. Opcional: si se omite, el servicio crea uno. Enviar de nuevo el mismo no crea trabajo nuevo |
| `request.reference` | Un texto libre suyo, de hasta 200 caracteres, que se devuelve en cada respuesta y en cada evento |
| `request.priority` | `high`, `normal` (el valor predeterminado) o `low`: qué subtitulados toma primero el `worker` |
| `file.uuid` | El archivo en el gestor de archivos. Obligatorio |
| `source_language` | El idioma de la voz. Si se omite, lo detecta el servicio de transcripción |
| `target_languages` | Los idiomas a los que traducir. Si se omiten, los de `DEFAULT_TARGET_LANGUAGES` |

La respuesta es `201 Created` con el subtitulado, a la espera de empezar:

```json
{
  "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11",
  "reference": "course-2026/unit-01",
  "priority": "high",
  "source": "api",
  "status": "waiting",
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e", "library": null, "name": null },
  "source_language": "es",
  "language": null,
  "target_languages": ["en", "pt"],
  "transcription": { "uuid": null, "finished_at": null, "mode": null, "region_max_seconds": null },
  "translation": { "uuid": null },
  "languages": [],
  "review": [],
  "failure": null,
  "waiting_on": "captioning.job",
  "deadline_at": "2026-12-11T15:00:00.100Z",
  "last_progress_at": "2026-12-11T09:00:00.100Z",
  "history": [{ "status": "waiting", "at": "2026-12-11T09:00:00.100Z" }],
  "created_at": "2026-12-11T09:00:00.100Z",
  "started_at": null,
  "finished_at": null
}
```

## 3. Seguirlo

```bash
curl -H "$AUTH" $CP/v1/captionings/5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11
```

Pregunte cada pocos segundos. `status` pasa por:

| Estado | Qué está ocurriendo |
|---|---|
| `waiting` | El servicio está a punto de enviarlo |
| `transcription_requested`, `transcribing`, `transcribed` | En la cola del servicio de transcripción, transcribiéndose, transcrito. `transcription.uuid` es la solicitud que se le envió |
| `translation_requested` | En la cola del servicio de traducción |
| `publishing` | Todos los textos están listos y las pistas se están guardando |
| `needs_review` | Se indicó algo que comprobar; espera a una persona ([Revisar un subtitulado](page:guides/review-a-captioning)) |
| `translating` | La pista original está escrita y el servicio de traducción la traduce. `translation.uuid` es la solicitud que se le envió |
| `completed`, `failed`, `canceled` | Ha terminado |

Cuando ha terminado, la respuesta tiene este aspecto:

```json
{
  "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11",
  "reference": "course-2026/unit-01",
  "priority": "high",
  "source": "api",
  "status": "completed",
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e", "library": null, "name": null },
  "source_language": "es",
  "language": "es",
  "target_languages": ["en", "pt"],
  "transcription": { "uuid": "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c", "finished_at": "2026-12-11T09:02:17.500Z", "mode": null, "region_max_seconds": null },
  "translation": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" },
  "languages": [
    { "uuid": "ccdbdd72-f0a8-5f11-a318-37b4458403ab", "language": "es", "kind": "original", "status": "stored", "key": "es-auto", "model": "primary", "sha256": "812a1ae9a82f314f31a0a65ff30d265ae94acc2ba73964b1b976e6d6cd0a4acb", "failure": null, "attempts": 1, "translation": { "uuid": null }, "content_kept": false, "history": [{ "status": "ready", "at": "2026-12-11T09:02:17.500Z" }, { "status": "stored", "at": "2026-12-11T09:02:18.300Z" }], "stored_at": "2026-12-11T09:02:18.300Z" },
    { "uuid": "9d9f5ab4-f18f-52f4-a742-78cd51f6261a", "language": "en", "kind": "translated", "status": "stored", "key": "en-auto", "model": "from_romance", "sha256": "91aba74923a6ef5c5c6c4d173cf5ea13d4963a26624b8de4bb006a99bf7bb59e", "failure": null, "attempts": 1, "translation": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" }, "content_kept": false, "history": [{ "status": "pending", "at": "2026-12-11T09:02:17.500Z" }, { "status": "ready", "at": "2026-12-11T09:02:30.900Z" }, { "status": "stored", "at": "2026-12-11T09:02:31.000Z" }], "stored_at": "2026-12-11T09:02:31.000Z" },
    { "uuid": "49d81100-f337-513f-9392-fa3e11151fb1", "language": "pt", "kind": "translated", "status": "kept", "key": "pt-auto", "model": "to_romance", "sha256": "4c15577f5ef2946bc81eed0e0cab522a0a25d6d83a8d693b53cb39a221c7904e", "failure": null, "attempts": 1, "translation": { "uuid": "17938d41-e758-4182-820d-b869657cb73d" }, "content_kept": false, "history": [{ "status": "pending", "at": "2026-12-11T09:02:17.500Z" }, { "status": "ready", "at": "2026-12-11T09:02:30.900Z" }, { "status": "kept", "at": "2026-12-11T09:02:31.400Z" }], "stored_at": "2026-12-11T09:02:31.400Z" }
  ],
  "review": [],
  "failure": null,
  "waiting_on": "none",
  "deadline_at": null,
  "last_progress_at": "2026-12-11T09:02:31.400Z",
  "history": [
    { "status": "waiting", "at": "2026-12-11T09:00:00.100Z" },
    { "status": "transcribing", "at": "2026-12-11T09:00:00.900Z" },
    { "status": "translating", "at": "2026-12-11T09:02:17.800Z" },
    { "status": "completed", "at": "2026-12-11T09:02:31.400Z" }
  ],
  "created_at": "2026-12-11T09:00:00.100Z",
  "started_at": "2026-12-11T09:00:00.900Z",
  "finished_at": "2026-12-11T09:02:31.400Z"
}
```

Cómo leerla:

- `language` es el idioma de la voz tal como lo encontró la transcripción.
- Cada entrada de `languages` es una pista de subtítulos, un registro propio con un `uuid` que no cambia en ningún reintento y un `history` de sus cambios; una fallida se puede volver a pedir (véase [Reintentar un idioma](page:guides/retry-a-language)). `stored` significa que este servicio la guardó; `kept`, que un subtítulo puesto por una persona ya tenía esa clave y se dejó tal como estaba.
- `key` es el nombre del subtítulo en el gestor de archivos.
- `model` es el modelo o la ruta que el otro servicio indicó para el texto; `sha256` es la huella de los segmentos a partir de los que se escribió la pista.
- `file.library` y `file.name` se rellenan cuando el servicio leyó el archivo de la API del gestor de archivos o de su evento `file_available`. Un subtitulado pedido a través de esta API, con el gestor de archivos accesible por el bus, que es la opción predeterminada, los deja en `null`.

## 4. Encontrar los subtítulos

El servicio de subtitulado no conserva las pistas: son subtítulos del archivo en el gestor de archivos, con las claves `es-auto`, `en-auto` y `pt-auto` y etiquetas como `Español (auto)`. Léalas en el gestor de archivos, por ejemplo con su ruta `GET /v1/files/{uuid}/attachments/caption/en-auto`.

Una pista tiene este aspecto, un archivo WebVTT con una entrada por segmento:

```text
WEBVTT

00:00:01.200 --> 00:00:04.380
Bienvenidos a la primera sesión del curso.

00:00:04.600 --> 00:00:08.120
Hoy veremos cómo se organiza el material.
```

## Qué puede fallar

| Respuesta o resultado | Significado | Qué hacer |
|---|---|---|
| `401 unauthorized` | Falta la clave o es incorrecta | Compruebe la cabecera `authorization` |
| `403 insufficient_scope` | A la clave le falta `captionings:write` o `captionings:read` | Use una clave con ese ámbito |
| `400 invalid_request` | El cuerpo no se ajusta al contrato; `detail` indica el campo | Corríjalo |
| `409 captioning_in_progress` | El archivo ya tiene un subtitulado en curso | Espere a que termine o cancélelo |
| `409 auto_captions_exist` | `EXISTING_AUTO_CAPTIONS=keep` y el servicio ya guardó subtítulos automáticos de este archivo | Envíe `"force": true` para subtitularlo de nuevo |
| `422 too_many_languages` | Más idiomas de destino que `MAX_TARGETS` (20) | Pida menos |
| Se queda en `waiting` | No hay ningún `worker` en marcha o el archivo todavía no está disponible | Véase [Resolución de problemas](page:guides/troubleshooting) |
| Termina en `failed` | `failure.reason_code` indica el motivo, como `file_manager_no_audio` o `transcription_media_access_denied` | Véase [Errores](page:reference/errors) |

## Siguientes pasos

- [Subtitular un archivo bajo petición](page:guides/caption-a-file-on-demand) cubre todas las opciones de la solicitud.
- [Subtitular cada medio nuevo](page:guides/caption-every-new-medium) activa el subtitulado automático.
- [Seguir un subtitulado](page:guides/follow-and-cancel) lista y filtra subtitulados; [Cancelar un subtitulado](page:guides/cancel-a-captioning) detiene uno.
