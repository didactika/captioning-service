---
id: UC-005
name: followCaptioning
title: Seguir los subtitulados
actor: Requester, Reviewer
package: Captionings
status: draft
origin: code
sourceOfTruth: code
requirement: RF-007, RF-015
includes: 
extends: 
---

# UC-005 Seguir los subtitulados

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | **Requisitos** | [Análisis](../../../analysis/use-cases/followCaptioning/README.md) | [Diseño](../../../design/use-cases/followCaptioning/README.md) | [Implementación](../../../implementation/use-cases/followCaptioning/README.md) | [Pruebas](../../../implementation/use-cases/followCaptioning/README.md#pruebas) |

## Información del caso de uso

| Campo | Valor |
| --- | --- |
| Actor | Requester, Reviewer |
| Actores secundarios | Ninguno |
| Paquete | Captionings |
| Objetivo | Saber dónde están un subtitulado y sus pistas, qué se pidió a los demás servicios y qué debe comprobar una revisión. |
| Tipo | Principal, esencial |
| Nivel | Objetivo de usuario |
| Disparador | `GET /v1/captionings/{uuid}` o `GET /v1/captionings`. |
| Requisito | RF-007, RF-015 |
| Entidades del dominio | Captioning, Track, Review entry |

## Contexto

Un integrador lee un subtitulado, o lista los suyos por estado, referencia o archivo, página a página. Un revisor lista los que están en `needs_review` para decidir sobre ellos. La respuesta lleva todo lo necesario para seguir el trabajo sin preguntar a los demás servicios: el estado, a qué espera y hasta cuándo, la historia, cada pista con su estado y su fallo, los uuids de petición enviados a transcripción y traducción, y los tramos que debe comprobar una revisión.

## Partes interesadas e intereses

| Parte interesada | Interés |
| --- | --- |
| Solicitante | Ver solo sus subtitulados, y todos sus detalles, en una llamada. |
| Revisor | Encontrar todos los subtitulados que esperan una revisión, los pidiera quien los pidiera, con lo que hay que comprobar. |
| Otros solicitantes | Que sus subtitulados nunca se muestren a quien no puede verlos, ni siquiera que existen. |

## Precondiciones

- Quien llama tiene `captionings:read`. Con `captionings:read_all` ve los subtitulados de todos los solicitantes.

## Postcondiciones

- Éxito: Quien llama ve el subtitulado o la página que pidió.
- Fallo: No se muestra nada; la respuesta dice por qué.
- Garantía mínima: Nunca se revela un subtitulado de otro solicitante: responde `404` como si no existiera.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 | Envía `GET /v1/captionings/{uuid}`. | Comprueba la credencial y el permiso. |
| 2 |  | Busca el subtitulado entre los que puede ver quien llama. |
| 3 |  | Responde `200` con `status`, `waiting_on` y `deadline_at`, `history` (`{status, at, reason?}`), `target_languages` y `language`, cada pista (`language`, `kind`, `status`, `key`, `model`, `failure`, `stored_at`), las peticiones enviadas (`transcription`, `translation`), `failure` y `review`. |
| 4 | Envía `GET /v1/captionings` con `status`, `reference`, `file_uuid`, y `page` y `limit` o `cursor`. | Responde `200` en HAL, del más nuevo al más antiguo: `data`, `pagination` y `_links`. |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 4 | El revisor lista `status=needs_review` con `captionings:read_all`. | Lista los subtitulados de todos los solicitantes que esperan una revisión, cada uno con su `review`. | Fin |
| A2 | 4 | Quien llama pagina por `cursor`. | Responde la página siguiente y `pagination.nextCursor`; los enlaces solo llevan `self` y `next`. | Fin |
| A3 | 4 | Una cancelación llegó antes que su subtitulado. | Ese marcador no se lista. | Fin |

## Flujos de excepción

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| E1 | 1 | Sin credencial, o con una no válida. | Responde `401 unauthorized`. | Fin |
| E2 | 1 | A la credencial le falta `captionings:read`. | Responde `403 insufficient_scope`. | Fin |
| E3 | 2 | El subtitulado no existe o es de otro solicitante. | Responde `404 not_found`. | Fin |
| E4 | 4 | El cursor no lo escribió el servicio, `page` viene con `cursor`, o `page`/`limit` no son dígitos decimales. | Responde `400 invalid_request`. | Fin |
| E5 | 1 | Más de `RATE_LIMIT_PER_MINUTE` llamadas en un minuto. | Responde `429 rate_limited`. | Fin |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-013 | Un solicitante solo ve sus subtitulados salvo que tenga `captionings:read_all`; uno de otro responde `404`. |
| RN-020 | El `review` de un subtitulado lista lo que informaron la transcripción y las traducciones, con etapa, idioma y tiempos. |

## Requisitos especiales

| Requisito | Cómo condiciona este caso de uso |
| --- | --- |
| RNF-006 Seguridad | Cada ruta necesita una credencial con `captionings:read`. |
| RNF-007 Trazabilidad | La respuesta lleva la historia y los uuids de petición enviados a los demás servicios. |
| RNF-009 Interoperabilidad | Las listas siguen la forma HAL de `@didactika/prisma-autoread`; las respuestas siguen `docs/api/openapi.yaml`. |

## Puntos de extensión

| Punto | Dónde | Qué |
| --- | --- | --- |
| Decidir | Tras el paso 3, para un subtitulado en `needs_review` | El revisor sigue con [Revisar un subtitulado](../reviewCaptioning/README.md). |

## Escenarios

| ID | Camino | Resultado esperado | Cubierto por |
| --- | --- | --- | --- |
| S1 | Flujo principal | El subtitulado pedido se lista y se lee. | `tests/integration/captionings.spec.ts:260` |
| S2 | `captionings:read_all` | Lee los subtitulados de otros. | `tests/integration/api-hardening.spec.ts:120` |
| S3 | A3 | Una cancelación que llegó primero no se lista. | `tests/integration/captioning-lifecycle.spec.ts:350` |
| S4 | Plazo visible | Cada paso escribe un plazo, que se muestra con lo que espera. | `tests/integration/captioning-lifecycle.spec.ts:96` |
| S5 | E4 | `400` para un cursor que no escribió el servicio, y para page o limit que no son dígitos. | `tests/integration/api-hardening.spec.ts:137`, `:152` |
| S6 | A1 | Un subtitulado en revisión muestra su `review`. | `tests/integration/review.spec.ts:108` |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
