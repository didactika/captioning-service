---
id: UC-005
name: followCaptioning
title: Seguir los subtitulados
actor: Requester
package: Captionings
status: draft
origin: code
sourceOfTruth: code
requirement: RF-007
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
| Actor | Requester |
| Paquete | Captionings |
| Objetivo | Saber en qué punto están un subtitulado y sus pistas, y qué se pidió a los demás servicios. |
| Tipo | Principal, esencial |
| Nivel | Objetivo de usuario |
| Requisito | RF-007 |
| Entidades del dominio | Captioning, Track |

## Contexto

Un integrador lee un subtitulado con su estado, sus pistas, su historial y los identificadores de las peticiones enviadas a transcripción y traducción, o lista sus subtitulados por estado, referencia o archivo.

## Precondiciones

- El solicitante tiene `captionings:read`.

## Postcondiciones

- Éxito: El solicitante ve el subtitulado o la página pedida.
- Fallo: Un subtitulado de otro solicitante responde `404`.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 | Envía `GET /v1/captionings/{uuid}`. | Busca el subtitulado entre los que el solicitante puede ver. |
| 2 |  | Responde con el estado, el historial, cada pista y las peticiones enviadas. |
| 3 | Envía `GET /v1/captionings` con `status`, `reference`, `file_uuid` o `cursor`. | Responde los más recientes primero, una página y el cursor siguiente. |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 1 | El subtitulado no existe o es de otro solicitante. | Responde `404`. | Fin |
| A2 | 3 | El cursor no lo escribió el servicio. | Responde `400`. | Fin |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-013 | Un solicitante solo ve sus propios subtitulados, salvo que tenga `captionings:read_all`. |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
