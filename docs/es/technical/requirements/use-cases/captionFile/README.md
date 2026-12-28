---
id: UC-004
name: captionFile
title: Subtitular un archivo
actor: FileManager, TranscriptionService, TranslationService
package: Captioning
status: draft
origin: code
sourceOfTruth: code
entryPoints: "CAPTIONING_START, MEDIA_PROVISION, TRANSCRIPTION_POLL, TRANSCRIPT_READY, TRANSLATION_POLL, TRANSLATION_READY, TRACK_PUBLICATION, {files}.read_grant_issued, {files}.read_grant_refused, {files}.attachment_read, {files}.attachment_read_refused, {files}.attachment_stored, {files}.attachment_refused, {files}.file_failed, {files}.file_expired, {transcription}.transcription_completed, {transcription}.transcription_failed, {transcription}.media_requested, {transcription}.transcription_started, {transcription}.transcription_canceled, {transcription}.language_detected, {translation}.translation_started, {translation}.translation_completed, {translation}.translation_failed, {translation}.translation_request_completed, {translation}.translation_canceled"
requirement: RF-004, RF-005, RF-006, RF-010, RF-014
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
| Actor | Gestor de archivos, Servicio de transcripción, Servicio de traducción |
| Actores secundarios | Solicitante o servicio que ordena (oyen los eventos) |
| Paquete | Proceso de subtitulado |
| Objetivo | Convertir el audio de un archivo en pistas de subtítulos en cada idioma y guardarlas en el gestor de archivos, sin sustituir un subtítulo de una persona y sin guardar un tramo que los demás servicios marcaron. |
| Tipo | Secundario, esencial |
| Nivel | Subfunción |
| Disparador | El trabajo `CAPTIONING_START` que encolaron [Subtitular por sí solo un medio nuevo](../captionNewMedium/README.md), [Pedir un subtitulado](../requestCaptioning/README.md), [Pedir un subtitulado por el bus](../orderCaptioning/README.md) o una retranscripción de [Revisar un subtitulado](../reviewCaptioning/README.md). |
| Requisito | RF-004, RF-005, RF-006, RF-010, RF-014 |
| Entidades del dominio | Subtitulado, Archivo, Variante, Permiso de lectura, Petición remota, Parte del resultado, Pista, Entrada de revisión, Trabajo |

## Contexto

Una vez guardado un subtitulado, el `worker` coordina a los otros tres servicios. Entrega el audio al servicio de transcripción mediante un permiso de lectura corto, escribe la pista original a partir de la transcripción, pide traducir los demás idiomas y guarda cada pista junto al archivo. Cada paso es un trabajo en la base de datos. A cada servicio se llega por el bus, por su API o por ambos, según diga el despliegue. El suscriptor solo guarda lo que cuentan los demás y encola el siguiente trabajo. Cuando la transcripción o una traducción informan de tramos que no pudieron hacer bien, las pistas afectadas se retienen para una persona ([Revisar un subtitulado](../reviewCaptioning/README.md)).

## Partes interesadas e intereses

| Parte interesada | Interés |
| --- | --- |
| Quien ve el vídeo | Tener subtítulos en su idioma, nunca un tramo dudoso que nadie comprobó, y no perder nunca un subtítulo que escribió una persona. |
| Solicitante o servicio que ordena | Oír cada paso como un evento y recibir un final con un motivo con el que pueda actuar. |
| Gestor de archivos | Dar los menos permisos de lectura posibles, cada uno corto, y que se revoquen todos cuando el subtitulado ya no los necesite. |
| Servicios de transcripción y traducción | Llevar sus propias colas; que nunca se les pida dos veces el mismo trabajo, y que se les avise cuando un subtitulado ya no lo necesita. |
| Operador | Que cada paso pueda repetirse tras una caída y que nada espere para siempre: cada estado tiene plazo, salvo una revisión. |

## Precondiciones

