---
title: Subtitular cada medio nuevo
summary: Cómo hacer que cada audio y vídeo nuevo del gestor de archivos se subtitule por sí solo, qué archivos se toman y cuáles no, cómo elegir los idiomas y los tipos de medio, cómo ver esos subtitulados y cómo desactivarlo.
order: 30
---

Con el subtitulado automático, nadie pide subtítulos: cada audio o vídeo nuevo que anuncia el gestor de archivos se subtitula a los idiomas predeterminados. Esta guía lo activa, explica qué archivos se toman y muestra cómo seguirlos.

## Qué necesita

| Qué | Por qué |
|---|---|
| El `subscriber` en marcha, conectado al broker de mensajes en el que publica el gestor de archivos | El anuncio de un archivo nuevo es el evento `file_available` del gestor de archivos |
| `FILE_MANAGER_EVENT_NAMESPACE` igual al espacio de nombres del gestor de archivos | El `subscriber` se suscribe a `<FILE_MANAGER_EVENT_NAMESPACE>.file_available` y `.file_deleted` |
| Los otros tres servicios conectados | [Conectar los tres servicios](page:guides/connect-the-three-services) |

## 1. Configurar

```bash
AUTO_CAPTION=true
CAPTION_MEDIA_TYPES=video/,audio/
DEFAULT_TARGET_LANGUAGES=en,fr,pt
EXISTING_AUTO_CAPTIONS=replace
```

| Variable | Valor predeterminado | Significado |
|---|---|---|
| `AUTO_CAPTION` | `true` | Subtitular cada medio nuevo que anuncia el gestor de archivos |
| `CAPTION_MEDIA_TYPES` | `video/,audio/` | Prefijos de los tipos de medio que se subtitulan por sí solos, separados por comas. `video/` toma todos los vídeos; `video/mp4`, solo los vídeos MP4 |
| `DEFAULT_TARGET_LANGUAGES` | Ninguno | Los idiomas a los que se subtitula cada archivo, además del de su voz. Vacío significa solo la pista original |
| `EXISTING_AUTO_CAPTIONS` | `replace` | Con `keep`, un archivo que este servicio ya subtituló no se toca cuando se anuncia de nuevo |
| `CAPTION_KEY_TEMPLATE`, `CAPTION_LABEL_TEMPLATE` | `{language}-auto`, `{language_name} (auto)` | Cómo se nombran las pistas; véase [Pistas e idiomas](page:concepts/tracks-and-languages) |

El `subscriber`, el `worker` y la `api` leen estas variables; deles los mismos valores. Reinícielos después de un cambio.

Resultado esperado: el registro del `subscriber` muestra `Taking orders and events from captioning.inbox on the exchange events`.

## 2. Subir un archivo

Suba un audio o un vídeo al gestor de archivos como de costumbre. Cuando sus variantes están listas, el gestor de archivos publica `file_available`:

```json
{
  "uuid": "cfd7bea1-3949-4e02-915b-ff5bfaf0a869",
  "fired_at": "2026-12-11T09:00:00.000Z",
  "file": {
    "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e",
    "library": { "provider": "local", "external_id": "media" },
    "name": "Lesson 01",
    "media_type": "video/mp4"
  },
  "renditions": [
    { "key": "original", "kind": "original", "has_audio": true, "has_video": true, "size_bytes": 734003200 },
    { "key": "audio", "kind": "audio", "has_audio": true, "has_video": false, "size_bytes": 43253760 }
  ]
}
```

El `subscriber` inicia un subtitulado cuando se cumplen todas las condiciones siguientes:

| Condición | Cuando no se cumple |
|---|---|
| `AUTO_CAPTION` es `true` | No se hace nada |
| El tipo de medio empieza por uno de `CAPTION_MEDIA_TYPES` | No se hace nada |
| Al menos una variante tiene `has_audio: true` | No se hace nada |
| El archivo no tiene ningún subtitulado en curso (de `waiting` a `publishing`, o `needs_review`) | No se hace nada: un anuncio repetido mientras se subtitula el archivo no inicia nada |
| Con `EXISTING_AUTO_CAPTIONS=keep`, este servicio no ha guardado subtítulos automáticos del archivo | No se hace nada |

