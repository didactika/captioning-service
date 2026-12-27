---
title: Subtitular un archivo bajo petición
summary: Cómo pedir los subtítulos de un archivo a través de la API o de la orden caption_file, todos los campos de la solicitud, las respuestas que puede recibir y lo que ocurre después.
order: 20
---

Pida un subtitulado cuando quiera ya los subtítulos de un archivo: un archivo subido antes de activar el subtitulado automático, un archivo que se quiere subtitular a otros idiomas, o todos los archivos cuando `AUTO_CAPTION=false`. Esta guía usa la API; el mismo cuerpo sirve como la orden `caption_file` en el bus, que se describe al final.

## Qué necesita

| Qué | Dónde |
|---|---|
| Una clave con `captionings:write` | [Autenticación](page:guides/authentication). Añada `captionings:read` para seguir el subtitulado |
| El `uuid` del archivo en el gestor de archivos | El gestor de archivos. Cualquier audio o vídeo con una variante que tenga audio |
| El servicio conectado a los otros tres | [Conectar los tres servicios](page:guides/connect-the-three-services) |

```bash
export CP=https://captioning.example.org
export AUTH="authorization: Bearer svk_ingest.…"
```

## Pedir con los idiomas predeterminados

1. Envíe la solicitud mínima, que indica solo el archivo:

   ```bash
   curl -H "$AUTH" -H "content-type: application/json" -X POST $CP/v1/captionings \
     -d '{ "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" } }'
   ```

2. Guarde el `uuid` de la respuesta para seguir el subtitulado.

Resultado esperado: `201 Created` con el subtitulado en el estado `waiting`. El servicio crea un `uuid` para el subtitulado, hace que se detecte el idioma de la voz y subtitula el archivo a los idiomas de `DEFAULT_TARGET_LANGUAGES`.

## Pedir con todas las opciones

```bash
curl -H "$AUTH" -H "content-type: application/json" -X POST $CP/v1/captionings -d '{
  "request": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01", "priority": "high" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "source_language": "es",
  "target_languages": ["en", "pt"],
  "force": false
}'
```

| Campo | Obligatorio | Valor predeterminado | Significado |
|---|---|---|---|
| `request.uuid` | No | Un uuid nuevo | El `uuid` del subtitulado. Elíjalo usted para que la solicitud pueda repetirse sin riesgo: el mismo `request.uuid` nunca crea un segundo subtitulado |
| `request.reference` | No | Ninguno | Un texto libre suyo, de hasta 200 caracteres, que se devuelve en cada respuesta y en cada evento y se envía a los otros servicios dentro de sus solicitudes. Sin secretos ni datos personales |
| `request.priority` | No | `normal` | `high`, `normal` o `low`. Los trabajos de los subtitulados de mayor prioridad se toman primero, y la prioridad se pasa a los servicios de transcripción y de traducción |
| `file.uuid` | Sí | | El archivo en el gestor de archivos |
| `source_language` | No | Detectado | El idioma de la voz, como `es`. Cuando se indica, el servicio de transcripción transcribe en ese idioma en lugar de detectarlo |
| `target_languages` | No | `DEFAULT_TARGET_LANGUAGES` | Los idiomas a los que subtitular el archivo. Los repetidos cuentan una vez; el idioma de la voz recibe la pista original y ninguna traducida |
| `force` | No | `false` | Subtitular de nuevo el archivo aunque `EXISTING_AUTO_CAPTIONS=keep` y existan sus subtítulos automáticos. Un subtítulo de una persona nunca se sustituye |

Cualquier otro campo se rechaza con `400 invalid_request`. Los códigos de idioma son de dos o tres letras con una región opcional, como `pt-br`.

## La respuesta