- Un subtitulado en `waiting` con su `CAPTIONING_START` encolado.
- Los transportes están fijados: `SERVICES_TRANSPORT` para transcripción y traducción, `FILE_MANAGER_TRANSPORT` para el gestor de archivos.

## Postcondiciones

- Éxito: Cada idioma está `stored`, `kept` o `failed`, cada uno con su propio historial y sus eventos. El subtitulado queda `completed` cuando al menos un idioma se guardó o se conservó, o el medio no tenía habla, con el número de los que fallaron en su historial; cada idioma conserva su propio resultado y uno fallido se puede reintentar ([Reintentar un idioma](../retryLanguage/README.md)). `captioning_completed` lista todos los idiomas y se revocan los permisos de lectura.
- Éxito con revisión: Algunas pistas están `held` y el subtitulado espera en `needs_review` con `captioning_review_required` ([Revisar un subtitulado](../reviewCaptioning/README.md)).
- Fallo: El subtitulado queda `failed` con un `failure` cuyo `reason_code` dice la etapa y la causa, y se publica `captioning_failed`. Si no se guardó ni conservó ninguna pista, el motivo es el de su pista más fuerte.
- Garantía mínima: Nunca se sustituye un subtítulo de una persona, nunca se guarda una pista retenida sin aprobación, y todo permiso de lectura se revoca cuando el subtitulado termina o espera una revisión.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 |  | El `worker` toma `CAPTIONING_START` y encuentra el archivo `available` en su espejo del gestor de archivos. |
| 2 |  | Pide la transcripción: por el bus, `transcribe_media` va sin la dirección del medio (`TRANSCRIPTION_MEDIA_ON_DEMAND`); por la API, con un permiso de lectura obtenido antes. El uuid de la petición se deriva del subtitulado, así que repetirla no pide nada nuevo. El subtitulado pasa a `transcription_requested`. |
| 3 | Servicio de transcripción: envía `media_requested` cuando le llega el turno. | `MEDIA_PROVISION` obtiene un permiso de lectura de la variante más ligera con audio por `MEDIA_GRANT_SECONDS`, del gestor de archivos o con la orden `issue_read_grant`, y responde `provide_media`, con la dirección sellada si el cifrado está activo. |
| 4 | Servicio de transcripción: envía `transcription_started` y `language_detected`. | Pasa el subtitulado a `transcribing` y guarda el idioma del habla. Por la API, la consulta ve lo mismo. |
| 5 | Servicio de transcripción: envía las partes de `transcription_completed`. | Guarda cada parte una vez, en cualquier orden. La última encola `TRANSCRIPT_READY` y el subtitulado pasa a `transcribed`. |
| 6 |  | Une las partes en orden y comprueba su huella. Escribe la pista original en WebVTT y encola su `TRACK_PUBLICATION`. |
| 7 |  | Pide a la vez la traducción de los demás idiomas de destino (`translate_content`, o la API), con una pista `pending` por idioma. El subtitulado pasa a `translation_requested`. |
| 8 | Servicio de traducción: envía `translation_started` y después las partes de `translation_completed` por idioma. | Pasa a `translating`, guarda cada parte una vez y, por cada idioma completo, encola `TRANSLATION_READY`. Ese trabajo escribe la pista y encola su `TRACK_PUBLICATION`. |
| 9 | Gestor de archivos: recibe cada subtítulo, por su API con una condición o con la orden `store_attachment`. | Escribe una pista solo donde no hay subtítulo, o donde el que hay lo generó el servicio y no ha cambiado. Marca la pista `stored` o `kept` y publica `caption_published`. Mientras tanto el subtitulado está en `publishing`. |
| 10 |  | Con su último idioma, bloquea el subtitulado y lo cierra como `completed` (al menos uno guardado o conservado) o `failed` (ninguno). Publica `captioning_completed` con todos los idiomas, su uuid y su resultado, y revoca sus permisos de lectura. |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 1 | El archivo está en `pending_upload` o `processing`. | Espera en `waiting` (`waiting_on` `file_manager.file`) hasta que el evento del archivo dice que está disponible. | Paso 2 |
| A2 | 1 | `EXISTING_MANUAL_CAPTIONS=use`, la petición dio el idioma del habla y el archivo tiene un subtítulo de una persona en ese idioma. | Lee ese subtítulo, no pide transcripción y pasa directamente a `transcribed`, traduciendo a partir de él. No escribe ninguna pista automática en ese idioma. | Paso 7 |
| A3 | 4 | `EXISTING_MANUAL_CAPTIONS=use` y el idioma detectado tiene un subtítulo de una persona. | Se lo pide al gestor de archivos (`read_attachment`, hasta `MANUAL_CAPTION_WAIT_SECONDS`) y traduce a partir de él en vez de la transcripción. Sin respuesta a tiempo, sigue con la transcripción. | Paso 7 |
| A4 | 3 | El servicio de transcripción no puede leer la dirección. | Vuelve a `waiting` y obtiene un permiso nuevo, hasta `MEDIA_GRANT_RENEWALS` veces. | Paso 2 |
| A5 | 2 | Otro servicio está ocupado, o no acepta la clave de este. | El trabajo espera sin gastar intento, y se avisa una vez a los operadores. | Paso 2 |
| A6 | Cualquiera | Un estado pasa su plazo (`TIMEOUT_<STATUS>_SECONDS`) sin avanzar. | Vuelve a enviar una vez la orden de la etapa y empieza un plazo nuevo. | Mismo paso |
| A7 | 6 | El medio no tiene habla (ni subtítulo de una persona). | Completa el subtitulado sin pistas. | Fin |
| A8 | 6 | Solo se pidió el idioma del habla. | Escribe la pista original y pasa directamente a `publishing`. | Paso 9 |
| A9 | 6 | La transcripción informa de tramos (`transcript.review`). | Los guarda como entradas de revisión con el idioma del habla. Retiene la pista original (`held`) en vez de encolar su guardado. Todas las traducciones quedarán retenidas también. | Paso 7 |
| A10 | 6 | La transcripción dejó fuera todas las palabras para revisión. | Retiene la pista original vacía y no pide traducción; no se toma por silencio. | Paso 10 |
| A11 | 8 | Un idioma informa de fragmentos que no pudo traducir (`target.review`). | Los guarda con los tiempos de sus segmentos y el idioma de destino, y retiene esa pista. | Paso 9 |
| A12 | 8 | La traducción termina `partially_completed`. | Los idiomas que fallaron hacen fallar solo su propia pista. | Paso 9 |
| A13 | 9 | Hay un subtítulo de una persona en la clave. | Lo deja y termina la pista `kept`. | Paso 10 |
| A14 | 10 | Algunas pistas están `held` y las demás han terminado. | Pasa a `needs_review` sin plazo. Revoca los permisos de lectura, borra las partes de resultados y publica `captioning_review_required`. Punto de extensión **retenido para revisión**. | [UC-009](../reviewCaptioning/README.md) |

