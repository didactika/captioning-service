---
id: UC-003
name: orderCaptioning
title: Pedir un subtitulado por el bus
status: draft
origin: code
sourceOfTruth: code
---

# UC-003 Pedir un subtitulado por el bus — realización de análisis

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/orderCaptioning/README.md) | **Análisis** | [Diseño](../../../design/use-cases/orderCaptioning/README.md) | [Implementación](../../../implementation/use-cases/orderCaptioning/README.md) | [Pruebas](../../../implementation/use-cases/orderCaptioning/README.md#pruebas) |

Requisitos: [README](../../../requirements/use-cases/orderCaptioning/README.md)

## Clases participantes

| Clase | Estereotipo | Responsabilidad |
| --- | --- | --- |
| Consumidor de órdenes | boundary | Toma las órdenes y los eventos de los demás servicios. |
| Guardián de mensajes | control | Comprueba firmas y abre campos sellados. |
| CaptioningController | control | Guarda el subtitulado, o lo hace fallar. |
| Bandeja de salida de eventos, Emisor de eventos | control | Guardan cada evento con su cambio y lo envían después. |
| Captioning, Message | entity | El subtitulado y los mensajes. |

## Colaboración

![Colaboración](./collaboration.svg)

## Notas

El servicio también pide trabajo él mismo: envía órdenes al gestor de archivos y a los servicios de transcripción y traducción por la misma bandeja de salida.
