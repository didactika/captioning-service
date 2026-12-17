---
id: REQ
status: draft
origin: code
sourceOfTruth: code
---

# Requisitos

## Índice

- [Actores](./actors.md)
- [Catálogo de requisitos](./requirements.md)

## Casos de uso

<!-- rup-flow:use-cases:start -->

| ID | Use case | Actor | Package | Requirement | Analysis | Design | Implementation | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| UC-001 | [Subtitular por sí solo un medio nuevo](./use-cases/captionNewMedium/README.md) | File manager | Automatic | RF-001, RF-005 | [card](../analysis/use-cases/captionNewMedium/README.md) | [card](../design/use-cases/captionNewMedium/README.md) | [card](../implementation/use-cases/captionNewMedium/README.md) | draft |
| UC-002 | [Pedir un subtitulado](./use-cases/requestCaptioning/README.md) | Requester | Captionings | RF-002 | [card](../analysis/use-cases/requestCaptioning/README.md) | [card](../design/use-cases/requestCaptioning/README.md) | [card](../implementation/use-cases/requestCaptioning/README.md) | draft |
| UC-003 | [Pedir un subtitulado por el bus](./use-cases/orderCaptioning/README.md) | Ordering service | Messaging | RF-003, RF-009 | [card](../analysis/use-cases/orderCaptioning/README.md) | [card](../design/use-cases/orderCaptioning/README.md) | [card](../implementation/use-cases/orderCaptioning/README.md) | draft |
| UC-004 | [Subtitular un archivo](./use-cases/captionFile/README.md) | File manager, Transcription service, Translation service | Captioning | RF-004, RF-005, RF-006, RF-010, RF-014 | [card](../analysis/use-cases/captionFile/README.md) | [card](../design/use-cases/captionFile/README.md) | [card](../implementation/use-cases/captionFile/README.md) | draft |
| UC-005 | [Seguir los subtitulados](./use-cases/followCaptioning/README.md) | Requester, Reviewer | Captionings | RF-007, RF-015, RF-016 | [card](../analysis/use-cases/followCaptioning/README.md) | [card](../design/use-cases/followCaptioning/README.md) | [card](../implementation/use-cases/followCaptioning/README.md) | draft |
| UC-006 | [Cancelar un subtitulado](./use-cases/cancelCaptioning/README.md) | Requester, Ordering service, File manager | Captionings | RF-008 | [card](../analysis/use-cases/cancelCaptioning/README.md) | [card](../design/use-cases/cancelCaptioning/README.md) | [card](../implementation/use-cases/cancelCaptioning/README.md) | draft |
| UC-007 | [Operar el servicio](./use-cases/operateService/README.md) | Operator | Operations | RF-011, RF-012 | [card](../analysis/use-cases/operateService/README.md) | [card](../design/use-cases/operateService/README.md) | [card](../implementation/use-cases/operateService/README.md) | draft |
| UC-008 | [Crear claves](./use-cases/createKeys/README.md) | Operator | Operations | RF-013 | [card](../analysis/use-cases/createKeys/README.md) | [card](../design/use-cases/createKeys/README.md) | [card](../implementation/use-cases/createKeys/README.md) | draft |
| UC-009 | [Revisar un subtitulado](./use-cases/reviewCaptioning/README.md) | Reviewer | Captionings | RF-014, RF-015, RF-009, RF-016 | [card](../analysis/use-cases/reviewCaptioning/README.md) | [card](../design/use-cases/reviewCaptioning/README.md) | [card](../implementation/use-cases/reviewCaptioning/README.md) | draft |
| UC-010 | [Reintentar un idioma](./use-cases/retryLanguage/README.md) | Requester | Captionings | RF-017, RF-016, RF-009 | [card](../analysis/use-cases/retryLanguage/README.md) | [card](../design/use-cases/retryLanguage/README.md) | [card](../implementation/use-cases/retryLanguage/README.md) | draft |

### Use-case diagram

![Use cases](./use-case-overview.svg)

### By actor

#### File manager

![File manager](./use-cases-file_manager.svg)

#### Operator

![Operator](./use-cases-operator.svg)

#### Ordering service

![Ordering service](./use-cases-ordering_service.svg)

#### Requester

![Requester](./use-cases-requester.svg)

#### Reviewer

![Reviewer](./use-cases-reviewer.svg)

#### Transcription service

![Transcription service](./use-cases-transcription_service.svg)

#### Translation service

![Translation service](./use-cases-translation_service.svg)

<!-- rup-flow:use-cases:end -->

El índice y sus diagramas se generan a partir de las fichas de los casos de uso con el comando `index`. Se editan las fichas (front matter: `actor`, `package`, `includes`, `extends`), no este bloque.

## Convenciones

- `specification.puml` es la fuente de verdad del comportamiento de un caso de uso: un diagrama de estados con la conversación Actor/Sistema.
- La interfaz del servicio es su API HTTP y el bus de mensajes, así que los casos de uso no tienen bocetos de pantalla.
- Cada carpeta de caso de uso contiene `README.md` y `specification.puml`.