## Flujos de excepción

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| E1 | 1 | El archivo falló, caducó o se borró antes del inicio, o ninguna variante tiene audio. | Falla con `file_manager_file_failed`, `file_manager_file_expired`, `file_manager_file_deleted` o `file_manager_no_audio`. | Fin |
| E2 | 2 | El otro servicio responde `404`/`410`, o rechaza la petición. | Falla con `<service>_not_found` o `<service>_rejected`. | Fin |
| E3 | 4 | La dirección sigue sin poder leerse tras todas las renovaciones. | Falla con `transcription_media_access_denied`. | Fin |
| E4 | 5 | La transcripción se rechaza, falla o la cancela su servicio. | Falla con `transcription_<code>` o `transcription_canceled`. | Fin |
| E5 | 6 | Las partes no coinciden con su huella. | Falla con `transcription_result_mismatch`. | Fin |
| E6 | Cualquiera | Un estado pasa su plazo por segunda vez, o ninguna cola toma una orden. | Hace fallar la etapa con `<stage>_timeout` o `<stage>_order_undelivered`. Una traducción que caduca solo hace fallar sus pistas. | Fin |
| E7 | 7 | El texto no cabe en un `translate_content` de `EVENT_MAX_BYTES`. | Hace fallar las pistas traducidas con `translation_content_too_large` y guarda igualmente la original. | Paso 9 |
| E8 | 8 | Un idioma falla, o la traducción no lo nombra nunca. | Hace fallar solo esa pista (`translation_<code>`, `translation_not_reported`). | Paso 9 |
| E9 | 9 | Un guardado agota sus intentos, el subtítulo es demasiado grande o el archivo ya no existe. | Hace fallar la pista (`publication_<cause>`), o todo el subtitulado si el archivo ya no existe. | Paso 10 |
| E10 | 10 | No se guardó ni conservó ninguna pista. | Falla con el motivo de su pista más fuerte. | Fin |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-006 | El permiso de lectura se crea justo antes de que la transcripción lo necesite, por `MEDIA_GRANT_SECONDS`, y se renueva hasta `MEDIA_GRANT_RENEWALS` veces. |
| RN-007 | Todo subtitulado se envía enseguida; los servicios de transcripción y traducción llevan las colas. |
| RN-008 | Un resultado que llega en partes se une en orden y se comprueba con su huella antes de usarlo. |
| RN-009 | El idioma del habla recibe la pista original; cada otro idioma de destino, una pista traducida; un medio sin habla se completa sin pistas. |
| RN-010 | Cada pista se guarda con su propio trabajo, con el nombre de `CAPTION_KEY_TEMPLATE` y `CAPTION_LABEL_TEMPLATE`, en WebVTT; un idioma que no se puede traducir solo hace fallar su pista. |
| RN-011 | Una pista se escribe solo si ningún subtítulo tiene su clave, o si el que hay lo generó el servicio y no ha cambiado; un subtítulo de una persona nunca se sustituye. |
| RN-012 | Un subtitulado termina `completed` con al menos un idioma guardado o conservado, `failed` con ninguno, nunca mientras uno está retenido. Dos idiomas que terminan a la vez lo cierran una sola vez. |
| RN-026 | Cada idioma tiene un uuid derivado del subtitulado y del idioma. |
| RN-027 | Cada paso de un idioma queda en su historial y se avisa con `caption_published`, `caption_failed` o `caption_canceled`. |
| RN-029 | El texto del original se conserva mientras un idioma está fallido. |
| RN-031 | Las opciones de transcripción que pidió una revisión se envían con cada transcripción posterior. |
| RN-015 | Cada mensaje se aplica una vez, y cualquier orden de llegada lleva al mismo estado. |
| RN-019 | Otro servicio ocupado hace esperar a un trabajo sin gastar intento; un recurso que falta falla con `<service>_not_found` y otro rechazo con `<service>_rejected`. |
| RN-020 | Lo que informan la transcripción o una traducción se guarda, y las pistas afectadas se retienen. |
| RN-021 | Con algunas pistas retenidas y las demás terminadas, el subtitulado espera en `needs_review` sin plazo ni permisos de lectura. |
| RN-025 | Un resultado sin `review` significa que no hay nada que comprobar; una transcripción en la que se dejaron fuera todas las palabras se retiene, no se toma por silencio. |

