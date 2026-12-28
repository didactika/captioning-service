---
id: UC-001
name: captionNewMedium
title: Subtitular por sí solo un medio nuevo
actor: FileManager
package: Automatic
status: draft
origin: code
sourceOfTruth: code
entryPoints: "{files}.file_available, {files}.file_created, {files}.file_imported"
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
| Actor | Gestor de archivos |
| Actores secundarios | Servicio de transcripción, Servicio de traducción (durante [Subtitular un archivo](../captionFile/README.md)) |
| Paquete | Automático |
| Objetivo | Que cada audio o vídeo nuevo del gestor de archivos se subtitule en los idiomas por defecto sin que nadie lo pida. |
| Tipo | Principal, esencial |
| Nivel | Objetivo de usuario |
| Disparador | El evento `file_available` del gestor de archivos. |
| Requisito | RF-001, RF-005 |
| Entidades del dominio | Subtitulado, Archivo, Variante, Trabajo |

## Contexto

Un equipo de contenidos quiere subtítulos para todo lo de su biblioteca. El gestor de archivos anuncia cada archivo nuevo con `file_available`. Si el subtitulado automático está activo y el archivo cumple, el servicio empieza su subtitulado por sí solo, en `DEFAULT_TARGET_LANGUAGES`, dejando que se detecte el idioma del habla. El servicio sigue también los demás eventos de cada archivo (`file_created`, `file_imported`, `file_failed`, `file_expired`, `file_deleted`) en un espejo, para saber si un archivo se puede subtitular.

## Partes interesadas e intereses

| Parte interesada | Interés |
| --- | --- |
| Equipo de contenidos | Que cada medio nuevo tenga subtítulos sin que nadie los pida. |
| Personas que escribieron subtítulos | Que sus subtítulos nunca se sustituyan. Los subtítulos automáticos que ya guardó el servicio se conservan salvo que alguien fuerce un subtitulado nuevo. |
| Operador | Que una sincronización que importa una biblioteca entera no empiece miles de subtitulados, y que un evento viejo nunca devuelva un archivo borrado. |

## Precondiciones

- `AUTO_CAPTION` está activo y el `subscriber` escucha los eventos del gestor de archivos.
- El anuncio lista las variantes del archivo, indicando si cada una tiene audio.

## Postcondiciones

- Éxito: Existe un subtitulado en `waiting`, en `DEFAULT_TARGET_LANGUAGES`, con su inicio encolado y `captioning_started` guardado.
- Fallo: Un archivo que no cumple se deja como está; no se guarda nada.
- Garantía mínima: El espejo del archivo se actualiza sea cual sea el resultado, y solo con eventos más recientes que lo que conoce.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 | Anuncia `file_available` con el archivo, sus variantes y, si los conoce, sus adjuntos. | Anota el evento en la bandeja de entrada, para que una entrega repetida no haga nada. |
| 2 |  | Escribe el archivo como `available` en su espejo, solo si el evento es más reciente (`fired_at`) que lo que conoce y que cualquier marca de su borrado. |
| 3 |  | Comprueba que `AUTO_CAPTION` está activo, que el tipo de medio empieza por uno de `CAPTION_MEDIA_TYPES`, que una variante tiene audio y que el archivo no tiene un subtitulado en curso. |
| 4 |  | Con `EXISTING_AUTO_CAPTIONS=keep`, comprueba que el servicio no guardó subtítulos automáticos del archivo. |
| 5 |  | Anota si el archivo tiene un subtítulo escrito por una persona, cuando el evento lista sus adjuntos, para no tener que preguntar al gestor de archivos después. |
| 6 |  | Guarda el subtitulado (origen `event`), su `CAPTIONING_START` y `captioning_started`, en una transacción. |
| 7 |  | Sigue con [Subtitular un archivo](../captionFile/README.md). |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 3 | El subtitulado automático está apagado, el tipo de medio no cumple, ninguna variante tiene audio o hay un subtitulado en curso. | Deja el archivo como está. | Fin |
| A2 | 4 | El archivo ya tiene subtítulos automáticos guardados por el servicio. | Deja el archivo como está. | Fin |
| A3 | 2 | El evento es más antiguo que lo que se sabe del archivo, o que su borrado. | No cambia nada. | Fin |
| A4 | 1 | El gestor de archivos anuncia `file_created` o `file_imported`. | Anota dónde está el archivo. Un archivo importado nunca se subtitula por sí solo. Un subtitulado que espera el archivo sigue cuando está disponible. | Fin |
| A5 | 1 | El gestor de archivos anuncia `file_failed` o `file_expired`. | Hace fallar todos los subtitulados en curso del archivo con `file_manager_file_failed` o `file_manager_file_expired`. | Fin |
| A6 | 1 | El gestor de archivos anuncia `file_deleted`. | Cancela sus subtitulados en curso ([Cancelar un subtitulado](../cancelCaptioning/README.md)), lo quita del espejo y guarda una marca del borrado hasta `DELETED_RECORD_RETENTION_MS`. | Fin |

