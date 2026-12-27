---
title: Reintentar un idioma fallido
summary: Cómo volver a pedir un solo idioma fallido de un subtitulado, sin pedir el subtitulado entero, y qué significa cada rechazo.
order: 42
---

Un idioma que falló (`status: failed`) se vuelve a pedir por separado, sin pedir el subtitulado entero. Use esta guía cuando haya corregido la causa del fallo.

## Qué necesita

| Qué | Dónde |
|---|---|
| Una clave con `captionings:write`, y con `captionings:read` para encontrar los idiomas fallidos | [Autenticación](page:guides/authentication) |
| Un subtitulado suyo, con un idioma en `failed` | [Seguir un subtitulado](page:guides/follow-and-cancel) |

```bash
export CP=https://captioning.example.org
export AUTH="authorization: Bearer svk_ingest.…"
```

## Reintentar

1. Encuentre los subtitulados con un idioma fallido, por ejemplo los de una campaña:

   ```bash
   curl -H "$AUTH" "$CP/v1/captionings?reference_prefix=campaign:2026-spring:&language_status=failed&limit=200"
   ```

2. Lea `failure.reason_code` del idioma y corrija la causa; véase [Errores](page:reference/errors).

3. Pida de nuevo el idioma:

   ```bash
   curl -H "$AUTH" -X POST $CP/v1/captionings/5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11/languages/pt/retry
   ```

Necesita `captionings:write`, y el subtitulado debe ser suyo, como para una cancelación.

4. Lea el subtitulado hasta que termine de nuevo; véase [Seguir un subtitulado](page:guides/follow-and-cancel).

Resultado esperado: `202` con el subtitulado, y después:

- una traducción se traduce de nuevo a partir del texto de la voz, con un `translation.uuid` nuevo que cuenta los intentos;
- el original se guarda de nuevo, cuando falló su guardado;
- el idioma vuelve a `pending` (o a `ready`), con `attempts` uno más alto y `retry_requested` en su historial;
- un subtitulado que había terminado vuelve a `translation_requested` o a `publishing`, con `reopened: language pt retried` en su historial, y termina de nuevo cuando terminan sus idiomas, con un `captioning_completed` o un `captioning_failed` nuevo: tome el último como resultado.

El texto de la voz se conserva mientras haya un idioma fallido, y se olvida con el subtitulado, `RETENTION_REQUEST_DAYS` después de terminar; véase [Pistas e idiomas](page:concepts/tracks-and-languages).

## Rechazos

| Respuesta | Por qué |
|---|---|
| `409 language_not_failed` | El idioma no está fallido; también el segundo de dos reintentos enviados a la vez, que traducen una sola vez |
| `409 language_not_retryable` | Una revisión lo rechazó, el texto de la voz ya no se conserva, o la transcripción falló y no hay ningún texto: pida de nuevo el subtitulado del archivo |
| `409 captioning_in_progress` | El archivo tiene otro subtitulado en curso; espere a que termine |
| `404 not_found` | El subtitulado no es suyo, o no tiene ese idioma |
