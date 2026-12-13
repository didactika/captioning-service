---
id: UC-008
name: createKeys
title: Crear claves
actor: Operator
package: Operations
status: draft
origin: code
sourceOfTruth: code
requirement: RF-013
includes: 
extends: 
---

# UC-008 Crear claves

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | **Requisitos** | [Análisis](../../../analysis/use-cases/createKeys/README.md) | [Diseño](../../../design/use-cases/createKeys/README.md) | [Implementación](../../../implementation/use-cases/createKeys/README.md) | [Pruebas](../../../implementation/use-cases/createKeys/README.md#pruebas) |

## Información del caso de uso

| Campo | Valor |
| --- | --- |
| Actor | Operator |
| Paquete | Operations |
| Objetivo | Dar a un cliente una clave de servicio, o dar al servicio las claves que firman y sellan sus mensajes. |
| Tipo | Principal, de apoyo |
| Nivel | Objetivo de usuario |
| Requisito | RF-013 |
| Entidades del dominio | Service key, Message keys |

## Contexto

La API acepta claves de servicio de un fichero, y los mensajes se pueden firmar y llevar campos sellados. El comando `keys` de la imagen crea los dos tipos de claves, las imprime y termina.

## Precondiciones

- El operador puede ejecutar la imagen del servicio.

## Postcondiciones

- Éxito: El operador tiene la clave y la línea que añadir a `AUTH_KEYS_FILE`, o las claves de los mensajes y las entradas para los demás servicios.
- Fallo: El comando dice qué está mal y no crea nada.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 | Ejecuta `keys --id <id> --scopes <scopes> [--expires <fecha>]`. | Crea un secreto, su hash Argon2id y la entrada del fichero de claves. |
| 2 |  | Imprime la clave, para entregarla al cliente una sola vez, y la entrada. |
| 3 | Ejecuta `keys --event-keys --namespace <namespace> [--types a,b]`. | Crea un par de firma Ed25519 y un par de cifrado X25519 e imprime las entradas que necesitan los demás servicios. |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 1 | Falta o es incorrecto el id, un permiso, la fecha o el namespace. | Imprime el error; no se crea nada. | Fin |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-018 | Una clave quitada de `AUTH_KEYS_FILE` deja de aceptarse sin reiniciar, en un plazo de `AUTH_KEYS_RELOAD_SECONDS`. |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