## Requisitos especiales

| Requisito | Cómo condiciona este caso de uso |
| --- | --- |
| RNF-001 Seguridad del trabajo de las personas | Cada guardado depende del subtítulo que hay en la clave; probado por la API y por el bus. |
| RNF-002 Fiabilidad | Cada paso es un trabajo que se toma con un arrendamiento y se reintenta con esperas crecientes. Cada cambio de estado es una actualización condicional sobre una fila bloqueada. |
| RNF-003 Contención | Por el bus, el medio solo se da cuando el servicio de transcripción lo pide. Todo permiso se revoca cuando el subtitulado termina o espera una revisión. |
| RNF-004 Mínima exposición de los medios | El servicio nunca lee los medios; la dirección puede viajar sellada. |
| RNF-005 Flexibilidad de despliegue | Cada paso funciona por el bus, por las API o por ambos. |
| RNF-010 Seguridad de los subtítulos publicados | Una pista retenida no se encola para guardarse hasta que una revisión la aprueba. |

## Puntos de extensión

| Punto | Dónde | Qué |
| --- | --- | --- |
| Retenido para revisión | Paso 10, flujo alternativo A14 | [Revisar un subtitulado](../reviewCaptioning/README.md) extiende este caso de uso cuando hay pistas retenidas. |
| Volver a empezar | Paso 1 | Una retranscripción de [Revisar un subtitulado](../reviewCaptioning/README.md) vuelve a empezar este caso de uso con el mismo subtitulado. |

