---
id: UC-003
name: orderCaptioning
title: Pedir un subtitulado por el bus
actor: OrderingService
package: Messaging
status: draft
origin: code
sourceOfTruth: code
entryPoints: "{namespace}.caption_file"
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
| Actor | Servicio que ordena |
| Actores secundarios | Ninguno al tomar la orden; los demás servicios durante [Subtitular un archivo](../captionFile/README.md) |
| Paquete | Mensajería |
| Objetivo | Pedir un subtitulado con un mensaje y oír lo que pasa como eventos. |
| Tipo | Principal, esencial |
| Nivel | Objetivo de usuario |
| Disparador | La orden `<namespace>.caption_file` en el exchange de tipo topic. |
| Requisito | RF-003, RF-009 |
| Entidades del dominio | Subtitulado, Mensaje |

## Contexto

Otro servicio trabaja en el bus de mensajes. Envía `caption_file` con los mismos campos que la petición HTTP. Después escucha:

- `captioning_started`;
- un `caption_published` por pista;
- `captioning_review_required` cuando una persona debe decidir;
- el final: `captioning_completed`, `captioning_failed` o `captioning_canceled`.

El suscriptor aplica cada mensaje una vez y nunca llama a la red. El publicador envía lo que se guardó con cada cambio.

## Partes interesadas e intereses

| Parte interesada | Interés |
| --- | --- |
| Servicio que ordena | Puede entregar una orden dos veces, o desordenada respecto a su cancelación, y aun así recibir un solo subtitulado y un solo final. |
| Operador | Un mensaje que no se puede aplicar se aparta, no se reintenta para siempre, y se puede reenviar. |
| Seguridad | Una orden no firmada por una clave de confianza se rechaza cuando las comprobaciones están activas. |

## Precondiciones

- El servicio ejecuta el `subscriber` y el `publisher`, con `EVENTS_ENABLED=true`.
- La orden lleva `uuid`, `fired_at`, `request.uuid` y `file.uuid`, y opcionalmente `request.reference`, `request.priority`, `source_language`, `target_languages` y `force`.
- Cuando el servicio comprueba firmas, la orden está firmada por una clave de confianza.

## Postcondiciones

- Éxito: El subtitulado se guarda una vez, y cada cambio se anuncia con un evento guardado en la misma transacción.
- Fallo: Una orden ilegible se reconoce y se registra, nunca se reintenta. Una orden que el servicio debe rechazar guarda un subtitulado fallido y publica `captioning_failed`.
- Garantía mínima: Una entrega repetida, incluso después de que la retención borrara el subtitulado, no empieza nada nuevo.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 | Publica `caption_file`. | El suscriptor, enlazado con una clave de enrutamiento exacta, la toma. |
| 2 |  | Comprueba la firma, según diga `EVENT_SIGNATURE_CHECK`, y abre los campos sellados. |
| 3 |  | Lee la orden con tolerancia: un campo que esta versión no conoce se descarta. La anota en la bandeja de entrada, para que una entrega repetida no haga nada. |
| 4 |  | Aplica las mismas comprobaciones que [Pedir un subtitulado](../requestCaptioning/README.md). Guarda el subtitulado en `waiting` con su `CAPTIONING_START` y `captioning_started`, en una transacción. |
| 5 |  | Sigue con [Subtitular un archivo](../captionFile/README.md). |
| 6 | Oye `captioning_started`, `caption_published` por pista y `captioning_completed`. | El publicador envía los eventos guardados por orden de creación, con su clave de enrutamiento, firmados si hay clave de firma. |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 3 | La orden ya se vio, o la retención borró su subtitulado. | No hace nada: lo detienen la bandeja de entrada o la lápida del subtitulado. | Fin |
| A2 | 3 | Su `cancel_captioning` llegó antes. | La orden no crea trabajo; el subtitulado sigue cancelado. | Fin |
| A3 | 6 | Algunas pistas quedan retenidas para revisión. | Oye `captioning_review_required`, y el final cuando un revisor decide ([Revisar un subtitulado](../reviewCaptioning/README.md)). | Fin |
| A4 | 6 | Nadie escucha un evento. | Cuenta como publicado y no se vuelve a enviar. | Fin |

