---
title: Cancelar un subtitulado
summary: Cómo cancelar un subtitulado en curso a través de la API, qué hace la cancelación y las otras formas en que se cancela un subtitulado.
order: 43
---

Cancele un subtitulado que ya no quiera, para que no se haga más trabajo por él. Los idiomas ya guardados se quedan en el gestor de archivos.

## Qué necesita

| Qué | Dónde |
|---|---|
| Una clave con `captionings:write` | [Autenticación](page:guides/authentication) |
| El `uuid` de un subtitulado suyo que no haya terminado | [Seguir un subtitulado](page:guides/follow-and-cancel) |

```bash
export CP=https://captioning.example.org
export AUTH="authorization: Bearer svk_ingest.…"
```

## Cancelar a través de la API

1. Envíe la cancelación:

   ```bash
   curl -H "$AUTH" -X DELETE $CP/v1/captionings/ec786b8e-9100-44af-aea7-63057c93d17b
   ```

El subtitulado debe ser suyo, tenga los ámbitos que tenga: `captionings:read_all` permite leer los subtitulados de otros, no cancelarlos (`404`). Un subtitulado iniciado por una orden o por un archivo nuevo se cancela con la orden `cancel_captioning`.

Resultado esperado: `202 Accepted` con el subtitulado después de la cancelación:

```json
{
  "uuid": "ec786b8e-9100-44af-aea7-63057c93d17b",
  "reference": null,
  "priority": "normal",
  "source": "api",
  "status": "canceled",
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e", "library": { "provider": "local", "external_id": "media" }, "name": "Lesson 02" },
  "source_language": null,
  "language": null,
  "target_languages": ["en"],
  "transcription": { "uuid": "1c6f4776-ed01-478a-a626-1cf7ecc1cb8c", "finished_at": null, "mode": null, "region_max_seconds": null },
  "translation": { "uuid": null },
  "languages": [],
  "review": [],
  "failure": null,
  "waiting_on": "none",
  "deadline_at": null,
  "last_progress_at": "2026-12-11T09:03:10.000Z",
  "history": [
    { "status": "waiting", "at": "2026-12-11T09:02:00.000Z" },
    { "status": "transcribing", "at": "2026-12-11T09:02:00.500Z" },
    { "status": "canceled", "at": "2026-12-11T09:03:10.000Z", "reason": "canceled" }
  ],
  "created_at": "2026-12-11T09:02:00.000Z",
  "started_at": "2026-12-11T09:02:00.500Z",
  "finished_at": "2026-12-11T09:03:10.000Z"
}
```

### Qué hace una cancelación

En una sola transacción:

- el subtitulado pasa a `canceled`, con `finished_at`;
- sus idiomas aún `pending`, `ready`, `storing` o `held` pasan a `canceled`, cada uno con `caption_canceled`; los idiomas ya guardados se quedan en el gestor de archivos;
- se borran las partes de resultados que tenía;
- se publica `captioning_canceled`;
- se avisa al servicio que trabaja en él: con `SERVICES_TRANSPORT` `bus` o `both`, se envía `cancel_transcription` si se estaba transcribiendo, o `cancel_translation` si se estaba traduciendo; con `api`, se pone en cola un trabajo `REMOTE_CANCELLATION`, que llama a `DELETE /v1/transcriptions/{uuid}` o a `DELETE /v1/translations/{uuid}` en ese servicio. Un resultado que todavía llegue se descarta.

Un subtitulado que ya ha terminado se queda como está, y la respuesta sigue siendo `202` con el subtitulado sin cambios.

### Otras formas de cancelar

| Forma | Efecto |
|---|---|
| La orden `cancel_captioning` en el bus | Lo mismo que la API, con cualquier subtitulado en curso: pedido por la API, por una orden o por un archivo nuevo. Si llega antes que la orden `caption_file` que cancela, el servicio guarda un subtitulado cancelado con ese `uuid`, sin publicar nada, y la orden posterior no crea trabajo |
| El gestor de archivos borra el archivo (`file_deleted`) | Se cancela cada subtitulado en curso del archivo, con el motivo `file_deleted` |
