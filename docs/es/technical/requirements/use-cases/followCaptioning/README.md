---
id: UC-005
name: followCaptioning
title: Seguir los subtitulados
actor: Requester, Reviewer
package: Captionings
status: draft
origin: code
sourceOfTruth: code
entryPoints: GET /v1/captionings, GET /v1/captionings/:uuid, GET /v1/captionings/:uuid/languages/:language, GET /v1/captionings/:uuid/languages/:language/content
requirement: RF-007, RF-015, RF-016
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
| Actor | Solicitante, Revisor |
| Actores secundarios | Ninguno |
| Paquete | Subtitulados |
| Objetivo | Saber dónde están un subtitulado y sus pistas, qué se pidió a los demás servicios y qué debe comprobar una revisión. |
| Tipo | Principal, esencial |
| Nivel | Objetivo de usuario |
| Disparador | `GET /v1/captionings/{uuid}` o `GET /v1/captionings`. |
| Requisito | RF-007, RF-015 |
| Entidades del dominio | Subtitulado, Pista, Entrada de revisión |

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
| 3 |  | Responde `200` con `status`, `waiting_on` y `deadline_at`, `history` (`{status, at, reason?}`), `target_languages` y `language`, cada idioma (`uuid`, `language`, `kind`, `status`, `key`, `model`, `failure`, `attempts`, `translation.uuid`, `content_kept`, `history`, `stored_at`), las peticiones enviadas (`transcription` con sus opciones, `translation`), `failure` y `review`. |
| 4 | Envía `GET /v1/captionings` con `status`, `reference`, `reference_prefix`, `file_uuid`, `language`, `language_status`, y `page` y `limit` o `cursor`. | Responde `200` en HAL, del más nuevo al más antiguo: `data`, `pagination` y `_links`. Cada filtro se combina con los demás y lo sirve un índice. |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 4 | El revisor lista `status=needs_review` con `captionings:read_all`. | Lista los subtitulados de todos los solicitantes que esperan una revisión, cada uno con su `review`. | Fin |
| A2 | 4 | Quien llama pagina por `cursor`. | Responde la página siguiente y `pagination.nextCursor`; los enlaces solo llevan `self` y `next`. | Fin |
| A3 | 4 | Una cancelación llegó antes que su subtitulado. | Ese marcador no se lista. | Fin |
| A4 | 1 | Quien llama envía `GET /v1/captionings/{uuid}/languages/{language}`. | Responde ese idioma, con la visibilidad de su subtitulado; `404` para un idioma que el subtitulado no tiene. | Fin |
| A5 | 1 | Quien llama envía `GET /v1/captionings/{uuid}/languages/{language}/content`. | Responde el WebVTT mientras el texto se conserva, o `404 content_not_kept`; `captionings:review` lee el de cualquier solicitante. | Fin |
| A6 | 4 | Quien llama lista `language_status=failed`, o una campaña con `reference_prefix`. | Responde los subtitulados con un idioma que reintentar, que sigue con [Reintentar un idioma](../retryLanguage/README.md). | Fin |

## Flujos de excepción

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| E1 | 1 | Sin credencial, o con una no válida. | Responde `401 unauthorized`. | Fin |
| E2 | 1 | A la credencial le falta `captionings:read`. | Responde `403 insufficient_scope`. | Fin |
| E3 | 2 | El subtitulado no existe o es de otro solicitante. | Responde `404 not_found`. | Fin |
| E4 | 4 | El cursor no lo escribió el servicio, `page` viene con `cursor`, `page`/`limit` no son dígitos decimales, o un filtro tiene un valor que no admite (`completed_with_failures` entre ellos). | Responde `400 invalid_request`. | Fin |
| E5 | 1 | Más de `RATE_LIMIT_PER_MINUTE` llamadas en un minuto. | Responde `429 rate_limited`. | Fin |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-013 | Un solicitante solo ve sus subtitulados salvo que tenga `captionings:read_all`; uno de otro responde `404`. |
| RN-020 | El `review` de un subtitulado lista lo que informaron la transcripción y las traducciones, con etapa, idioma y tiempos. |
| RN-026 | Cada idioma tiene un uuid derivado del subtitulado y del idioma. |
| RN-027 | Cada paso de un idioma queda en su historial. |
| RN-029 | El texto de un idioma se puede leer mientras se conserva. |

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
| Reintentar | Tras el paso 3 o A6, para un idioma fallido | El solicitante sigue con [Reintentar un idioma](../retryLanguage/README.md). |

## Escenarios

| ID | Camino | Resultado esperado | Cubierto por |
| --- | --- | --- | --- |
| S1 | Flujo principal | El subtitulado pedido se lista y se lee. | `tests/integration/captionings.spec.ts:260` |
| S2 | `captionings:read_all` | Lee los subtitulados de otros. | `tests/integration/api-hardening.spec.ts:120` |
| S3 | A3 | Una cancelación que llegó primero no se lista. | `tests/integration/captioning-lifecycle.spec.ts:350` |
| S4 | Plazo visible | Cada paso escribe un plazo, que se muestra con lo que espera. | `tests/integration/captioning-lifecycle.spec.ts:96` |
| S5 | E4 | `400` para un cursor que no escribió el servicio, y para page o limit que no son dígitos. | `tests/integration/api-hardening.spec.ts:137`, `:152` |
| S6 | A1 | Un subtitulado en revisión muestra su `review`. | `tests/integration/review.spec.ts:110` |
| S7 | A4 | Se lee un idioma; `404` para otro solicitante o para un idioma que no tiene. | `tests/integration/languages.spec.ts:158` |
| S8 | A5 | Se responde el texto retenido; `content_not_kept` una vez guardado. | `tests/integration/languages.spec.ts:284` |
| S9 | Paso 4, A6 | Listado por idioma de destino, estado de un idioma y prefijo de la referencia, combinados; `completed_with_failures` rechazado. | `tests/integration/languages.spec.ts:306` |
| S10 | Índice de cada filtro | El plan de cada filtro usa su índice. | `tests/integration/languages.spec.ts:330` |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
