---
id: UC-003
name: orderCaptioning
title: Pedir un subtitulado por el bus
actor: Ordering service
package: Messaging
status: draft
origin: code
sourceOfTruth: code
requirement: RF-003, RF-009
includes: captionFile
extends: 
---

# UC-003 Pedir un subtitulado por el bus

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | **Requisitos** | [Análisis](../../../analysis/use-cases/orderCaptioning/README.md) | [Diseño](../../../design/use-cases/orderCaptioning/README.md) | [Implementación](../../../implementation/use-cases/orderCaptioning/README.md) | [Pruebas](../../../implementation/use-cases/orderCaptioning/README.md#pruebas) |

## Información del caso de uso

| Campo | Valor |
| --- | --- |
| Actor | Ordering service |
| Paquete | Messaging |
| Objetivo | Pedir un subtitulado con un mensaje y enterarse de lo que pasa por eventos. |
| Tipo | Principal, esencial |
| Nivel | Objetivo de usuario |
| Requisito | RF-003, RF-009 |
| Entidades del dominio | Captioning, Message |

## Contexto

Otro servicio trabaja con el bus de mensajes. Envía `caption_file` y escucha `captioning_started`, un `caption_published` por pista y `captioning_completed` o `captioning_failed`.

## Precondiciones

- El servicio ejecuta el `subscriber` y el `publisher`, con `EVENTS_ENABLED=true`.
- La orden lleva `uuid`, `fired_at`, `request.uuid` y `file.uuid`.
- Si el servicio comprueba firmas, la orden va firmada por una clave de confianza.

## Postcondiciones

- Éxito: El subtitulado se guarda una vez y cada cambio se anuncia con un evento guardado junto a él.
- Fallo: Una orden ilegible se confirma y se registra, nunca se reintenta; una orden que el servicio debe rechazar guarda un subtitulado fallido y publica `captioning_failed`.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 | Publica `caption_file`. | Anota la orden en la bandeja de entrada, para que una entrega repetida no haga nada. |
| 2 |  | Comprueba la firma, según diga `EVENT_SIGNATURE_CHECK`. |
| 3 |  | Guarda el subtitulado como en [Pedir un subtitulado](../requestCaptioning/README.md) y sigue con [Subtitular un archivo](../captionFile/README.md). |
| 4 | Recibe `captioning_started`, un `caption_published` por pista y `captioning_completed` o `captioning_failed`. | El `publisher` envía los eventos guardados con su clave de enrutado, firmados si hay clave de firma. |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 1 | La orden no sigue su esquema, su firma falta o es incorrecta, o ya se había visto. | La confirma y registra el motivo; no cambia nada. | Fin |
| A2 | 3 | El archivo tiene un subtitulado en curso, la orden pide demasiados idiomas o se conservan subtítulos automáticos. | Guarda el subtitulado como fallido con `request_captioning_in_progress`, `request_too_many_languages` o `request_auto_captions_exist` y publica `captioning_failed`. | Fin |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-002 | Un `request.uuid` repetido no crea trabajo nuevo. |
| RN-015 | Cada mensaje recibido se aplica una sola vez mediante una bandeja de entrada; cada mensaje enviado se escribe en una bandeja de salida en la transacción de su cambio. |
| RN-017 | Con la comprobación de firmas activa, se rechaza un mensaje sin firma, alterado o ajeno. |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