## Flujos de excepción

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| E1 | 2 | Falta la firma, es incorrecta o de una clave desconocida; o un campo que debía ir sellado va en claro. | La reconoce y registra por qué; no cambia nada. | Fin |
| E2 | 3 | La orden no sigue su esquema. | La reconoce y registra por qué; no cambia nada. | Fin |
| E3 | 3 | La base de datos no puede guardar el mensaje, por ejemplo por un carácter NUL. | Lo aparta sin reintentar; se puede reenviar después. | Fin |
| E4 | 4 | El archivo tiene un subtitulado en curso, se piden demasiados idiomas, o se conservan los subtítulos automáticos y no se envió `force`. | Guarda el subtitulado como `failed` con `request_captioning_in_progress`, `request_too_many_languages` o `request_auto_captions_exist`, y publica `captioning_failed`. | Fin |
| E5 | 6 | Una orden de este servicio a otro no encuentra cola. | Tras `OUTBOX_ORDER_MAX_ATTEMPTS` se abandona y la etapa falla con `<stage>_order_undelivered`. | Fin |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-002 | Un `request.uuid` repetido no crea trabajo nuevo. |
| RN-003 | Un archivo nunca tiene dos subtitulados en curso. |
| RN-004 | Como mucho `MAX_TARGETS` idiomas. |
| RN-005 | Se conservan los subtítulos automáticos salvo con `force`. |
| RN-015 | Cada mensaje recibido se aplica una vez por la bandeja de entrada; cada mensaje enviado se escribe en el outbox en la transacción de su cambio. |
| RN-017 | Con la comprobación de firmas activa, se rechaza un mensaje sin firmar, alterado o ajeno. |

## Requisitos especiales

| Requisito | Cómo condiciona este caso de uso |
| --- | --- |
| RNF-002 Fiabilidad | Inbox y outbox; cualquier orden de llegada lleva al mismo estado. |
| RNF-006 Seguridad | Firmas y campos sellados según `EVENT_SIGNATURE_CHECK` y `EVENT_ENCRYPTION_CHECK`. |
| RNF-009 Interoperabilidad | Cada mensaje sigue `docs/api/asyncapi.yaml`, comprobado por las pruebas de contrato. |

## Puntos de extensión

| Punto | Dónde | Qué |
| --- | --- | --- |
| Subtitular | Paso 5 | Incluye [Subtitular un archivo](../captionFile/README.md). |

## Escenarios

| ID | Camino | Resultado esperado | Cubierto por |
| --- | --- | --- | --- |
| S1 | Flujo principal | Enlaza sus órdenes y aplica cada una una vez. | `tests/integration/orders.spec.ts:87` |
| S2 | A2 | Gana la cancelación que llega primero. | `tests/integration/captionings.spec.ts:232` |
| S3 | A1 | No empieza nada cuando una orden se entrega de nuevo tras la retención. | `tests/integration/captioning-lifecycle.spec.ts:330` |
| S4 | E2 | Una orden fuera de esquema se reconoce y se ignora. | `tests/integration/orders.spec.ts:100` |
| S5 | E3 | Los mensajes que la base de datos no puede guardar se apartan; uno fallido se puede reenviar. | `tests/integration/bus-hardening.spec.ts:42`, `tests/integration/dead-letter-replay.spec.ts:81` |
| S6 | Paso 3 | Los campos desconocidos se descartan a cualquier nivel. | `tests/integration/bus-hardening.spec.ts:149` |
| S7 | E4 | Una orden sin `force` termina en `captioning_failed`; con `force` empieza. | `tests/integration/existing-captions.spec.ts:61` |
| S8 | Paso 6, A4, E5 | Se envía una vez, firmado; los eventos sin oyentes cuentan como publicados; las órdenes no entregadas se abandonan. | `tests/integration/publisher.spec.ts:33`, `:73`, `:94` |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
