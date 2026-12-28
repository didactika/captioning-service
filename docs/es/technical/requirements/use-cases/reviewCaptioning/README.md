---
id: UC-009
name: reviewCaptioning
title: Revisar un subtitulado
actor: Reviewer
package: Captionings
status: draft
origin: code
sourceOfTruth: code
entryPoints: POST /v1/captionings/:uuid/approve, POST /v1/captionings/:uuid/retranscribe, POST /v1/captionings/:uuid/reject
requirement: RF-014, RF-015, RF-009, RF-016
includes: 
extends: captionFile
---

# UC-009 Revisar un subtitulado

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | **Requisitos** | [Análisis](../../../analysis/use-cases/reviewCaptioning/README.md) | [Diseño](../../../design/use-cases/reviewCaptioning/README.md) | [Implementación](../../../implementation/use-cases/reviewCaptioning/README.md) | [Pruebas](../../../implementation/use-cases/reviewCaptioning/README.md#pruebas) |

## Información del caso de uso

| Campo | Valor |
| --- | --- |
| Actor | Revisor |
| Actores secundarios | Gestor de archivos (guarda las pistas aprobadas), Servicio de transcripción (vuelve a transcribir), Servicio de traducción (vuelve a traducir) |
| Paquete | Subtitulados |
| Objetivo | Decidir sobre un subtitulado cuya transcripción o traducción informó de tramos que no pudo hacer bien, antes de que se guarde ninguna pista retenida. |
| Tipo | Principal, esencial |
| Nivel | Objetivo de usuario |
| Disparador | El evento `captioning_review_required`, o un subtitulado encontrado con `GET /v1/captionings?status=needs_review`. |
| Requisito | RF-014, RF-015, RF-009, RF-016 |
| Entidades del dominio | Subtitulado, Idioma (pista), Entrada de revisión, Petición remota |

## Contexto

Un modelo de voz puede entrar en bucle y escribir la misma palabra durante segundos, y un modelo de traducción puede devolver un fragmento que no supo traducir. Los servicios de transcripción y de traducción recortan esos tramos e informan de ellos en vez de fallar el trabajo entero. El servicio de subtitulado guarda lo que informan y retiene las pistas afectadas, para que ningún subtítulo dudoso llegue a quien ve el vídeo. Una persona lee lo informado y decide: publicar tal cual, volver a transcribir el medio o abandonar el subtitulado. Son casos puntuales, y la decisión puede tardar lo que haga falta: un subtitulado en revisión no tiene plazo.

## Partes interesadas e intereses

| Parte interesada | Interés |
| --- | --- |
| Quien ve el vídeo | No ver nunca un subtítulo con un tramo que los propios servicios marcaron, salvo que una persona lo aceptara. |
| Revisor | Ver exactamente qué comprobar (etapa, idioma, tiempos, motivo), leer el propio texto retenido y decidir una vez, sin carreras con otro revisor; poder pedir una transcripción limpia o regiones más cortas cuando vuelve un bucle. |
| Solicitante o servicio que ordena | Recibir un final con el que pueda actuar: `completed` cuando se guardó un idioma, o `failed` con `review_rejected`, anunciado con los eventos de siempre, y cada idioma retenido rechazado avisado con `caption_failed`. |
| Operador | Que ningún subtitulado que espera a una persona tenga permisos de lectura ni plazo, ni lo mueva ningún trabajo. |

## Precondiciones

- El revisor tiene `captionings:review`. Para listar y leer los subtitulados de todos los solicitantes necesita además `captionings:read_all`. La decisión en sí actúa sobre el subtitulado de cualquier solicitante.
- El subtitulado está en `needs_review` (`waiting_on` `captioning.review`). Todos los textos están listos, al menos una pista está `held` y las demás han terminado.

## Postcondiciones

- Éxito, aprobar: el subtitulado pasa a `publishing` y cada idioma retenido se encola para guardarse. Después termina como en [Subtitular un archivo](../captionFile/README.md).
- Éxito, volver a transcribir: el subtitulado vuelve a `waiting` con el mismo uuid, idiomas y prioridad, y con las opciones de transcripción pedidas, si las hay (`transcript_mode`, `region_max_seconds`). Se descartan sus idiomas, partes de resultados y revisión, y `retranscriptions` sube en uno. Empieza de nuevo por [Subtitular un archivo](../captionFile/README.md), con uuids de petición nuevos.
- Éxito, rechazar: cada idioma retenido falla con `review_rejected` y `caption_failed`; el subtitulado termina `completed` cuando se había guardado un idioma antes de la revisión, y `failed` con `review_rejected` y `captioning_failed` cuando no se había guardado ninguno. Los idiomas guardados antes de la revisión siguen guardados.
- Fallo: no cambia nada. La respuesta dice por qué.
- Garantía mínima: una pista retenida solo se guarda después de `approve`, y dos decisiones a la vez se aplican una sola vez.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 | Oye `captioning_review_required`, o envía `GET /v1/captionings?status=needs_review`. | Da el subtitulado, su archivo, el idioma del habla y la lista `review`. La lista contiene `{stage, language, start_ms, end_ms, reason}`: la transcripción primero y después cada idioma por su inicio. |
| 2 | Envía `GET /v1/captionings/{uuid}`. | Responde con el estado `needs_review`, los idiomas (`held` y los ya terminados, `content_kept`), la historia y `review`. |
| 3 | Envía `GET /v1/captionings/{uuid}/languages/{language}/content` por cada idioma retenido, y mira los tramos del medio que nombra la revisión. | Responde el WebVTT del texto retenido (`text/vtt`), con `captionings:review` para el subtitulado de cualquier solicitante. |
| 4 | Envía `POST /v1/captionings/{uuid}/approve`. | Comprueba el permiso `captionings:review` y que el subtitulado existe. |
| 5 |  | Bloquea la fila y comprueba que sigue en `needs_review`. Lo pasa a `publishing` con `review_approved` en la historia, pone las pistas retenidas en `ready` y encola un `TRACK_PUBLICATION` por cada una. |
| 6 |  | Anota `approve_captioning` en el registro de auditoría. |
| 7 | Recibe `202` con el subtitulado en `publishing`. | Guarda cada pista como en [Subtitular un archivo](../captionFile/README.md), paso 9. Un subtítulo de una persona sigue sin sustituirse nunca. |
| 8 | Oye `caption_published` por pista y después `captioning_completed`. | Cierra el subtitulado con su última pista. |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 4 | El revisor envía `POST /v1/captionings/{uuid}/retranscribe`, sin cuerpo o con `{"transcript_mode": "verbatim" \| "clean", "region_max_seconds": n}` (`0 < n ≤ 600`), por ejemplo `clean` cuando vuelve un bucle. | Bloquea la fila en `needs_review` y la pasa a `waiting`. La historia dice cuántos idiomas se descartaron y qué opciones se pidieron. Guarda en el subtitulado las opciones pedidas (`transcription.mode`, `transcription.region_max_seconds`); una opción que no se envía conserva la que tenía. Borra sus idiomas y partes de resultados, vacía `review`, `language`, los uuids de petición y las renovaciones del permiso, suma uno a `retranscriptions` y encola `CAPTIONING_START`, que envía las opciones en `options` de la transcripción, por el bus y por la API. Anota `retranscribe_captioning` y responde `202` en `waiting`. | [Subtitular un archivo](../captionFile/README.md), paso 1 |
| A2 | 4 | El revisor envía `POST /v1/captionings/{uuid}/reject`. | Bloquea la fila en `needs_review` y hace fallar cada idioma retenido con `review_rejected` (`caption_failed`); no se guarda nada más. El subtitulado termina según RN-012: `completed` cuando se había guardado un idioma, `failed` con `review_rejected` (`captioning_failed`) cuando no se había guardado ninguno. Anota `reject_captioning` y responde `200`. | Fin |
| A3 | 1 | Solo una traducción informó de fragmentos. | Solo ese idioma queda retenido; el original y las demás traducciones se guardaron antes de la revisión. Aprobar guarda el retenido; rechazarlo lo hace fallar y el subtitulado se completa con lo guardado. | Paso 2 |
| A4 | 1 | La transcripción informó de tramos. | Se retienen todas las pistas, porque todas las traducciones salen de ese texto; no se guarda nada antes de la decisión. | Paso 2 |
| A5 | 1 | La transcripción dejó fuera todas las palabras para revisión. | Se retiene la pista original vacía y no se tradujo nada; no se toma por un medio sin habla. | Paso 2 |
| A6 | 3 | El solicitante, el servicio que ordena o el gestor de archivos cancela el subtitulado entretanto. | Se cancela con sus pistas retenidas, como en [Cancelar un subtitulado](../cancelCaptioning/README.md). Cualquier decisión posterior responde `409 not_in_review`. | Fin |

## Flujos de excepción

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| E1 | 4 | Sin credencial, o con una no válida. | Responde `401 unauthorized`. | Fin |
| E2 | 4 | A la credencial le falta `captionings:review`. | Responde `403 insufficient_scope`. | Fin |
| E3 | 4 | El subtitulado no existe. | Responde `404 not_found`. | Fin |
| E4 | 5 | El subtitulado no está en `needs_review`, u otra decisión se adelantó. | Responde `409 not_in_review`; no cambia nada. | Fin |
| E5 | 7 | Un idioma retenido no se puede guardar tras aprobarlo. | Falla como cualquier otro idioma (RN-010, RN-016), con `caption_failed`, y se puede reintentar (UC-010). El subtitulado termina `completed`, o `failed` si no se guardó ni conservó ningún idioma. | Fin |
| E6 | 4 | El cuerpo de `retranscribe` trae otro modo, un `region_max_seconds` que no es mayor que 0 o es mayor que 600, u otro campo. | Responde `400 invalid_request`; no cambia nada. | Fin |
| E7 | A1 | El modelo del servicio de transcripción no puede respetar una opción pedida. | La transcripción falla con `option_unsupported`, y el subtitulado con `transcription_option_unsupported` (UC-004). | Fin |
| E8 | 3 | El texto del idioma ya no se conserva. | Responde `404 content_not_kept`. | Paso 4 |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-020 | Lo que informan la transcripción o una traducción se guarda en `review`, y las pistas afectadas se retienen en vez de guardarse: todas si informó la transcripción, solo la suya si informó una traducción. |
| RN-021 | Con todos los textos listos, algunas pistas retenidas y las demás terminadas, el subtitulado espera en `needs_review`. No tiene plazo ni permisos de lectura, y se publica `captioning_review_required`. |
| RN-022 | Solo se decide sobre un subtitulado en `needs_review`, con su fila bloqueada; si no, `409 not_in_review`. |
| RN-023 | Una decisión necesita `captionings:review`, actúa sobre el subtitulado de cualquier solicitante y queda auditada. |
| RN-024 | Los uuids de petición cuentan las retranscripciones, así que volver a transcribir pide trabajo nuevo a los demás servicios. |
| RN-025 | Un mensaje sin `review` significa que no hay nada que comprobar. Una transcripción en la que se dejaron fuera todas las palabras se retiene, no se toma por silencio. |
| RN-011 | Un subtítulo de una persona nunca se sustituye, se apruebe o no. |
| RN-014 | Un subtitulado en `needs_review` se puede cancelar como cualquier otro en curso. |
| RN-012 | Un subtitulado termina `completed` con al menos un idioma guardado o conservado, `failed` con ninguno. |
| RN-030 | El texto retenido lo lee un revisor, o el solicitante, mientras se conserva. |
| RN-031 | Las opciones de transcripción que pidió una revisión se envían con cada transcripción posterior. |

## Requisitos especiales

| Requisito | Cómo condiciona este caso de uso |
| --- | --- |
| RNF-010 Seguridad de los subtítulos publicados | Solo `approve` encola el guardado de las pistas retenidas; `needs_review` no tiene plazo, y ni el barrido ni el reenvío de órdenes no entregadas lo tocan. |
| RNF-006 Seguridad | Las tres decisiones necesitan `captionings:review`, un permiso distinto de `captionings:write`. Listar los subtitulados de todos los solicitantes necesita `captionings:read_all`. |
| RNF-007 Trazabilidad | Cada decisión queda en la historia del subtitulado y en el registro de auditoría, con la identidad que la tomó. |
| RNF-003 Contención | Al entrar en revisión se revocan los permisos de lectura. Una retranscripción pide permisos nuevos. |
| RNF-002 Fiabilidad | La decisión y sus efectos (pistas, trabajos, eventos) se escriben en una sola transacción sobre una fila bloqueada. |

## Puntos de extensión

| Punto | Dónde | Qué |
| --- | --- | --- |
| Extiende: retenido para revisión | [Subtitular un archivo](../captionFile/README.md), paso 10, flujo alternativo A14 | Cuando hay pistas retenidas y las demás han terminado, este caso de uso toma el relevo hasta que una persona decide. |
| Volver a la transcripción | Flujo alternativo A1 | Sigue con [Subtitular un archivo](../captionFile/README.md) desde su primer paso. |
| Reintentar un idioma rechazado o fallido | Flujo alternativo A2, E5 | Un idioma que rechazó una revisión no se puede reintentar; uno que falló tras la aprobación sí, con [Reintentar un idioma](../retryLanguage/README.md). |

## Escenarios

| ID | Camino | Resultado esperado | Cubierto por |
| --- | --- | --- | --- |
| S1 | Flujo principal, tras A4 | Todos los idiomas retenidos, nada guardado; una vez aprobado, todos los idiomas guardados y `completed`. | `tests/integration/review.spec.ts:110` |
| S2 | Flujo principal, tras A3 | Solo la traducción retenida, con los tiempos de sus segmentos; las demás guardadas enseguida; aprobada, se guarda también. | `tests/integration/review.spec.ts:146` |
| S3 | A2, nada guardado | `failed` con `review_rejected`, no se guarda nada más, `caption_failed` para el idioma retenido. | `tests/integration/review.spec.ts:164` |
| S4 | A2, tras A3 | La traducción retenida falla con `review_rejected`; el subtitulado se completa con los idiomas ya guardados. | `tests/integration/review.spec.ts:243` |
| S5 | A1 | De vuelta a `waiting` con el mismo uuid, idiomas retenidos y revisión descartados, transcripción nueva pedida con un uuid de petición nuevo. | `tests/integration/review.spec.ts:285` |
| S6 | A1 con opciones, E6 | `clean` y `region_max_seconds` se guardan, se muestran y se envían con cada transcripción posterior; los valores no válidos responden `400`. | `tests/integration/review.spec.ts:180`, `tests/integration/api-transport.spec.ts:77` |
| S7 | E7 | `transcription_option_unsupported`. | `tests/integration/review.spec.ts:232` |
| S8 | Paso 3, E8 | El texto retenido se responde en WebVTT a un revisor de cualquier solicitante; `404 content_not_kept` una vez guardado. | `tests/integration/languages.spec.ts:284` |
| S9 | E2, E4 | `403` sin el permiso; `409 not_in_review` para un subtitulado que no espera una revisión. | `tests/integration/review.spec.ts:325` |
| S10 | Mensaje sin `review` | Nada retenido; el subtitulado sigue como antes. | `tests/integration/review.spec.ts:346` |
| S11 | Espera más allá de cualquier plazo | Nunca caduca, no se reenvía ni lo hace fallar el barrido. | `tests/integration/review.spec.ts:358` |
| S12 | Dos aprobaciones a la vez | Los idiomas retenidos se encolan una sola vez. | `tests/integration/review.spec.ts:371` |
| S13 | A6 | Cancelado con sus pistas retenidas. | sin prueba propia (el camino de cancelación es común, `tests/integration/captionings.spec.ts:260`) |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
