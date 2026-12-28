---
id: UC-008
name: createKeys
title: Crear claves
status: draft
origin: code
sourceOfTruth: code
---

# UC-008 Crear claves — realización de análisis

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/createKeys/README.md) | **Análisis** | [Diseño](../../../design/use-cases/createKeys/README.md) | [Implementación](../../../implementation/use-cases/createKeys/README.md) | [Pruebas](../../../implementation/use-cases/createKeys/README.md#pruebas) |

Requisitos: [README](../../../requirements/use-cases/createKeys/README.md)

## Clases participantes

| Clase | Estereotipo | Responsabilidad |
| --- | --- | --- |
| CreateKeysCommand | boundary | Lee los argumentos e imprime. |
| CreateKeysController | control | Crea secretos y pares de claves. |
| Credential, MessageKeys | entity | La entrada de la clave de servicio y las claves de los mensajes: lo que se imprime. El comando no guarda ninguna. |

## Colaboración

![Colaboración](./collaboration.svg)

## Notas

De una clave de servicio solo se guarda el hash. Una clave perdida no se recupera: se crea otra y se quita la entrada antigua.
