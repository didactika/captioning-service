---
id: UC-009
name: reviewCaptioning
title: Revisar un subtitulado
actor: Reviewer
package: Captionings
status: draft
origin: code
sourceOfTruth: code
requirement: RF-014, RF-015, RF-009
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
| Actor | Reviewer |
| Actores secundarios | File manager (guarda las pistas aprobadas), Transcription service (vuelve a transcribir), Translation service (vuelve a traducir) |
| Paquete | Captionings |
| Objetivo | Decidir sobre un subtitulado cuya transcripción o traducción informó de tramos que no pudo hacer bien, antes de que se guarde ninguna pista retenida. |
| Tipo | Principal, esencial |
| Nivel | Objetivo de usuario |
| Disparador | El evento `captioning_review_required`, o un subtitulado encontrado con `GET /v1/captionings?status=needs_review`. |
| Requisito | RF-014, RF-015, RF-009 |
| Entidades del dominio | Captioning, Track, Review entry, Remote request |

## Contexto

Un modelo de voz puede entrar en bucle y escribir la misma palabra durante segundos, y un modelo de traducción puede devolver un fragmento que no supo traducir. Los servicios de transcripción y de traducción recortan esos tramos e informan de ellos en vez de fallar el trabajo entero. El servicio de subtitulado guarda lo que informan y retiene las pistas afectadas, para que ningún subtítulo dudoso llegue a quien ve el vídeo. Una persona lee lo informado y decide: publicar tal cual, volver a transcribir el medio o abandonar el subtitulado. Son casos puntuales, y la decisión puede tardar lo que haga falta: un subtitulado en revisión no tiene plazo.

## Partes interesadas e intereses

| Parte interesada | Interés |
| --- | --- |
| Quien ve el vídeo | No ver nunca un subtítulo con un tramo que los propios servicios marcaron, salvo que una persona lo aceptara. |
| Revisor | Ver exactamente qué comprobar (etapa, idioma, tiempos, motivo) y decidir una vez, sin carreras con otro revisor. |
| Solicitante o servicio que ordena | Recibir un final con el que pueda actuar: `completed`, `completed_with_failures` o `failed` con `review_rejected`, anunciado con los eventos de siempre. |
| Operador | Que ningún subtitulado que espera a una persona tenga permisos de lectura ni plazo, ni lo mueva ningún trabajo. |

## Precondiciones

- El revisor tiene `captionings:review`. Para listar y leer los subtitulados de todos los solicitantes necesita además `captionings:read_all`. La decisión en sí actúa sobre el subtitulado de cualquier solicitante.
- El subtitulado está en `needs_review` (`waiting_on` `captioning.review`). Todos los textos están listos, al menos una pista está `held` y las demás han terminado.

## Postcondiciones

