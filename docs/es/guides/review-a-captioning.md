---
title: Revisar un subtitulado
summary: Qué es un subtitulado en needs_review, cómo encontrar los que esperan, leer lo que indicaron la transcripción y las traducciones y el propio texto retenido, y aprobarlos, transcribirlos de nuevo o rechazarlos.
order: 45
---

El servicio de transcripción indica los tramos de un medio que dejó fuera de la transcripción, como unos segundos en los que el modelo de voz siguió escribiendo la misma palabra (`repetition`); el servicio de traducción indica los segmentos que no pudo traducir y dejó vacíos (`broken`). Ninguno de los dos hace fallar la petición por ello. Este servicio guarda lo que indican y, en lugar de guardar subtítulos que pueden estar mal, los retiene hasta que una persona decide.

```bash
export CP=https://captioning.example.org
export AUTH="authorization: Bearer svk_review.…"
```

## Qué necesita

| Qué | Dónde |
|---|---|
| Una clave con `captionings:review`, y con `captionings:read` y `captionings:read_all` para listar todos los subtitulados | [Autenticación](page:guides/authentication) |
| Un subtitulado en `needs_review` | El paso 1 de más abajo |

## Cuándo un subtitulado necesita una revisión

| Lo indica | Pistas retenidas | Pistas que se guardan enseguida |
|---|---|---|
| La transcripción (`transcript.review`) | La pista original y todas las traducciones | Ninguna |
| Una traducción (`target.review`) | Esa traducción | La pista original y las demás traducciones, como siempre |

Cuando todos los textos están listos y todas las pistas que no están retenidas han terminado, el subtitulado pasa a `needs_review`:

- no se guarda nada más, y sus idiomas retenidos quedan `held`;
- no tiene plazo (`deadline_at: null`, `waiting_on: captioning.review`): el barrido nunca lo da por perdido, ni reenvía nada, ni lo hace fallar, espere lo que espere;
- se revocan sus permisos de lectura; una nueva transcripción pide otros;
- se publica `captioning_review_required` con la lista que revisar;
- el archivo lo mantiene como su subtitulado en curso: una petición nueva para el archivo responde `409 captioning_in_progress` hasta que se decida.

Un subtitulado sin nada indicado sigue exactamente como antes. Los mensajes de versiones anteriores de los otros servicios, sin `review`, no tienen nada que revisar.

## 1. Encontrar los subtitulados que revisar

```bash
curl -H "$AUTH" "$CP/v1/captionings?status=needs_review&limit=50"
curl -H "$AUTH" "$CP/v1/captionings?language_status=held&language=en"
```

Listarlos necesita `captionings:read`, y `captionings:read_all` para ver los de todos los solicitantes. Cada subtitulado lleva `review`, primero la transcripción y después cada idioma, cada uno por su inicio:

```json
"review": [
  { "stage": "transcription", "language": "es", "start_ms": 1833400, "end_ms": 1845100, "reason": "repetition" },
  { "stage": "translation", "language": "en", "start_ms": 1846000, "end_ms": 1849200, "reason": "broken" }
]
```

| Campo | Significado |
|---|---|
| `stage` | `transcription` o `translation` |
| `language` | El idioma de la voz para la transcripción; el idioma de destino para una traducción |
| `start_ms`, `end_ms` | Dónde escuchar, en milisegundos desde el inicio del medio. Una traducción nombra un segmento de la transcripción; sus tiempos son los de ese segmento |
| `reason` | `repetition`: ahí se dejaron palabras fuera de la transcripción. `broken`: ese segmento quedó sin traducir |

## 2. Leer el texto retenido

El texto de cada idioma retenido se conserva y se puede leer como WebVTT, para leer los tramos indicados donde están antes de decidir:

```bash
curl -H "$AUTH" $CP/v1/captionings/3a7d9c21-5e4b-4f8a-9b6c-1d2e3f4a5b6c/languages/es/content
```

```text
WEBVTT

00:30:33.400 --> 00:30:45.100
Y entonces, como decíamos, el tema dos.
```

Necesita `captionings:review`, que lee el subtitulado de cualquier solicitante, o `captionings:read` para los subtitulados propios (todos con `captionings:read_all`). La respuesta es `text/vtt`; cuando el texto ya no se conserva (el idioma se guardó o falló y ningún reintento lo necesita), `404 content_not_kept`. `content_kept` en cada idioma del subtitulado indica cuáles se pueden leer. Compare los tiempos de `review` con las entradas del texto: una traducción nombra un segmento de la transcripción por sus tiempos.

