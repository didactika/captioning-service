---
id: UC-006
name: cancelCaptioning
title: Cancelar un subtitulado
actor: Requester, Ordering service, File manager
package: Captionings
status: draft
origin: code
sourceOfTruth: code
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
| Actor | Requester, Ordering service, File manager |
| Paquete | Captionings |
| Objetivo | Detener un subtitulado y el trabajo que pidió a los demás servicios. |
| Tipo | Principal, esencial |
| Nivel | Objetivo de usuario |
| Requisito | RF-008 |
| Entidades del dominio | Captioning, Track |

## Contexto

Un solicitante cancela por la API, un servicio con `cancel_captioning` y el gestor de archivos al borrar el archivo (`file_deleted`). La transcripción o la traducción en curso también se cancelan.

## Precondiciones

- Por HTTP, el solicitante tiene `captionings:write` y puede ver el subtitulado.

## Postcondiciones

- Éxito: El subtitulado queda `canceled` con sus pistas abiertas, se publica `captioning_canceled` y se avisa a los demás servicios.
- Fallo: Un subtitulado que ya terminó se queda como está.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 | Envía `DELETE /v1/captionings/{uuid}`, la orden `cancel_captioning` o el evento `file_deleted`. | Pasa el subtitulado de `waiting`, `transcribing` o `translating` a `canceled`, con sus pistas abiertas. |
| 2 |  | Por el bus, escribe `cancel_transcription` o `cancel_translation`; con el transporte por API, encola `REMOTE_CANCELLATION`. |
| 3 | Recibe `202` con el subtitulado, o `captioning_canceled`. | Los trabajos que siguen en la cola encuentran el subtitulado cancelado y se omiten. |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 1 | El subtitulado ya terminó. | Responde con el subtitulado tal como está. | Fin |
| A2 | 1 | `cancel_captioning` llega antes que su `caption_file`. | Guarda el subtitulado como cancelado; la orden, cuando llega, no crea trabajo. | Fin |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-014 | Un subtitulado en curso se cancela con sus pistas abiertas y el trabajo remoto que pidió; una cancelación que llega antes que su orden deja el subtitulado cancelado; un subtitulado que ya terminó se queda como está. |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
