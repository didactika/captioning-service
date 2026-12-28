---
id: UC-006
name: cancelCaptioning
title: Cancelar un subtitulado
actor: Requester, OrderingService, FileManager
package: Captionings
status: draft
origin: code
sourceOfTruth: code
entryPoints: "DELETE /v1/captionings/:uuid, {namespace}.cancel_captioning, {files}.file_deleted, REMOTE_CANCELLATION"
requirement: RF-008
includes: 
extends: 
---

# UC-006 Cancelar un subtitulado

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | **Requisitos** | [Análisis](../../../analysis/use-cases/cancelCaptioning/README.md) | [Diseño](../../../design/use-cases/cancelCaptioning/README.md) | [Implementación](../../../implementation/use-cases/cancelCaptioning/README.md) | [Pruebas](../../../implementation/use-cases/cancelCaptioning/README.md#pruebas) |

## Información del caso de uso

| Campo | Valor |
| --- | --- |
| Actor | Solicitante, Servicio que ordena, Gestor de archivos |
| Actores secundarios | Servicio de transcripción, Servicio de traducción (se cancela su trabajo), Gestor de archivos (se revocan sus permisos de lectura) |
| Paquete | Subtitulados |
| Objetivo | Detener un subtitulado y el trabajo que pidió a los demás servicios. |
| Tipo | Principal, esencial |
| Nivel | Objetivo de usuario |
| Disparador | `DELETE /v1/captionings/{uuid}`, la orden `cancel_captioning` o el evento `file_deleted`. |
| Requisito | RF-008 |
| Entidades del dominio | Subtitulado, Pista, Petición remota, Permiso de lectura |

## Contexto

Un solicitante cancela por la API, un servicio con `cancel_captioning` y el gestor de archivos al borrar el archivo (`file_deleted`). Sea cual sea la etapa, también se cancela la transcripción o la traducción que pidió el subtitulado, se revocan sus permisos de lectura y ningún trabajo hace nada más por él. Esto incluye un subtitulado que espera una revisión.

## Partes interesadas e intereses

| Parte interesada | Interés |
| --- | --- |
| Solicitante o servicio que ordena | Dejar de pagar un trabajo que ya no necesita, y oír `captioning_canceled`. |
| Servicios de transcripción y traducción | Que se les avise, para abandonar un trabajo que nadie leerá. |
| Gestor de archivos | Que se revoquen los permisos de lectura del subtitulado y no recibir ningún subtítulo de un archivo que borró. |

## Precondiciones

- Por HTTP, el solicitante tiene `captionings:write` y el subtitulado es suyo.
- Por el bus, la orden lleva `uuid`, `fired_at` y el `request.uuid` del subtitulado.

## Postcondiciones

- Éxito: El subtitulado queda `canceled` con sus idiomas abiertos y retenidos, cada uno con `caption_canceled` y un paso en su historial; se publica `captioning_canceled`, se avisa a los demás servicios y se revocan los permisos de lectura.
- Fallo: Un subtitulado que ya terminó se queda como está.
- Garantía mínima: No se guarda nada de un subtitulado cancelado. Un subtítulo que escribió un guardado ya en marcha se anota y se dice, nunca se oculta.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 | Envía `DELETE /v1/captionings/{uuid}`. | Comprueba la credencial, el permiso `captionings:write` y que el subtitulado es del solicitante. |
| 2 |  | Bloquea el subtitulado y, si no ha terminado (de `waiting` a `publishing`, o `needs_review`), lo pasa a `canceled` con sus idiomas abiertos y retenidos, cada uno con un paso en su historial y `caption_canceled`. Los idiomas que habían fallado antes siguen fallidos, y aún se pueden reintentar ([Reintentar un idioma](../retryLanguage/README.md)). |
| 3 |  | Por el bus, escribe `cancel_transcription` o `cancel_translation` (también para cada traducción de un idioma reintentado que siga en marcha) y `revoke_read_grant` con `captioning_canceled`, en la misma transacción. Con el transporte por API, encola `REMOTE_CANCELLATION` en su lugar. |
| 4 |  | Anota la cancelación en el registro de auditoría. |
| 5 | Recibe `202` con el subtitulado. | Los trabajos que siguen en la cola encuentran el subtitulado cancelado y se omiten. |
| 6 |  | `REMOTE_CANCELLATION` borra las peticiones por las API; un `404` del otro servicio cuenta como cancelado. |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 1 | El servicio que ordena envía `cancel_captioning`. | La toma una vez por la bandeja de entrada, encuentra el subtitulado por su `request.uuid` y lo cancela como en los pasos 2 y 3. | Paso 6 |
| A2 | 1 | `cancel_captioning` llega antes que su `caption_file`. | Guarda un marcador cancelado; la orden, cuando llega, no crea trabajo, y el marcador no se lista. | Fin |
| A3 | 1 | El gestor de archivos anuncia `file_deleted`. | Cancela todos los subtitulados en curso del archivo, lo quita de su espejo y guarda una marca del borrado. | Paso 6 |
| A4 | 2 | El subtitulado ya terminó. | Responde con el subtitulado tal como está; no cambia nada. | Fin |
| A5 | 3 | Un trabajo había leído el subtitulado antes de cancelarse. | No escribe ninguna orden para él. | Paso 5 |
| A6 | 3 | Ya había en marcha un guardado del gestor de archivos. | Anota el subtítulo guardado después de la cancelación y lo dice. | Paso 5 |

## Flujos de excepción

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| E1 | 1 | Sin credencial, o con una no válida. | Responde `401 unauthorized`. | Fin |
| E2 | 1 | A la credencial le falta `captionings:write`. | Responde `403 insufficient_scope`. | Fin |
| E3 | 1 | El subtitulado no existe o es de otro solicitante, sean cuales sean los permisos. | Responde `404 not_found`. | Fin |
| E4 | 6 | No se puede avisar al otro servicio. | Reintenta con esperas crecientes. Agotados los intentos, lanza `notification_generated` (`remote_cancel_undelivered`) y deja el subtitulado como terminó. | Fin |
| E5 | A1 | La orden no sigue su esquema, o su firma es incorrecta. | La reconoce y lo registra; no cambia nada. | Fin |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-013 | Un solicitante solo cancela sus propios subtitulados, tenga los permisos que tenga. |
| RN-014 | Un subtitulado en curso, `needs_review` incluido, se cancela con sus pistas abiertas y retenidas y el trabajo remoto que pidió. Una cancelación que llega antes que su orden deja el subtitulado cancelado. Un subtitulado que ya terminó se queda como está. |
| RN-015 | Cada mensaje se aplica una vez por la bandeja de entrada, en cualquier orden. |
| RN-016 | Un trabajo que agota sus intentos lanza `notification_generated`. |

## Requisitos especiales

| Requisito | Cómo condiciona este caso de uso |
| --- | --- |
| RNF-002 Fiabilidad | El cambio de estado, las órdenes y el evento se escriben en una sola transacción sobre una fila bloqueada. |
| RNF-003 Contención | Se revocan todos los permisos de lectura del subtitulado. |
| RNF-006 Seguridad | `captionings:write` por HTTP; comprobación de firmas en el bus. |

## Puntos de extensión

Ninguno.

## Escenarios

| ID | Camino | Resultado esperado | Cubierto por |
| --- | --- | --- | --- |
| S1 | Flujo principal | Pedido, listado y cancelado por la API. | `tests/integration/captionings.spec.ts:260` |
| S2 | A3 | El subtitulado de un archivo borrado se cancela con el trabajo que pidió. | `tests/integration/captionings.spec.ts:207` |
| S3 | A2 | Gana la cancelación que llega antes que su orden. | `tests/integration/captionings.spec.ts:232` |
| S4 | Paso 6 por la API | Se avisa a la transcripción por su API. | `tests/integration/api-transport.spec.ts:80`, `tests/integration/api-transport-requests.spec.ts:76` |
| S5 | E4 | Esperas crecientes y después `remote_cancel_undelivered`. | `tests/integration/api-transport-requests.spec.ts:136`, `:153` |
| S6 | A5 | Ninguna orden para un subtitulado cancelado después de que su trabajo lo leyera. | `tests/integration/file-manager-bus-stores.spec.ts:165` |
| S7 | A6 | Un subtítulo guardado tras la cancelación se anota y se dice. | `tests/integration/file-manager-bus-stores.spec.ts:147` |
| S8 | E3 | `captionings:read_all` lee pero nunca cancela el subtitulado de otro. | `tests/integration/api-hardening.spec.ts:120` |
| S9 | Permisos | Permisos revocados en la transacción que termina el subtitulado. | `tests/integration/grant-revocation-bus.spec.ts:62` |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