El subtitulado se crea con:

| Campo | Valor |
|---|---|
| `source` | `event` |
| Propietario | `file-manager` |
| `priority` | `normal` |
| `file.library` | La biblioteca en el gestor de archivos: su `provider` y su `external_id`, lo que la identifica en el proveedor, aquí `local` y `media` |
| `file.name` | El nombre del archivo |
| Variante | La elige el gestor de archivos cuando se pide el permiso: la variante más ligera con audio. Aquí, `audio` |
| `source_language` | Ninguno: un archivo del gestor de archivos no tiene idioma, así que el servicio de transcripción detecta el de la voz |
| `target_languages` | Los primeros `MAX_TARGETS` idiomas de `DEFAULT_TARGET_LANGUAGES` |

Se publica `captioning_started` y el subtitulado continúa como cualquier otro; véase [El recorrido de un subtitulado](page:concepts/the-flow-of-a-captioning).

Resultado esperado: un subtitulado con `source: event` para el archivo, que se ve como en el paso 3.

Un archivo que se ignora no deja ningún subtitulado ni ningún evento; el servicio no indica por qué se ignoró.

## 3. Ver los subtitulados automáticos

Los subtitulados iniciados por archivos nuevos pertenecen a la identidad `file-manager`. Una clave solo los ve con `captionings:read_all`:

```bash
curl -H "authorization: Bearer svk_dashboard.…" \
  "$CP/v1/captionings?file_uuid=0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e"
```

Cada uno tiene `"source": "event"`. En el bus, escuche `captioning.captioning_completed` y `captioning.captioning_failed` para saber cuándo termina cada uno; véase [Eventos y órdenes](page:guides/events-and-orders).

Resultado esperado: `200` con los subtitulados del archivo.

## Cuando se borra un archivo

Cuando el gestor de archivos publica `file_deleted`, se cancela cada subtitulado de ese archivo que sigue en curso, con el motivo `file_deleted` en su historial, y se publica `captioning_canceled`. Cuando las órdenes van por el bus, también se cancela la transcripción o la traducción en curso.

## Elegir los idiomas por archivo

El subtitulado automático usa siempre `DEFAULT_TARGET_LANGUAGES`. Para subtitular un archivo a otros idiomas, pídalo a través de la API o de la orden `caption_file` con `target_languages`; véase [Subtitular un archivo bajo petición](page:guides/caption-a-file-on-demand). Con `EXISTING_AUTO_CAPTIONS=keep`, añada `"force": true`.

## Desactivarlo

Configure `AUTO_CAPTION=false` y reinicie el `subscriber`. A partir de entonces se ignora `file_available`, y cada subtitulado tiene que pedirse a través de la API o de la orden `caption_file`. `file_deleted` sigue cancelando los subtitulados en curso de un archivo borrado.

## Qué puede fallar

| Síntoma | Causa | Qué hacer |
|---|---|---|
| Los archivos nuevos no se subtitulan | El `subscriber` no está en marcha o no está suscrito a los eventos del gestor de archivos | Busque `Taking orders and events from captioning.inbox` en el registro del `subscriber`; compruebe `FILE_MANAGER_EVENT_NAMESPACE` y que ambos usan el mismo exchange |
| Algunos archivos no se subtitulan | Su tipo de medio no empieza por un prefijo de `CAPTION_MEDIA_TYPES`, ninguna variante tiene audio, se están subtitulando o `keep` los retiene | Compare el evento del archivo con las condiciones anteriores |
| Los archivos solo se subtitulan en su propio idioma | `DEFAULT_TARGET_LANGUAGES` está vacío | Configúrelo |
| Todos los archivos nuevos fallan con `file_manager_<code>` o `file_manager_no_audio` | El gestor de archivos rechaza el permiso de lectura | Véase [Resolución de problemas](page:guides/troubleshooting) |
| `file_available` aparece rechazado en el registro | `EVENT_SIGNATURE_CHECK` rechaza su firma | Añada la clave del gestor de archivos a `EVENT_TRUSTED_KEYS_FILE`; véase [Seguridad](page:concepts/security) |
