---
id: UC-002
name: requestCaptioning
title: Pedir un subtitulado
actor: Requester
package: Captionings
status: draft
origin: code
sourceOfTruth: code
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
| Actor | Requester |
| Paquete | Captionings |
| Objetivo | Subtitular un archivo cuando hace falta, en los idiomas elegidos. |
| Tipo | Principal, esencial |
| Nivel | Objetivo de usuario |
| Requisito | RF-002 |
| Entidades del dominio | Captioning, Job |

## Contexto

Un integrador necesita ahora los subtítulos de un archivo, o en otros idiomas que los de por defecto. Nombra el archivo y, si quiere, el idioma del habla, los idiomas de destino y una prioridad.

## Precondiciones

- El solicitante tiene `captionings:write`.
- El archivo existe en el gestor de archivos.

## Postcondiciones

- Éxito: Existe un subtitulado en `waiting` con su inicio en la cola; o se devuelve el que ya estaba guardado con el mismo `request.uuid`.
- Fallo: No se guarda nada; la respuesta explica el motivo.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 | Envía `POST /v1/captionings` con `file.uuid` y, si quiere, `request` (`uuid`, `reference`, `priority`), `source_language`, `target_languages` y `force`. | Comprueba el cuerpo y cuenta cada idioma de destino una vez; sin idiomas, toma `DEFAULT_TARGET_LANGUAGES`. |
| 2 |  | Rechaza más de `MAX_TARGETS` idiomas, un archivo con un subtitulado en curso y, con `EXISTING_AUTO_CAPTIONS=keep` y sin `force`, un archivo con subtítulos automáticos. |
| 3 |  | Guarda el subtitulado, su `CAPTIONING_START`, `captioning_started` y la entrada de auditoría en una sola transacción. |
| 4 | Recibe `201` con el subtitulado. | Sigue con [Subtitular un archivo](../captionFile/README.md). |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 2 | Más de `MAX_TARGETS` idiomas. | Responde `422 too_many_languages`. | Fin |
| A2 | 2 | El archivo tiene un subtitulado en curso, o subtítulos automáticos que el servicio conserva. | Responde `409 captioning_in_progress` o `409 auto_captions_exist`. | Fin |
| A3 | 3 | El mismo solicitante ya envió este `request.uuid`; u otro solicitante lo usó. | Responde `200` con el subtitulado guardado; o `409 request_uuid_taken`. | Fin |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-002 | Un `request.uuid` repetido no crea trabajo nuevo; uno usado por otro solicitante se rechaza, salvo que quien llama vea todos los subtitulados. |
| RN-003 | Un archivo nunca tiene dos subtitulados en curso. |
| RN-004 | Los idiomas de destino son los pedidos, o `DEFAULT_TARGET_LANGUAGES`, contados una vez cada uno y como mucho `MAX_TARGETS`. |
| RN-005 | Con `EXISTING_AUTO_CAPTIONS=keep`, un archivo con subtítulos automáticos del servicio solo se vuelve a subtitular con `force`. |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
