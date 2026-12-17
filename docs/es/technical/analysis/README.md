---
id: ANA
status: draft
origin: code
sourceOfTruth: code
---

# Análisis

## Clases de análisis

![Clases de análisis](./class-diagram.svg)

Estereotipos: `<<boundary>>` interfaz, `<<control>>` coordinación, `<<entity>>` información del dominio.

| Clase | Estereotipo | Responsabilidad |
| --- | --- | --- |
| Captionings API, Operations API | boundary | Las rutas HTTP con las que trabajan solicitantes, revisores y operadores. |
| Order consumer, Event relay | boundary | Toman del bus las órdenes y los eventos de los demás servicios, y envían los eventos y las órdenes del servicio. |
| Worker | boundary | Toma los trabajos de la cola y entrega cada uno a su ejecutor. |
| File manager, Transcription service, Translation service | boundary | Los servicios que guardan los archivos y hacen cada paso. |
| keys command | boundary | Crea claves y las imprime. |
| Captioning intake | control | Decide si un archivo se subtitula, aplica límites e idempotencia y guarda el subtitulado con su inicio. |
| Captioning reader | control | Muestra un subtitulado o una página de subtitulados a quien puede verlos. |
| Captioning ledger | control | El único sitio que cambia el estado de un subtitulado, retiene las pistas que debe comprobar una revisión, toma las decisiones de una revisión, lo cierra, lo hace fallar y avisa a los demás servicios. |
| Inbound | control | Recoge lo que dicen los demás servicios, por eventos o consultas, sin llamar a la red. |
| Message guard | control | Comprueba firmas y abre campos sellados. |
| Dispatcher | control | Envía trabajo a transcripción y traducción por el bus, la API o ambos. |
| Start runner, Ready runners, Track publication runner | control | Llevan un subtitulado desde su permiso hasta sus pistas guardadas; los ready runners convierten lo que los demás servicios informan para revisión en entradas de revisión. |
| Captioning sweeper | control | Mueve todo subtitulado que pasó su plazo, salvo uno en `needs_review`. |
| Event outbox | control | Guarda cada evento u orden en la transacción de su cambio. |
| Operations reader, Retention runner | control | Calculan las cifras del servicio y borran lo que superó su retención. |
| Captioning, Track, Result part, Review entry, Job, Message | entity | La información guardada. |

## Realizaciones de los casos de uso

| ID | Caso de uso | Colaboración |
| --- | --- | --- |
| UC-001 | [Subtitular por sí solo un medio nuevo](./use-cases/captionNewMedium/README.md) | [colaboración](./use-cases/captionNewMedium/collaboration.svg) |
| UC-002 | [Pedir un subtitulado](./use-cases/requestCaptioning/README.md) | [colaboración](./use-cases/requestCaptioning/collaboration.svg) |
| UC-003 | [Pedir un subtitulado por el bus](./use-cases/orderCaptioning/README.md) | [colaboración](./use-cases/orderCaptioning/collaboration.svg) |
| UC-004 | [Subtitular un archivo](./use-cases/captionFile/README.md) | [colaboración](./use-cases/captionFile/collaboration.svg) |
| UC-005 | [Seguir los subtitulados](./use-cases/followCaptioning/README.md) | [colaboración](./use-cases/followCaptioning/collaboration.svg) |
| UC-006 | [Cancelar un subtitulado](./use-cases/cancelCaptioning/README.md) | [colaboración](./use-cases/cancelCaptioning/collaboration.svg) |
| UC-007 | [Operar el servicio](./use-cases/operateService/README.md) | [colaboración](./use-cases/operateService/collaboration.svg) |
| UC-008 | [Crear claves](./use-cases/createKeys/README.md) | [colaboración](./use-cases/createKeys/collaboration.svg) |
| UC-009 | [Revisar un subtitulado](./use-cases/reviewCaptioning/README.md) | [colaboración](./use-cases/reviewCaptioning/collaboration.svg) |
| UC-010 | [Reintentar un idioma](./use-cases/retryLanguage/README.md) | [colaboración](./use-cases/retryLanguage/collaboration.svg) |
