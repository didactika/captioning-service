---
id: UC-002
name: requestCaptioning
title: Pedir un subtitulado
actor: Requester
package: Captionings
status: draft
origin: code
sourceOfTruth: code
entryPoints: POST /v1/captionings
requirement: RF-002
includes: captionFile
extends: 
---

# UC-002 Pedir un subtitulado

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | **Requisitos** | [Análisis](../../../analysis/use-cases/requestCaptioning/README.md) | [Diseño](../../../design/use-cases/requestCaptioning/README.md) | [Implementación](../../../implementation/use-cases/requestCaptioning/README.md) | [Pruebas](../../../implementation/use-cases/requestCaptioning/README.md#pruebas) |

## Información del caso de uso

| Campo | Valor |
| --- | --- |
| Actor | Solicitante |
| Actores secundarios | Ninguno al pedir; los demás servicios durante [Subtitular un archivo](../captionFile/README.md) |
| Paquete | Subtitulados |
| Objetivo | Conseguir que se subtitule un archivo cuando hace falta, en los idiomas elegidos. |
| Tipo | Principal, esencial |
| Nivel | Objetivo de usuario |
| Disparador | `POST /v1/captionings`. |
| Requisito | RF-002 |
| Entidades del dominio | Subtitulado, Archivo, Trabajo |

## Contexto

Un integrador necesita ya los subtítulos de un archivo, o en otros idiomas que los de por defecto. Nombra el archivo y, si quiere, su propio uuid de petición y una referencia, una prioridad, el idioma del habla, los idiomas de destino y `force` para volver a subtitular un archivo cuyos subtítulos automáticos conserva el servicio. La respuesta llega enseguida; el trabajo sigue en segundo plano.

## Partes interesadas e intereses

| Parte interesada | Interés |
| --- | --- |
| Solicitante | Poder repetir la misma petición tras un tiempo de espera agotado sin pagar dos veces, y recibir un rechazo claro con el que pueda actuar. |
| Otros solicitantes | Que nadie les quite sus uuids de petición ni se revelen sus subtitulados. |
| Operador | Que un archivo nunca se subtitule dos veces a la vez, y que el número de idiomas esté acotado. |

## Precondiciones

- El solicitante tiene `captionings:write`.
- El archivo existe en el gestor de archivos.

## Postcondiciones

- Éxito: Existe un subtitulado en `waiting`, con su `CAPTIONING_START`, `captioning_started` y la entrada de auditoría guardados en una transacción. O se devuelve el subtitulado ya guardado con el mismo `request.uuid`.
- Fallo: No se guarda nada; el problema dice por qué.
- Garantía mínima: Por muchas peticiones idénticas que lleguen a la vez, se crea un solo subtitulado.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 | Envía `POST /v1/captionings` con `file.uuid` y, si quiere, `request` (`uuid`, `reference`, `priority`), `source_language`, `target_languages` y `force`. | Comprueba la credencial antes de leer el cuerpo, y después el permiso `captionings:write`. |
| 2 |  | Comprueba el cuerpo contra el contrato: ningún campo desconocido, ningún carácter NUL ni UTF-16 roto, y no el uuid nulo. |
| 3 |  | Toma `DEFAULT_TARGET_LANGUAGES` si no se dieron idiomas, y cuenta cada idioma una vez. |
| 4 |  | Comprueba los límites: como mucho `MAX_TARGETS` idiomas, ningún subtitulado del archivo en curso, y con `EXISTING_AUTO_CAPTIONS=keep` y sin `force`, ningún subtítulo automático guardado por el servicio. |
| 5 |  | Guarda el subtitulado en `waiting`, su `CAPTIONING_START` con la prioridad, `captioning_started` y la entrada de auditoría, en una transacción. Un índice único rechaza un segundo subtitulado en curso del archivo. |
| 6 | Recibe `201` con el subtitulado. | Sigue con [Subtitular un archivo](../captionFile/README.md). |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 5 | El mismo solicitante ya envió este `request.uuid`. | Responde `200` con el subtitulado guardado; no se crea nada nuevo. | Fin |
| A2 | 5 | Llegan a la vez varias peticiones idénticas. | Una responde `201`; las demás responden `200` (mismo solicitante) o `409` (otro solicitante). | Fin |
| A3 | 1 | No se da `request.uuid`. | El servicio crea uno; repetir la llamada crea otro subtitulado, o se rechaza mientras el primero sigue en curso. | Paso 2 |

## Flujos de excepción

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| E1 | 1 | Sin credencial, o con una no válida. | Responde `401 unauthorized` antes de leer el cuerpo. | Fin |
| E2 | 1 | A la credencial le falta `captionings:write`. | Responde `403 insufficient_scope`. | Fin |
| E3 | 2 | El cuerpo no es JSON, es demasiado grande o no sigue el contrato. | Responde `415 unsupported_media_type`, `413 payload_too_large` o `400 invalid_request`. | Fin |
| E4 | 4 | Más de `MAX_TARGETS` idiomas. | Responde `422 too_many_languages`. | Fin |
| E5 | 4 | El archivo tiene un subtitulado en curso, `needs_review` incluido. | Responde `409 captioning_in_progress`. | Fin |
| E6 | 4 | Se conservan los subtítulos automáticos y no se envió `force`. | Responde `409 auto_captions_exist`. | Fin |
| E7 | 5 | Otro solicitante usó este `request.uuid`. | Responde `409 request_uuid_taken`, también a `captionings:read_all`. | Fin |
| E8 | 1 | Más de `RATE_LIMIT_PER_MINUTE` llamadas en un minuto. | Responde `429 rate_limited`. | Fin |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-002 | Un `request.uuid` repetido no crea trabajo nuevo; uno usado por otro solicitante se rechaza. |
| RN-003 | Un archivo nunca tiene dos subtitulados en curso, `needs_review` incluido. |
| RN-004 | Los idiomas de destino son los pedidos, o `DEFAULT_TARGET_LANGUAGES`, contados una vez cada uno y como mucho `MAX_TARGETS`. |
| RN-005 | Con `EXISTING_AUTO_CAPTIONS=keep`, un archivo con subtítulos automáticos del servicio solo se vuelve a subtitular con `force`. |
| RN-013 | Un solicitante nunca toma el `request.uuid` de otro, tenga los permisos que tenga. |

## Requisitos especiales

| Requisito | Cómo condiciona este caso de uso |
| --- | --- |
| RNF-002 Fiabilidad | El subtitulado, su trabajo, su evento y la entrada de auditoría se escriben juntos o no se escribe nada. |
| RNF-006 Seguridad | Credencial antes que cuerpo, permiso `captionings:write`, límites por identidad, límite de cuerpo `BODY_LIMIT_BYTES`. |
| RNF-009 Interoperabilidad | El cuerpo y cada respuesta siguen `docs/api/openapi.yaml`, comprobado por las pruebas de contrato. |

## Puntos de extensión

| Punto | Dónde | Qué |
| --- | --- | --- |
| Subtitular | Paso 6 | Incluye [Subtitular un archivo](../captionFile/README.md). |

## Escenarios

| ID | Camino | Resultado esperado | Cubierto por |
| --- | --- | --- | --- |
| S1 | Flujo principal | `201`, y después se lista y se lee. | `tests/integration/captionings.spec.ts:260` |
| S2 | A1, A2, E7 | Un solo `201` para peticiones simultáneas, `200` al mismo solicitante, `409` a otro. | `tests/integration/api-hardening.spec.ts:109` |
| S3 | E1 | `401` antes de leer el cuerpo. | `tests/integration/api-hardening.spec.ts:61` |
| S4 | E3 | `415`, `413`, `400` para NUL, UTF-16 roto y el uuid nulo. | `tests/integration/api-hardening.spec.ts:72`, `:91`, `:100`, `:130` |
| S5 | E5 | Solo empieza una de varias peticiones simultáneas; la base de datos rechaza un segundo subtitulado en curso. | `tests/integration/captioning-lifecycle.spec.ts:268`, `:276` |
| S6 | E6 | Rechazado sin `force`, aceptado con él. | `tests/integration/existing-captions.spec.ts:47` |
| S7 | E4, E5 | Se rechazan un segundo subtitulado en curso y demasiados idiomas. | `tests/integration/existing-captions.spec.ts:92` |
| S8 | E8 | `429` tal como lo lista el contrato. | `tests/integration/rate-limits.spec.ts:51` |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