| Estado | Significado |
|---|---|
| `201 Created` | Un subtitulado nuevo, en el estado `waiting` |
| `200 OK` | El `request.uuid` ya existía: el subtitulado tal como está ahora. No se ha creado nada nuevo, aunque el resto del cuerpo sea distinto |
| `400 invalid_request` | El cuerpo no se ajusta al contrato; `detail` indica el primer problema, como `file.uuid: Invalid UUID` |
| `409 request_uuid_taken` | Otro solicitante ya ha usado este `request.uuid`, o era de un subtitulado que borró la retención |
| `409 captioning_in_progress` | El archivo ya tiene un subtitulado en curso (de `waiting` a `publishing`, o `needs_review`); espere a que termine o cancélelo |
| `409 auto_captions_exist` | `EXISTING_AUTO_CAPTIONS=keep` y este servicio ya guardó subtítulos automáticos del archivo; envíe `"force": true` para subtitularlo de nuevo |
| `422 too_many_languages` | Más idiomas de destino que `MAX_TARGETS` (20), contados tras quitar los repetidos; también cuando proceden de `DEFAULT_TARGET_LANGUAGES` |

El cuerpo de `201` y `200` es el subtitulado:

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

El subtitulado se guarda y su inicio se pone en cola en una sola transacción, y se publica `captioning_started`. En este punto no se comprueba nada con el gestor de archivos: un archivo que no existe, o que no tiene audio, hace fallar el subtitulado más tarde, con `file_manager_not_found` (o `file_manager_<code>` en el bus) o `file_manager_no_audio`.

## Qué ocurre después

1. El `worker` pide la transcripción enseguida: `transcription_requested`; el servicio de transcripción le da turno y pide el medio (`media_requested`), que obtiene un permiso de lectura de una hora; después `transcribing`.
2. La transcripción pasa a ser la pista original; los demás idiomas se piden al servicio de traducción: `translating`.
3. Cada pista se guarda en el gestor de archivos a medida que está lista.
4. El subtitulado termina en `completed` cuando todos los idiomas terminaron y al menos uno se guardó o se conservó, y en `failed` cuando ninguno; cada idioma mantiene su propio resultado, y uno fallido se puede reintentar por separado (véase [Reintentar un idioma](page:guides/retry-a-language)). Cuando la transcripción o una traducción informaron de tramos que comprobar, espera en `needs_review` hasta que una persona decide: véase [Revisar un subtitulado](page:guides/review-a-captioning).

[Seguir un subtitulado](page:guides/follow-and-cancel) muestra cómo seguirlo; [El recorrido de un subtitulado](page:concepts/the-flow-of-a-captioning) explica cada paso.

## Subtitular de nuevo un archivo

Un archivo puede subtitularse de nuevo, por ejemplo a idiomas nuevos. Con `EXISTING_AUTO_CAPTIONS=replace`, el valor predeterminado, pídalo como de costumbre: las pistas automáticas nuevas sustituyen a los subtítulos automáticos con las mismas claves. Con `keep`, añada `"force": true`:

```json
{ "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "force": true }
```

Use un `request.uuid` nuevo, u omítalo: repetir el de un subtitulado anterior responde con ese subtitulado anterior.

Un archivo nunca tiene dos subtitulados en curso: mientras uno está en curso (de `waiting` a `publishing`, o `needs_review`), una solicitud nueva responde `409 captioning_in_progress`, con o sin `force`. Espere a que termine, o cancélelo, antes de pedirlo de nuevo.

## Pedir mediante una orden

La misma solicitud puede publicarse en el bus como la orden `caption_file`, con la clave de enrutamiento `captioning.caption_file` y los campos de sobre `uuid` y `fired_at`:

```json
{
  "uuid": "834247f9-d5d8-483b-91c1-190e8b100840",
  "fired_at": "2026-12-11T09:00:00.000Z",
  "request": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01", "priority": "high" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "source_language": "es",
  "target_languages": ["en", "pt"]
}
```

Las diferencias con la API:

- `request.uuid` es obligatorio: es la forma de reconocer los eventos que responden a su orden.
- Lo que la API rechaza con un problema se guarda y termina de inmediato en `captioning_failed`, porque usted espera un evento: `too_many_languages` cuando hay más idiomas que `MAX_TARGETS`, `captioning_in_progress` cuando el archivo ya tiene un subtitulado en curso y `auto_captions_exist` con `EXISTING_AUTO_CAPTIONS=keep` y sin `force`.
- El subtitulado pertenece a la identidad `order`; a través de la API solo puede leerse con `captionings:read_all`.

[Eventos y órdenes](page:guides/events-and-orders) trata las órdenes y los eventos que las responden.
