---
id: UC-010
name: retryLanguage
title: Reintentar un idioma
actor: Requester
package: Captionings
status: draft
origin: code
sourceOfTruth: code
entryPoints: POST /v1/captionings/:uuid/languages/:language/retry, RETRANSLATION
requirement: RF-017, RF-016, RF-009
includes: 
extends: 
---

# UC-010 Reintentar un idioma

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | **Requisitos** | [Análisis](../../../analysis/use-cases/retryLanguage/README.md) | [Diseño](../../../design/use-cases/retryLanguage/README.md) | [Implementación](../../../implementation/use-cases/retryLanguage/README.md) | [Pruebas](../../../implementation/use-cases/retryLanguage/README.md#pruebas) |

## Información del caso de uso

| Campo | Valor |
| --- | --- |
| Actor | Solicitante |
| Actores secundarios | Servicio de traducción (vuelve a traducir el idioma), Gestor de archivos (vuelve a guardar el original) |
| Paquete | Subtitulados |
| Objetivo | Conseguir un idioma que falló, sin volver a pedir todo el subtitulado ni pagar de nuevo su transcripción. |
| Tipo | Principal, esencial |
| Nivel | Objetivo de usuario |
| Disparador | `POST /v1/captionings/{uuid}/languages/{language}/retry`, normalmente tras `caption_failed`, o tras encontrar el subtitulado con `GET /v1/captionings?language_status=failed`. |
| Requisito | RF-017, RF-016, RF-009 |
| Entidades del dominio | Subtitulado, Idioma (pista), Petición remota, Trabajo |

## Contexto

Un subtitulado tiene una sola transcripción, compartida por todos sus idiomas, y después cada idioma sigue su propio camino: un motor de traducción puede estar caído para un idioma, o se puede rechazar un guardado. El subtitulado se completa igualmente con los idiomas que se guardaron, y cada idioma fallido conserva su propio fallo. Una vez corregida la causa, el solicitante vuelve a pedir ese único idioma: el servicio lo vuelve a traducir desde el texto del habla que conservó, o vuelve a guardar el original, y reabre el subtitulado hasta que ese idioma termina.

## Partes interesadas e intereses

| Parte interesada | Interés |
| --- | --- |
| Solicitante | Conseguir el idioma que falta sin un subtitulado nuevo, sin una transcripción nueva y sin una segunda traducción del mismo reintento; leer el resultado como siempre, por el subtitulado y sus eventos. |
| Quien ve el vídeo | Recibir el subtítulo en su idioma una vez corregida la causa. |
| Servicio de traducción | Recibir una petición por reintento, con un solo idioma de destino, y nunca el mismo reintento dos veces. |
| Operador | Poder encontrar todos los idiomas que reintentar (`language_status=failed`) y ver cada intento en el historial del idioma. |
| Revisor | Un texto que rechazó una revisión nunca se guarda mediante un reintento. |

## Precondiciones

- El solicitante tiene `captionings:write` y es el solicitante del subtitulado (tenga los demás permisos que tenga).
- El subtitulado tiene un registro del idioma, y el idioma está `failed`.
- El texto del idioma original se conserva (RN-029): algún idioma del subtitulado está fallido.

## Postcondiciones

- Éxito, traducción: el idioma está `pending`, con `attempts` uno más alto, un `translation.uuid` nuevo y `retry_requested` en su historial; se encola un trabajo `RETRANSLATION`. El subtitulado está en `translation_requested` (reabierto si había terminado o esperaba una revisión) y vuelve a terminar según RN-012 cuando terminan sus idiomas.
- Éxito, original: el idioma está `ready`, con `attempts` uno más alto y `retry_requested` en su historial; se encola un trabajo `TRACK_PUBLICATION`; el subtitulado está en `publishing` (o sigue en la traducción).
- Fallo: no cambia nada; la respuesta dice por qué.
- Garantía mínima: un reintento enviado dos veces a la vez traduce una sola vez, y un subtitulado reabierto nunca deja a su archivo con dos subtitulados en curso.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 | Oye `caption_failed`, o envía `GET /v1/captionings?language_status=failed`. | Da el idioma fallido con su `uuid`, su fallo y el subtitulado. |
| 2 | Envía `GET /v1/captionings/{uuid}/languages/{language}`. | Responde el idioma: `status: failed`, `failure`, `attempts`, `translation.uuid` y `history`. |
| 3 | Envía `POST /v1/captionings/{uuid}/languages/{language}/retry`. | Comprueba el permiso `captionings:write` y que el subtitulado es del solicitante. |
| 4 |  | Bloquea la fila del subtitulado, lee sus idiomas y comprueba que este está `failed`, que no lo rechazó una revisión y que el texto del original se conserva. |
| 5 |  | El idioma es una traducción y el subtitulado había terminado: comprueba que su archivo no tiene otro subtitulado en curso, y lo pasa a `translation_requested` con `reopened: language <code> retried` en su historial, `finished_at` y `failure` vaciados, y un plazo nuevo. |
| 6 |  | Pasa el idioma a `pending` con `retry_requested`, `attempts` + 1, un `translation.uuid` nuevo con el nombre del subtitulado, el idioma y el intento, y su fallo y su texto vaciados; encola `RETRANSLATION`. |
| 7 |  | Anota `retry_language` en el registro de auditoría. |
| 8 | Recibe `202` con el subtitulado. | |
| 9 |  | `RETRANSLATION` envía `translate_content` (bus) o `POST /v1/translations` (API) con el texto del original, su idioma como origen y solo este idioma como destino. |
| 10 | Oye `caption_published` del idioma y después `captioning_completed`. | Toma el resultado como el de cualquier traducción (UC-004), guarda el idioma y vuelve a cerrar el subtitulado. |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 5 | El idioma es el original, cuyo guardado falló. | Pasa el subtitulado a `publishing` (reabierto si había terminado), el idioma a `ready` con `retry_requested` y `attempts` + 1, y encola `TRACK_PUBLICATION`; el guardado sigue como en UC-004. | Paso 7 |
| A2 | 5 | El subtitulado sigue traduciendo. | Se queda en su estado; el reintento se anota en su historial y su plazo vuelve a empezar. | Paso 6 |
| A3 | 5 | El subtitulado está en `publishing` y se reintenta una traducción. | Vuelve a `translation_requested`, con el motivo en su historial. | Paso 6 |
| A4 | 5 | El subtitulado espera una revisión. | Pasa a `translation_requested` (o a `publishing` para el original); cuando el idioma reintentado termina y quedan idiomas retenidos, vuelve a esperar en `needs_review`. | Paso 6 |
| A5 | 10 | La traducción del idioma vuelve a fallar. | El idioma vuelve a fallar, con `caption_failed`; el subtitulado vuelve a terminar según RN-012 y se puede reintentar otra vez. | Fin |
| A6 | 10 | El subtitulado se había aprobado tras una revisión de su transcripción. | El idioma traducido de nuevo no se retiene por esa revisión. | Paso 10 |
| A7 | 9 | Al servicio de traducción se llega por su API. | La consulta del subtitulado lee también esta petición, por su propio `request.uuid`, hasta que termina. | Paso 10 |

## Flujos de excepción

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| E1 | 3 | Sin credencial, o con una no válida. | Responde `401 unauthorized`. | Fin |
| E2 | 3 | A la credencial le falta `captionings:write`. | Responde `403 insufficient_scope`. | Fin |
| E3 | 3 | El subtitulado no existe o es de otro solicitante. | Responde `404 not_found`. | Fin |
| E4 | 4 | El subtitulado no tiene ese idioma y no lo pidió. | Responde `404 not_found`. | Fin |
| E5 | 4 | El idioma no está `failed`, o un reintento enviado a la vez se adelantó. | Responde `409 language_not_failed`; no cambia nada. | Fin |
| E6 | 4 | Una revisión rechazó el idioma o su original, el texto del habla ya no se conserva, o el subtitulado falló antes de que existiera ese texto (falló su transcripción). | Responde `409 language_not_retryable`: el subtitulado se vuelve a pedir entero. | Fin |
| E7 | 5 | El archivo tiene otro subtitulado en curso. | Responde `409 captioning_in_progress`; no cambia nada. | Fin |
| E8 | 9 | La orden superaría `EVENT_MAX_BYTES`, o la API la rechaza. | El idioma vuelve a fallar (`translation_content_too_large`, `translation_<code>`), con `caption_failed`. | Fin |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-026 | El uuid de un idioma se deriva del subtitulado y del idioma: el mismo en cada reintento y en cada evento. |
| RN-027 | Cada paso de un idioma se escribe en su historial y se avisa con su propio evento. |
| RN-028 | Solo se reintenta un idioma fallido, en la fila bloqueada, traducido de nuevo desde el original o guardado de nuevo; el subtitulado se reabre y vuelve a terminar. |
| RN-029 | El texto del original se conserva mientras algún idioma está fallido. |
| RN-012 | El subtitulado termina `completed` con al menos un idioma guardado o conservado, `failed` con ninguno. |
| RN-003 | Un archivo nunca tiene dos subtitulados en curso, tampoco cuando se reabre uno. |
| RN-013 | Solo su propio solicitante actúa sobre un subtitulado. |

## Requisitos especiales

| Requisito | Cómo condiciona este caso de uso |
| --- | --- |
| RNF-002 Fiabilidad | Las comprobaciones, los pasos, el trabajo y el historial se escriben en una sola transacción sobre la fila bloqueada; el uuid de petición del reintento es derivado, así que un trabajo que se vuelve a ejecutar envía la misma petición, que el servicio de traducción toma una sola vez. |
| RNF-006 Seguridad | Necesita `captionings:write`; `captionings:read_all` no deja a un solicitante reintentar el subtitulado de otro. |
| RNF-007 Trazabilidad | `attempts`, `translation.uuid` y el historial del idioma, y el historial del subtitulado, dicen qué se reintentó y cuándo; el registro de auditoría dice quién. |
| RNF-010 Seguridad de los subtítulos publicados | Un idioma que rechazó una revisión nunca se reintenta. |

## Puntos de extensión

| Punto | Dónde | Qué |
| --- | --- | --- |
| Volver a la traducción | Paso 9 | Sigue como la traducción de [Subtitular un archivo](../captionFile/README.md), paso 7, para un idioma. |
| Volver al guardado | Flujo alternativo A1 | Sigue como el guardado de [Subtitular un archivo](../captionFile/README.md), paso 9. |

## Escenarios

| ID | Camino | Resultado esperado | Cubierto por |
| --- | --- | --- | --- |
| S1 | Flujo principal | La traducción fallida se vuelve a enviar con una petición nueva, se guarda, y el subtitulado vuelve a completarse. | `tests/integration/languages.spec.ts:172` |
| S2 | A1 | El original cuyo guardado falló se vuelve a guardar y el subtitulado fallido se completa. | `tests/integration/languages.spec.ts:200` |
| S3 | E3, E4, E5, E6 | `404` para otro solicitante o un idioma desconocido, `409 language_not_failed`, `409 language_not_retryable` tras una transcripción fallida. | `tests/integration/languages.spec.ts:224` |
| S4 | E6, rechazado | `409 language_not_retryable` para un idioma que rechazó una revisión. | `tests/integration/languages.spec.ts:242` |
| S5 | Dos reintentos a la vez | Un `202`, un `409`, un `RETRANSLATION`, una orden. | `tests/integration/languages.spec.ts:252` |
| S6 | E7 | `409 captioning_in_progress`; el idioma sigue fallido. | `tests/integration/languages.spec.ts:265` |
| S7 | A6 | Tras una revisión aprobada, el idioma traducido de nuevo se guarda, no se retiene. | `tests/integration/review.spec.ts:261` |
| S8 | A7, A5 | Por la API: una petición propia con un solo destino; vuelve a fallar y el subtitulado vuelve a completarse. | `tests/integration/api-transport.spec.ts:56` |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