- Éxito, aprobar: el subtitulado pasa a `publishing` y cada pista retenida se encola para guardarse. Después termina como en [Subtitular un archivo](../captionFile/README.md): `completed` o `completed_with_failures`.
- Éxito, volver a transcribir: el subtitulado vuelve a `waiting` con el mismo uuid, idiomas y prioridad. Se descartan sus pistas, partes de resultados y revisión, y `retranscriptions` sube en uno. Empieza de nuevo por [Subtitular un archivo](../captionFile/README.md), con uuids de petición nuevos.
- Éxito, rechazar: el subtitulado queda `failed` con `review_rejected`, sus pistas retenidas fallan y se publica `captioning_failed`. Las pistas guardadas antes de la revisión siguen guardadas.
- Fallo: no cambia nada. La respuesta dice por qué.
- Garantía mínima: una pista retenida solo se guarda después de `approve`, y dos decisiones a la vez se aplican una sola vez.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 | Oye `captioning_review_required`, o envía `GET /v1/captionings?status=needs_review`. | Da el subtitulado, su archivo, el idioma del habla y la lista `review`. La lista contiene `{stage, language, start_ms, end_ms, reason}`: la transcripción primero y después cada idioma por su inicio. |
| 2 | Envía `GET /v1/captionings/{uuid}`. | Responde con el estado `needs_review`, las pistas (`held` y las ya terminadas), la historia y `review`. |
| 3 | Mira los tramos del medio que nombra la revisión. | |
| 4 | Envía `POST /v1/captionings/{uuid}/approve`. | Comprueba el permiso `captionings:review` y que el subtitulado existe. |
| 5 |  | Bloquea la fila y comprueba que sigue en `needs_review`. Lo pasa a `publishing` con `review_approved` en la historia, pone las pistas retenidas en `ready` y encola un `TRACK_PUBLICATION` por cada una. |
| 6 |  | Anota `approve_captioning` en el registro de auditoría. |
| 7 | Recibe `202` con el subtitulado en `publishing`. | Guarda cada pista como en [Subtitular un archivo](../captionFile/README.md), paso 9. Un subtítulo de una persona sigue sin sustituirse nunca. |
| 8 | Oye `caption_published` por pista y después `captioning_completed`. | Cierra el subtitulado con su última pista. |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 4 | El revisor envía `POST /v1/captionings/{uuid}/retranscribe`. | Bloquea la fila en `needs_review` y la pasa a `waiting`. La historia dice cuántas pistas se descartaron. Borra sus pistas y partes de resultados, vacía `review`, `language`, los uuids de petición y las renovaciones del permiso, suma uno a `retranscriptions` y encola `CAPTIONING_START`. Anota `retranscribe_captioning` y responde `202` en `waiting`. | [Subtitular un archivo](../captionFile/README.md), paso 1 |
| A2 | 4 | El revisor envía `POST /v1/captionings/{uuid}/reject`. | Bloquea la fila en `needs_review` y lo hace fallar con `review_rejected`; sus pistas retenidas fallan con él y no se guarda nada más. Publica `captioning_failed`, anota `reject_captioning` y responde `200` en `failed`. | Fin |
| A3 | 1 | Solo una traducción informó de fragmentos. | Solo esa pista queda retenida; la original y las demás traducciones se guardaron antes de la revisión. Aprobar guarda la retenida; rechazar hace fallar el subtitulado pero conserva lo guardado. | Paso 2 |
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
| E5 | 7 | Una pista retenida no se puede guardar tras aprobarla. | Falla como cualquier otra pista (RN-010, RN-016). El subtitulado termina `completed_with_failures`, o `failed` si no se guardó ni conservó ninguna pista. | Fin |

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

## Escenarios

| ID | Camino | Resultado esperado | Cubierto por |
| --- | --- | --- | --- |
| S1 | Flujo principal, tras A4 | Todas las pistas retenidas, nada guardado; una vez aprobado, todas guardadas y `completed`. | `tests/integration/review.spec.ts:108` |
| S2 | Flujo principal, tras A3 | Solo la traducción retenida, con los tiempos de sus segmentos; las demás guardadas enseguida; aprobada, se guarda también. | `tests/integration/review.spec.ts:144` |
| S3 | A2 | `failed` con `review_rejected`, no se guarda nada más. | `tests/integration/review.spec.ts:162` |
| S4 | A1 | De vuelta a `waiting` con el mismo uuid, pistas retenidas y revisión descartadas, transcripción nueva pedida con un uuid de petición nuevo. | `tests/integration/review.spec.ts:178` |
| S5 | E2, E4 | `403` sin el permiso; `409 not_in_review` para un subtitulado que no espera una revisión. | `tests/integration/review.spec.ts:218` |
| S6 | Mensaje sin `review` | Nada retenido; el subtitulado sigue como antes. | `tests/integration/review.spec.ts:239` |
| S7 | Espera más allá de cualquier plazo | Nunca caduca, no se reenvía ni lo hace fallar el barrido. | `tests/integration/review.spec.ts:251` |
| S8 | Dos aprobaciones a la vez | Las pistas retenidas se encolan una sola vez. | `tests/integration/review.spec.ts:264` |
| S9 | A6 | Cancelado con sus pistas retenidas. | sin prueba propia (el camino de cancelación es común, `tests/integration/captionings.spec.ts:260`) |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