## Escenarios

| ID | Camino | Resultado esperado | Cubierto por |
| --- | --- | --- | --- |
| S1 | Flujo principal por el bus | Todas las pistas guardadas, `completed`. | `tests/integration/captionings.spec.ts:84` |
| S2 | Flujo principal solo por las API | Todas las pistas guardadas sin un solo mensaje en el bus. | `tests/integration/api-transport.spec.ts:37` |
| S3 | Flujo principal con el medio bajo demanda | La transcripción se envía enseguida; solo se da un permiso corto cuando se pide. | `tests/integration/media-on-demand.spec.ts:52` |
| S4 | A1 | Espera a un archivo cuyo contenido no ha llegado y empieza cuando está disponible. | `tests/integration/file-lifecycle.spec.ts:75` |
| S5 | A2 | Sin transcripción; traduce a partir del subtítulo de la persona. | `tests/integration/manual-captions.spec.ts:80` |
| S6 | A3 | Pide ese subtítulo cuando se conoce el idioma, y traduce a partir de él. | `tests/integration/manual-captions.spec.ts:129` |
| S7 | A4 | Un permiso nuevo, un número limitado de veces. | `tests/integration/captionings.spec.ts:177` |
| S8 | A7 | `completed` sin pistas. | `tests/integration/captionings.spec.ts:196` |
| S9 | A9, A14 | Todas las pistas retenidas, `needs_review`. | `tests/integration/review.spec.ts:108` |
| S10 | A11, A14 | Solo esa traducción retenida. | `tests/integration/review.spec.ts:144` |
| S11 | A12 | Completa con lo hecho y nombra cada idioma que falló. | `tests/integration/remote-outcomes-events.spec.ts:125` |
| S12 | A13 | Se conserva un subtítulo de una persona y se sustituye uno generado. | `tests/integration/captionings.spec.ts:126` |
| S13 | Eventos de la traducción en cualquier orden | El mismo final. | `tests/integration/captionings.spec.ts:149` |
| S14 | A6, E6 | La orden se reenvía una vez, después `transcription_timeout`. | `tests/integration/captioning-lifecycle.spec.ts:118` |
| S15 | E1 | Fallan los subtitulados de un archivo que falla o caduca. | `tests/integration/file-lifecycle.spec.ts:94` |
| S16 | E2 | Falla cuando el servicio de transcripción lo rechaza. | `tests/integration/api-transport.spec.ts:54`, `:62` |
| S17 | E7 | Fallan las pistas traducidas; la original se guarda. | `tests/integration/order-size-translation.spec.ts:52` |
| S18 | E9 | Una pista falla cuando su publicación agota los intentos, y el subtitulado se cierra. | `tests/integration/worker.spec.ts:62` |
| S19 | E10 | Falla con el motivo de su pista más fuerte. | `tests/integration/captioning-lifecycle.spec.ts:301` |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)

![Especificación: traducción, publicación y revisión](./specification-publication.svg)
