---
id: UC-007
name: operateService
title: Operar el servicio
actor: Operator
package: Operations
status: draft
origin: code
sourceOfTruth: code
entryPoints: main.api, main.worker, main.subscriber, main.publisher, main.replay, GET /v1/openapi.json, GET /v1/openapi.yaml, GET /v1/asyncapi.json, GET /v1/asyncapi.yaml, GET /v1/operations/queue, GET /v1/operations/metrics, GET /health/live, GET /health/ready, RETENTION_CLEANUP
requirement: RF-011, RF-012
includes: 
extends: 
---

# UC-007 Operar el servicio

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | **Requisitos** | [Análisis](../../../analysis/use-cases/operateService/README.md) | [Diseño](../../../design/use-cases/operateService/README.md) | [Implementación](../../../implementation/use-cases/operateService/README.md) | [Pruebas](../../../implementation/use-cases/operateService/README.md#pruebas) |

## Información del caso de uso

| Campo | Valor |
| --- | --- |
| Actor | Operador |
| Actores secundarios | Monitorización (Prometheus o una sonda de Kubernetes), broker de mensajes |
| Paquete | Operaciones |
| Objetivo | Vigilar la salud, la cola y las métricas, oír las alertas, mantener los datos dentro de su retención y recuperar los mensajes apartados. |
| Tipo | Principal, de soporte |
| Nivel | Objetivo de usuario |
| Disparador | Una sonda o una persona lee las rutas de salud y operaciones; el worker ejecuta la retención cada `RETENTION_INTERVAL_MS`; un trabajo agota sus intentos; el operador ejecuta `replay`. |
| Requisito | RF-011, RF-012 |
| Entidades del dominio | Trabajo, Registro de llamadas, Subtitulado, Mensaje |

## Contexto

Quien opera el servicio comprueba que está vivo y listo, cuánto trabajo espera y cuánto tarda. El servicio borra solo los datos viejos y lanza una alerta cuando un trabajo falla del todo. Los mensajes que no se pudieron guardar esperan en una cola muerta hasta que el operador los reenvía. Los subtitulados en `needs_review` no tienen plazo, así que el operador vigila cuántos esperan a una persona.

## Partes interesadas e intereses

| Parte interesada | Interés |
| --- | --- |
| Operador | Ver un problema antes que los solicitantes, y recuperarse de él sin tocar la base de datos. |
| Solicitantes | Que su trabajo fallido se notifique, no se pierda en silencio. |
| Protección de datos | Que nada se guarde más allá de su retención. |

## Precondiciones

- Para las rutas de operaciones, una credencial con `operations:read`. Las rutas de salud son abiertas.

## Postcondiciones

- Éxito: El operador tiene las cifras; se borran los datos viejos; el trabajo fallido se notifica como `notification_generated`.
- Fallo: Si la base de datos no responde, `/health/ready` responde `503`.
- Garantía mínima: Las rutas de salud nunca necesitan credencial ni se limitan.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 | Lee `/health/live`. | Responde `200` mientras el proceso vive. |
| 2 | Lee `/health/ready`. | Responde `200` cuando la base de datos responde. |
| 3 | Lee `/v1/operations/queue`. | Cuenta los trabajos por tipo y estado, con la antigüedad del pendiente más viejo. |
| 4 | Lee `/v1/operations/metrics`, en JSON o con `Accept: text/plain`. | Responde las cifras de la última hora: mensajes, trabajos y llamadas a los demás servicios. Con `text/plain` usa el formato de Prometheus. |
| 5 | Lista `GET /v1/captionings?status=needs_review`. | Muestra cuántos subtitulados esperan una revisión ([Seguir los subtitulados](../followCaptioning/README.md)). |
| 6 |  | Cada `RETENTION_INTERVAL_MS`, borra lo que pasó su retención en lotes de 5.000, cada tipo de registro con su propio trabajo. |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 6 | Un trabajo termina en `FAILED`. | Hace fallar su pista (trabajos de una pista) o su subtitulado, y publica `notification_generated` (`captioning_job_failed`) en la misma transacción. | Fin |
| A2 | 6 | Nunca se pudo avisar a los demás servicios de una cancelación. | Publica `notification_generated` (`remote_cancel_undelivered`). | Fin |
| A3 | 6 | Otro servicio no acepta la clave de este. | El trabajo espera sin fallar, y se avisa una vez a los operadores. | Fin |
| A4 | 1 | Hay mensajes en `ORDER_DEAD_LETTER_QUEUE` y su causa está resuelta. | El operador ejecuta `replay` (`--limit`, `--type`). Los mensajes vuelven a `ORDER_QUEUE`, sus líneas del inbox se reabren y se aplican. | Fin |

## Flujos de excepción

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| E1 | 2 | La base de datos no responde. | Responde `503 {"status": "unavailable", ...}`. | Fin |
| E2 | 3 | Sin credencial, o sin `operations:read`. | Responde `401` o `403`. | Fin |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-016 | Un trabajo que agota sus intentos hace fallar su pista o su subtitulado y lanza `notification_generated` en la misma transacción. |
| RN-021 | Un subtitulado en `needs_review` no tiene plazo; solo lo mueve una persona. |

## Requisitos especiales

| Requisito | Cómo condiciona este caso de uso |
| --- | --- |
| RNF-008 Operabilidad | Cada proceso valida solo sus variables y se detiene al arrancar listando todos los problemas. |
| RNF-006 Seguridad | `operations:read` para las rutas de operaciones; las de salud son abiertas. |
| RNF-002 Fiabilidad | Arrendamientos e intentos según el reloj de la base de datos; una ejecución perdida cuenta como intento. |

## Puntos de extensión

Ninguno.

## Escenarios

| ID | Camino | Resultado esperado | Cubierto por |
| --- | --- | --- | --- |
| S1 | Paso 6 | Borra lo que pasó su retención. | `tests/integration/worker.spec.ts:28` |
| S2 | A1 | Falla una pista cuando su publicación agota los intentos; todo el subtitulado cuando los agota su inicio. | `tests/integration/worker.spec.ts:62`, `:78` |
| S3 | A1 | Un trabajo que sigue pidiendo reintentos se abandona en el tope. | `tests/integration/worker.spec.ts:90` |
| S4 | A2 | `remote_cancel_undelivered` cuando nunca se pudo avisar a los demás servicios. | `tests/integration/api-transport-requests.spec.ts:153` |
| S5 | A3 | Espera sin fallar y avisa una vez a los operadores. | `tests/integration/api-transport-requests.spec.ts:90` |
| S6 | A4 | Un mensaje que falló todos sus intentos se aplica una vez reenviado. | `tests/integration/dead-letter-replay.spec.ts:81` |
| S7 | Pasos 1, 2 | Rutas de salud abiertas sin credencial y nunca limitadas. | `tests/integration/api-hardening.spec.ts:169`, `tests/integration/rate-limits.spec.ts:51` |
| S8 | Arrendamientos | Una ejecución perdida cuenta como intento, según el reloj de la base de datos. | `tests/integration/queue-leases.spec.ts:51` |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
