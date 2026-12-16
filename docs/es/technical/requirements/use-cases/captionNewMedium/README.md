---
id: UC-001
name: captionNewMedium
title: Subtitular por sí solo un medio nuevo
actor: File manager
package: Automatic
status: draft
origin: code
sourceOfTruth: code
requirement: RF-001, RF-005
includes: captionFile
extends: 
---

# UC-001 Subtitular por sí solo un medio nuevo

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | **Requisitos** | [Análisis](../../../analysis/use-cases/captionNewMedium/README.md) | [Diseño](../../../design/use-cases/captionNewMedium/README.md) | [Implementación](../../../implementation/use-cases/captionNewMedium/README.md) | [Pruebas](../../../implementation/use-cases/captionNewMedium/README.md#pruebas) |

## Información del caso de uso

| Campo | Valor |
| --- | --- |
| Actor | File manager |
| Paquete | Automatic |
| Objetivo | Subtitular en los idiomas por defecto cada audio o vídeo nuevo del gestor de archivos sin que nadie lo pida. |
| Tipo | Principal, esencial |
| Nivel | Objetivo de usuario |
| Requisito | RF-001, RF-005 |
| Entidades del dominio | Captioning, File, Job |

## Contexto

Un equipo de contenidos quiere subtítulos para toda su biblioteca. El gestor de archivos anuncia cada archivo nuevo con `file_available`; si el subtitulado automático está activo y el archivo cumple las condiciones, el servicio empieza a subtitularlo por sí mismo.

## Precondiciones

- `AUTO_CAPTION` está activo y el `subscriber` escucha los eventos del gestor de archivos.
- El anuncio enumera las versiones del archivo e indica si cada una tiene audio.

## Postcondiciones

- Éxito: Existe un subtitulado en `waiting`, a los `DEFAULT_TARGET_LANGUAGES`, con su inicio en la cola y `captioning_started` guardado.
- Fallo: Un archivo que no cumple las condiciones se deja como está; no se guarda nada.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 | Anuncia `file_available` con el archivo y sus versiones. | Anota el evento en la bandeja de entrada, para que una entrega repetida no haga nada. |
| 2 |  | Comprueba que el tipo de medio empieza por uno de `CAPTION_MEDIA_TYPES`, que una versión tiene audio y que el archivo no tiene un subtitulado en curso. |
| 3 |  | Deja la variante al gestor de archivos, que da la más ligera con audio cuando se le pide `audio`; el idioma del habla queda por detectar. |
| 4 |  | Guarda el subtitulado, su `CAPTIONING_START` y `captioning_started` en una sola transacción, y sigue con [Subtitular un archivo](../captionFile/README.md). |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 2 | El subtitulado automático está desactivado, el tipo de medio no encaja, ninguna versión tiene audio o hay un subtitulado en curso. | Deja el archivo como está. | Fin |
| A2 | 2 | Con `EXISTING_AUTO_CAPTIONS=keep`, el archivo ya tiene subtítulos automáticos guardados por el servicio. | Deja el archivo como está. | Fin |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-001 | Un medio nuevo solo se subtitula si `AUTO_CAPTION` está activo, su tipo de medio empieza por uno de `CAPTION_MEDIA_TYPES`, una de sus versiones tiene audio y no tiene un subtitulado en curso. |
| RN-004 | El subtitulado automático toma los primeros `MAX_TARGETS` idiomas de `DEFAULT_TARGET_LANGUAGES`. |
| RN-005 | Con `EXISTING_AUTO_CAPTIONS=keep`, un archivo con subtítulos automáticos del servicio solo se vuelve a subtitular con `force`. |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
