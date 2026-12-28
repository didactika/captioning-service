---
id: ACT
status: draft
origin: code
sourceOfTruth: code
---

# Actores

| Actor | Tipo | Objetivo | Casos de uso relacionados |
| --- | --- | --- | --- |
| Solicitante | Principal | Subtitular un archivo cuando hace falta por HTTP, seguirlo a él y a cada uno de sus idiomas, reintentar un idioma fallido y cancelarlo. Una aplicación o una persona con una clave de servicio o un token, con los permisos `captionings:write` y `captionings:read` (`captionings:read_all` para ver todos los subtitulados). | [UC-002](./use-cases/requestCaptioning/README.md), [UC-005](./use-cases/followCaptioning/README.md), [UC-006](./use-cases/cancelCaptioning/README.md), [UC-010](./use-cases/retryLanguage/README.md) |
| Servicio que ordena | Principal | Subtitular un archivo por el bus de mensajes: enviar `caption_file` o `cancel_captioning` y escuchar los eventos. | [UC-003](./use-cases/orderCaptioning/README.md), [UC-006](./use-cases/cancelCaptioning/README.md) |
| Gestor de archivos | Principal y secundario | Anuncia los archivos nuevos y borrados, da permisos de lectura del audio y guarda los subtítulos. | [UC-001](./use-cases/captionNewMedium/README.md), [UC-004](./use-cases/captionFile/README.md), [UC-006](./use-cases/cancelCaptioning/README.md) |
| Servicio de transcripción | Secundario | Convierte el audio en una transcripción con su idioma. | [UC-004](./use-cases/captionFile/README.md) |
| Servicio de traducción | Secundario | Traduce los segmentos de la transcripción a cada idioma de destino, y de nuevo un idioma cuando se reintenta. | [UC-004](./use-cases/captionFile/README.md), [UC-010](./use-cases/retryLanguage/README.md) |
| Revisor | Principal | Decidir sobre un subtitulado cuya transcripción o traducción informó de tramos que comprobar, tras leer el texto retenido: aprobarlo, devolverlo a la transcripción (en modo limpio o con regiones más cortas cuando vuelve un bucle) o rechazarlo. Una persona, a través de una aplicación, con una clave de servicio o un token con `captionings:review` (y `captionings:read_all` para listar los subtitulados de todos los solicitantes). | [UC-005](./use-cases/followCaptioning/README.md), [UC-009](./use-cases/reviewCaptioning/README.md) |
| Operador | Principal | Operar el servicio: elegir los transportes y los límites, crear claves y vigilar la salud, la cola y los avisos. Tiene `operations:read` y ejecuta las imágenes. | [UC-007](./use-cases/operateService/README.md), [UC-008](./use-cases/createKeys/README.md) |
