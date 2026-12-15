---
id: UC-004
name: captionFile
title: Subtitular un archivo
actor: File manager, Transcription service, Translation service
package: Captioning
status: draft
origin: code
sourceOfTruth: code
requirement: RF-004, RF-005, RF-006, RF-010
includes: 
extends: 
---

# UC-004 Subtitular un archivo

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | **Requisitos** | [Análisis](../../../analysis/use-cases/captionFile/README.md) | [Diseño](../../../design/use-cases/captionFile/README.md) | [Implementación](../../../implementation/use-cases/captionFile/README.md) | [Pruebas](../../../implementation/use-cases/captionFile/README.md#pruebas) |

## Información del caso de uso

| Campo | Valor |
| --- | --- |
| Actor | File manager, Transcription service, Translation service |
| Paquete | Captioning |
| Objetivo | Convertir el audio de un archivo en pistas de subtítulos en cada idioma y guardarlas en el gestor de archivos, sin sustituir nunca un subtítulo hecho por una persona. |
| Tipo | Secundario, esencial |
| Nivel | Subfunción |
| Requisito | RF-004, RF-005, RF-006, RF-010 |
| Entidades del dominio | Captioning, Track, Result part, Job |

## Contexto

Una vez guardado el subtitulado, el `worker` une los otros tres servicios: consigue un permiso de lectura del audio, lo hace transcribir, escribe la pista original, la hace traducir y guarda cada pista. Cada paso es un trabajo; a cada servicio se llega por el bus, por su API o por ambos, según el despliegue.

## Precondiciones

- Un subtitulado en `waiting` con su `CAPTIONING_START`.
- Los transportes están fijados: `SERVICES_TRANSPORT` para transcripción y traducción, `FILE_MANAGER_TRANSPORT` para el gestor de archivos.

## Postcondiciones

- Éxito: Cada pista queda `stored`, `kept` o `failed`; el subtitulado queda `completed` si una se guardó o se conservó, o el medio no tenía habla, y `failed` si no; se publica `captioning_completed` o `captioning_failed`.
- Fallo: Un paso que agota sus intentos hace fallar su pista, o todo el subtitulado.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 |  | Pide la transcripción enseguida (por el bus sin la dirección del medio, que se da con `provide_media` cuando el servicio de transcripción la pide con `media_requested`, con un permiso de lectura de `MEDIA_GRANT_SECONDS`); el subtitulado pasa a `transcription_requested` y después a `transcribing` con `transcription_started`. |
| 2 |  | Guarda una sola vez cada parte de la transcripción según llega, por evento o por consulta; la última parte encola `TRANSCRIPT_READY`. |
| 3 |  | Une las partes, comprueba su huella y escribe la pista original en WebVTT con su `TRACK_PUBLICATION`. |
| 4 |  | Pide enseguida la traducción de los demás idiomas; el subtitulado pasa a `translation_requested` y después a `translating` con `translation_started`, con una pista `pending` por idioma. |
| 5 |  | Guarda las partes de cada idioma; la última encola `TRANSLATION_READY`, que escribe la pista y su `TRACK_PUBLICATION`. |
| 6 |  | Guarda cada pista con una condición: si en su clave hay un subtítulo de una persona, lo conserva; marca la pista `stored` o `kept` y publica `caption_published`. |
| 7 |  | Con su última pista, bloquea el subtitulado y lo cierra. |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 1 | El servicio de transcripción no puede leer la dirección. | Vuelve a `waiting` y consigue un permiso nuevo, hasta `MEDIA_GRANT_RENEWALS` veces. | Paso 1 |
| A2 | 3 | El medio no tiene habla. | Completa el subtitulado sin pistas. | Fin |
| A3 | 3 | La transcripción falla o sus partes no coinciden con su huella. | Hace fallar el subtitulado. | Fin |
| A4 | 5 | Un idioma no se puede traducir. | Hace fallar solo su pista. | Paso 7 |
| A5 | 1 | Otro servicio está ocupado o rechaza la petición. | Espera sin gastar intento; o falla con `<service>_not_found` o `<service>_rejected`. | Fin |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-006 | El permiso de lectura se crea justo antes de la transcripción, durante `MEDIA_GRANT_SECONDS`, y se renueva hasta `MEDIA_GRANT_RENEWALS` veces. |
| RN-007 | Cada subtitulado se envía enseguida; los servicios de transcripción y de traducción llevan las colas. |
| RN-008 | Un resultado que llega en partes se une en orden y se comprueba con su huella antes de usarse. |
| RN-009 | El idioma del habla recibe la pista original; cada otro idioma de destino, una pista traducida; un medio sin habla se completa sin pistas. |
| RN-010 | Cada pista se guarda en su propio trabajo, con el nombre de `CAPTION_KEY_TEMPLATE` y `CAPTION_LABEL_TEMPLATE`, en WebVTT; un idioma que no se puede traducir hace fallar solo su pista. |
| RN-011 | Una pista solo se escribe si ningún subtítulo tiene su clave, o si el que hay fue generado y no ha cambiado; un subtítulo de una persona nunca se sustituye. |
| RN-012 | Un subtitulado termina `completed` si al menos una pista se guardó o se conservó, o el medio no tenía habla; `failed` en otro caso. Dos pistas que terminan a la vez lo cierran una sola vez. |
| RN-019 | Otro servicio ocupado hace esperar a un trabajo sin gastar intento; un recurso que falta falla con `<service>_not_found`, otro rechazo con `<service>_rejected`. |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
