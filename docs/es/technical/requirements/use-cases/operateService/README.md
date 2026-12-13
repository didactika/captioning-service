---
id: UC-007
name: operateService
title: Operar el servicio
actor: Operator
package: Operations
status: draft
origin: code
sourceOfTruth: code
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
| Actor | Operator |
| Paquete | Operations |
| Objetivo | Vigilar la salud, la cola y las métricas, y mantener los datos dentro de su retención. |
| Tipo | Principal, de apoyo |
| Nivel | Objetivo de usuario |
| Requisito | RF-011, RF-012 |
| Entidades del dominio | Job, Call log, Captioning |

## Contexto

Quien opera el servicio comprueba que está vivo y listo, cuánto trabajo espera y cuánto tarda. El servicio borra los datos antiguos por sí mismo y avisa cuando un trabajo falla definitivamente.

## Precondiciones

- Para las rutas de operaciones, una credencial con `operations:read`. Las rutas de salud están abiertas.

## Postcondiciones

- Éxito: El operador tiene las cifras; los datos antiguos se borran; los trabajos fallidos se avisan.
- Fallo: Una base de datos que no responde hace que `/health/ready` responda `503`.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 | Lee `/health/live` y `/health/ready`. | Responde si el proceso vive y si la base de datos responde. |
| 2 | Lee `/v1/operations/queue` y `/v1/operations/metrics`. | Cuenta los trabajos por tipo y estado y las duraciones de la última hora, como JSON o texto de Prometheus. |
| 3 |  | Cada `RETENTION_INTERVAL_MS` borra lo que superó su retención, en lotes de 5.000. |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 1 | La base de datos no responde. | Responde `503`. | Fin |
| A2 | 3 | Un trabajo termina en `FAILED`. | Hace fallar su pista (trabajos de una pista) o su subtitulado, y publica `notification_generated`. | Fin |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-016 | Un trabajo que agota sus intentos hace fallar su pista o su subtitulado y lanza `notification_generated` en la misma transacción. |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
