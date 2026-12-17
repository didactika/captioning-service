---
id: IMP
status: draft
origin: code
sourceOfTruth: code
---

# Implementación

Esta carpeta une el modelo con el código. El [mapa del código](./code-map.md) enumera cada elemento del modelo y dónde vive; cada caso de uso tiene una ficha con su código y sus pruebas. Las rutas empiezan en la raíz del repositorio: `src/` para el servicio y `tests/` para las pruebas.

| ID | Caso de uso | Ficha |
| --- | --- | --- |
| UC-001 | Subtitular por sí solo un medio nuevo | [implementación](./use-cases/captionNewMedium/README.md) |
| UC-002 | Pedir un subtitulado | [implementación](./use-cases/requestCaptioning/README.md) |
| UC-003 | Pedir un subtitulado por el bus | [implementación](./use-cases/orderCaptioning/README.md) |
| UC-004 | Subtitular un archivo | [implementación](./use-cases/captionFile/README.md) |
| UC-005 | Seguir los subtitulados | [implementación](./use-cases/followCaptioning/README.md) |
| UC-006 | Cancelar un subtitulado | [implementación](./use-cases/cancelCaptioning/README.md) |
| UC-007 | Operar el servicio | [implementación](./use-cases/operateService/README.md) |
| UC-008 | Crear claves | [implementación](./use-cases/createKeys/README.md) |
| UC-009 | Revisar un subtitulado | [implementación](./use-cases/reviewCaptioning/README.md) |
| UC-010 | Reintentar un idioma | [implementación](./use-cases/retryLanguage/README.md) |
