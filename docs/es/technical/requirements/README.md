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

<!-- use-cases:start -->

10 casos de uso, 7 actores.

| ID | Caso de uso | Actor | Paquete | Requisito | Análisis | Diseño | Implementación | Estado |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| UC-001 | [Subtitular por sí solo un medio nuevo](./use-cases/captionNewMedium/README.md) | [Gestor de archivos](./context-file-manager.svg) | Automático | RF-001, RF-005 | [ficha](../analysis/use-cases/captionNewMedium/README.md) | [ficha](../design/use-cases/captionNewMedium/README.md) | [ficha](../implementation/use-cases/captionNewMedium/README.md) | borrador |
| UC-002 | [Pedir un subtitulado](./use-cases/requestCaptioning/README.md) | [Solicitante](./context-requester.svg) | Subtitulados | RF-002 | [ficha](../analysis/use-cases/requestCaptioning/README.md) | [ficha](../design/use-cases/requestCaptioning/README.md) | [ficha](../implementation/use-cases/requestCaptioning/README.md) | borrador |
| UC-003 | [Pedir un subtitulado por el bus](./use-cases/orderCaptioning/README.md) | [Servicio que ordena](./context-ordering-service.svg) | Mensajería | RF-003, RF-009 | [ficha](../analysis/use-cases/orderCaptioning/README.md) | [ficha](../design/use-cases/orderCaptioning/README.md) | [ficha](../implementation/use-cases/orderCaptioning/README.md) | borrador |
| UC-004 | [Subtitular un archivo](./use-cases/captionFile/README.md) | [Gestor de archivos](./context-file-manager.svg), [Servicio de transcripción](./context-transcription-service.svg), [Servicio de traducción](./context-translation-service.svg) | Proceso de subtitulado | RF-004, RF-005, RF-006, RF-010, RF-014 | [ficha](../analysis/use-cases/captionFile/README.md) | [ficha](../design/use-cases/captionFile/README.md) | [ficha](../implementation/use-cases/captionFile/README.md) | borrador |
| UC-005 | [Seguir los subtitulados](./use-cases/followCaptioning/README.md) | [Solicitante](./context-requester.svg), [Revisor](./context-reviewer.svg) | Subtitulados | RF-007, RF-015, RF-016 | [ficha](../analysis/use-cases/followCaptioning/README.md) | [ficha](../design/use-cases/followCaptioning/README.md) | [ficha](../implementation/use-cases/followCaptioning/README.md) | borrador |
| UC-006 | [Cancelar un subtitulado](./use-cases/cancelCaptioning/README.md) | [Solicitante](./context-requester.svg), [Servicio que ordena](./context-ordering-service.svg), [Gestor de archivos](./context-file-manager.svg) | Subtitulados | RF-008 | [ficha](../analysis/use-cases/cancelCaptioning/README.md) | [ficha](../design/use-cases/cancelCaptioning/README.md) | [ficha](../implementation/use-cases/cancelCaptioning/README.md) | borrador |
| UC-007 | [Operar el servicio](./use-cases/operateService/README.md) | [Operador](./context-operator.svg) | Operaciones | RF-011, RF-012 | [ficha](../analysis/use-cases/operateService/README.md) | [ficha](../design/use-cases/operateService/README.md) | [ficha](../implementation/use-cases/operateService/README.md) | borrador |
| UC-008 | [Crear claves](./use-cases/createKeys/README.md) | [Operador](./context-operator.svg) | Operaciones | RF-013 | [ficha](../analysis/use-cases/createKeys/README.md) | [ficha](../design/use-cases/createKeys/README.md) | [ficha](../implementation/use-cases/createKeys/README.md) | borrador |
| UC-009 | [Revisar un subtitulado](./use-cases/reviewCaptioning/README.md) | [Revisor](./context-reviewer.svg) | Subtitulados | RF-014, RF-015, RF-009, RF-016 | [ficha](../analysis/use-cases/reviewCaptioning/README.md) | [ficha](../design/use-cases/reviewCaptioning/README.md) | [ficha](../implementation/use-cases/reviewCaptioning/README.md) | borrador |
| UC-010 | [Reintentar un idioma](./use-cases/retryLanguage/README.md) | [Solicitante](./context-requester.svg) | Subtitulados | RF-017, RF-016, RF-009 | [ficha](../analysis/use-cases/retryLanguage/README.md) | [ficha](../design/use-cases/retryLanguage/README.md) | [ficha](../implementation/use-cases/retryLanguage/README.md) | borrador |

### Diagrama de casos de uso

![Casos de uso](./use-case-overview.svg)

### Por actor

#### Gestor de archivos

![Gestor de archivos](./use-cases-filemanager.svg)

#### Operador

![Operador](./use-cases-operator.svg)

#### Servicio que ordena

![Servicio que ordena](./use-cases-orderingservice.svg)

#### Solicitante

![Solicitante](./use-cases-requester.svg)

#### Revisor

![Revisor](./use-cases-reviewer.svg)

#### Servicio de transcripción

![Servicio de transcripción](./use-cases-transcriptionservice.svg)

#### Servicio de traducción

![Servicio de traducción](./use-cases-translationservice.svg)

<!-- use-cases:end -->

### Diagramas de contexto

Las situaciones por las que pasa cada actor y el caso de uso que lleva de una a otra.

#### Requester

![Contexto - Requester](./context-requester.svg)

#### Ordering service

![Contexto - Ordering service](./context-ordering-service.svg)

#### File manager

![Contexto - File manager](./context-file-manager.svg)

#### Transcription service

![Contexto - Transcription service](./context-transcription-service.svg)

#### Translation service

![Contexto - Translation service](./context-translation-service.svg)

#### Operator

![Contexto - Operator](./context-operator.svg)

#### Reviewer

![Contexto - Reviewer](./context-reviewer.svg)

El índice y sus diagramas se generan a partir de las fichas de los casos de uso con el comando `index`. Se editan las fichas (front matter: `actor`, `package`, `includes`, `extends`), no este bloque.

## Convenciones

- `specification.puml` es la fuente de verdad del comportamiento de un caso de uso: un diagrama de estados con la conversación Actor/Sistema.
- La interfaz del servicio es su API HTTP y el bus de mensajes, así que los casos de uso no tienen bocetos de pantalla.
- Cada carpeta de caso de uso contiene `README.md` y `specification.puml`.