Resultado esperado: `200` con el texto retenido como `text/vtt`.

## 3. Decidir

Cada decisión necesita `captionings:review`, actúa sobre el subtitulado de cualquier solicitante, no lleva cuerpo y responde con el subtitulado.

| Decisión | Llamada | Respuesta | Qué ocurre después |
|---|---|---|---|
| Los tramos no importan (música, silencio, una palabra repetida) | `POST /v1/captionings/{uuid}/approve` | `202`, `publishing` | Los idiomas retenidos se guardan como cualquier otro; termina `completed` |
| Hay que volver a transcribir | `POST /v1/captionings/{uuid}/retranscribe` | `202`, `waiting` | Se descartan todos los idiomas y `review`; el mismo subtitulado, con su uuid, idiomas y prioridad, vuelve a pedir la transcripción con una petición nueva y después las traducciones, y sus idiomas se escriben de nuevo con los mismos uuid |
| El texto retenido no merece guardarse | `POST /v1/captionings/{uuid}/reject` | `200`, `completed` o `failed` | Cada idioma retenido falla con `review_rejected` (`caption_failed`); no se guarda nada más. El subtitulado termina `completed` cuando ya se había guardado algún idioma (una traducción que no indicó nada), y `failed` con `review_rejected` cuando no se había guardado ninguno |

```bash
curl -X POST -H "$AUTH" $CP/v1/captionings/3a7d9c21-5e4b-4f8a-9b6c-1d2e3f4a5b6c/approve
```

Resultado esperado: el estado y el código de la fila elegida, con el subtitulado.

### Volver a transcribir en modo limpio cuando vuelve un bucle

Un bucle de palabras repetidas (`repetition`) que vuelve tras una nueva transcripción suele ser el modelo de voz escribiendo cada titubeo que oye. Devuelva el subtitulado con opciones para la transcripción:

```bash
curl -X POST -H "$AUTH" -H "content-type: application/json" \
  -d '{"transcript_mode": "clean", "region_max_seconds": 30}' \
  $CP/v1/captionings/3a7d9c21-5e4b-4f8a-9b6c-1d2e3f4a5b6c/retranscribe
```

| Opción | Significado |
|---|---|
| `transcript_mode` | `verbatim` escribe cada palabra tal como se dijo (lo predeterminado del servicio de transcripción); `clean` omite muletillas y repeticiones |
| `region_max_seconds` | La región más larga, en segundos, en que se corta el medio: mayor que 0 y hasta 600. Regiones más cortas impiden que un bucle se alargue |

Las dos son opcionales. Se guardan en el subtitulado (`transcription.mode` y `transcription.region_max_seconds`, y el paso `waiting` de su historial dice cuáles se pidieron) y se envían en cada transcripción posterior suya, por el bus y por la API; una opción omitida mantiene la que tenía el subtitulado, y sin cuerpo todo sigue como estaba. El servicio de transcripción comprueba los límites de su modelo: uno que no puede cumplir una opción hace fallar el subtitulado con `transcription_option_unsupported` (consulte [Errores](page:reference/errors)); vuelva a pedir el subtitulado sin ella. Un valor fuera de los límites de este servicio responde `400 invalid_request`.

Un idioma que rechazó una revisión no se puede reintentar (`409 language_not_retryable`); un idioma que falló por otro motivo sí, también después de aprobarse el subtitulado, y una traducción reintentada después de la aprobación no vuelve a retenerse por la transcripción que se aprobó. Solo un subtitulado en `needs_review` admite una decisión: cualquier otro responde `409 not_in_review`. Dos decisiones enviadas a la vez se toman una sola vez; la segunda responde `409`. Una nueva transcripción puede acabar otra vez en `needs_review` si la transcripción nueva indica los mismos tramos; entonces, la salida es aprobarlo o rechazarlo. `history` guarda cada decisión, como `publishing` con `reason: review_approved`.

## La clave de quien revisa

Una clave para una persona o una herramienta que revisa:

```bash
node dist/main.keys.js --id review-desk --scopes captionings:read,captionings:read_all,captionings:review
```

Véase [Autenticación](page:guides/authentication).