## Flujos de excepción

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| E1 | 1 | El evento no sigue el contrato del gestor de archivos, o su firma es incorrecta. | Lo reconoce y registra por qué; no cambia nada. | Fin |
| E2 | 1 | La base de datos no puede guardar el mensaje. | Lo aparta sin reintentar. | Fin |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-001 | Un medio nuevo solo se subtitula si `AUTO_CAPTION` está activo, su tipo de medio empieza por uno de `CAPTION_MEDIA_TYPES`, una de sus variantes tiene audio y no tiene un subtitulado en curso. |
| RN-003 | Un archivo nunca tiene dos subtitulados en curso; un anuncio nuevo se deja como está. |
| RN-004 | El subtitulado automático toma los primeros `MAX_TARGETS` idiomas de `DEFAULT_TARGET_LANGUAGES`. |
| RN-005 | Con `EXISTING_AUTO_CAPTIONS=keep`, un archivo con subtítulos automáticos del servicio solo se vuelve a subtitular con `force`. |
| RN-015 | Cada mensaje se aplica una vez, y cualquier orden de llegada lleva al mismo estado. |

## Requisitos especiales

| Requisito | Cómo condiciona este caso de uso |
| --- | --- |
| RNF-001 Seguridad del trabajo de las personas | Nunca se sustituye un subtítulo de una persona; uno generado por el servicio se conserva salvo que se fuerce. |
| RNF-002 Fiabilidad | El espejo sigue `fired_at` y las marcas de `deleted_record`, así que los eventos en cualquier orden llevan al mismo estado. |
| RNF-003 Contención | Los archivos importados nunca se subtitulan por sí solos. |

## Puntos de extensión

| Punto | Dónde | Qué |
| --- | --- | --- |
| Subtitular | Paso 7 | Incluye [Subtitular un archivo](../captionFile/README.md). |
| Borrar | A6 | Incluye [Cancelar un subtitulado](../cancelCaptioning/README.md) para los subtitulados del archivo. |

## Escenarios

| ID | Camino | Resultado esperado | Cubierto por |
| --- | --- | --- | --- |
| S1 | Flujo principal | Se transcribe, se traduce a los idiomas por defecto y se guardan todas las pistas. | `tests/integration/captionings.spec.ts:84` |
| S2 | A1 | Otros tipos de medio, sin audio o con uno ya en curso: se dejan como están. | `tests/integration/captionings.spec.ts:223` |
| S3 | A2 | Un medio anunciado de nuevo se deja; uno nunca subtitulado se subtitula. | `tests/integration/existing-captions.spec.ts:79` |
| S4 | A3 | Eventos de un archivo en cualquier orden: uno más antiguo no cambia nada. | `tests/integration/file-lifecycle.spec.ts:126` |
| S5 | A4 | Nunca subtitula por sí solo un archivo importado. | `tests/integration/file-lifecycle.spec.ts:149` |
| S6 | A5 | Fallan los subtitulados de un archivo que falla o caduca. | `tests/integration/file-lifecycle.spec.ts:94` |
| S7 | A6 | Se quita del espejo y se guarda la marca hasta que caduca. | `tests/integration/file-lifecycle.spec.ts:176`, `:202` |
| S8 | Paso 5 | No pregunta nada si el archivo se anunció sin subtítulo de una persona. | `tests/integration/manual-captions.spec.ts:189` |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
