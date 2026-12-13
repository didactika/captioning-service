---
title: Documentación técnica
summary: Índice de la documentación de diseño del servicio, para qué sirve, qué hace, cómo está construido y dónde vive cada requisito en el código, organizado según las disciplinas del Proceso Unificado de Rational.
order: 10
---

# Documentación técnica

Esta parte de la documentación es para quien mantiene o amplía el servicio. Sigue las disciplinas del Proceso Unificado de Rational, una forma de organizar la documentación de un sistema según lo que debe hacer (requisitos), cómo está construido (diseño) y dónde vive cada requisito en el código (implementación).

Las demás secciones explican cómo usar y operar el servicio. Esta explica cómo está hecho.

## Requisitos

| Documento | Qué responde |
|---|---|
| [Visión](./requirements/vision.md) | Qué problema resuelve el servicio, para quién y qué deja fuera |
| [Casos de uso](./requirements/use-cases.md) | Quién lo usa y para qué, con las reglas que rigen cada caso |

## Diseño

| Documento | Qué responde |
|---|---|
| [Arquitectura](./design/architecture.md) | Los procesos, los módulos, las dependencias de los otros servicios, la vida de un subtitulado y lo que ocurre cuando falla una parte |
| [Datos](./design/data.md) | Los esquemas y las tablas, qué guarda cada una y durante cuánto tiempo |

## Implementación

| Documento | Qué responde |
|---|---|
| [Trazabilidad](./implementation/traceability.md) | De cada requisito al código y a las pruebas que lo cubren |

## Convenciones

- Los diagramas están escritos en PlantUML. Cada uno es un archivo `.puml` junto a la página que lo muestra.
- Los casos de uso se numeran de `UC-1` a `UC-7`, y las reglas que los rigen de `BR-1` a `BR-14`. Los mismos identificadores se usan en todos los documentos de esta parte.
- Los nombres de archivo se indican desde `src/` para el código y desde `tests/` para las pruebas.
