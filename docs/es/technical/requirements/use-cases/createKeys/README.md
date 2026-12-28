---
id: UC-008
name: createKeys
title: Crear claves
actor: Operator
package: Operations
status: draft
origin: code
sourceOfTruth: code
entryPoints: main.keys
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
| Actor | Operador |
| Actores secundarios | El cliente que recibe la clave; los demás servicios que confían en las claves de los mensajes |
| Paquete | Operaciones |
| Objetivo | Dar a un cliente una clave de servicio, o dar al servicio las claves que firman y sellan sus mensajes. |
| Tipo | Principal, de soporte |
| Nivel | Objetivo de usuario |
| Disparador | El operador ejecuta el comando `keys` de la imagen. |
| Requisito | RF-013 |
| Entidades del dominio | Credencial, Claves de mensajes |

## Contexto

La API acepta claves de servicio de un archivo (`AUTH_KEYS_FILE`), y los mensajes pueden ir firmados y llevar campos sellados. El comando `keys` de la imagen crea los dos tipos de claves, los imprime y termina. No escribe nada en ningún sitio: el operador decide adónde va cada parte.

## Partes interesadas e intereses

| Parte interesada | Interés |
| --- | --- |
| Operador | Crear una clave sin base de datos y sin reiniciar la API. |
| Cliente | Recibir su secreto una sola vez, con solo los permisos que necesita. Un revisor recibe `captionings:review` sin `captionings:write`. |
| Otros servicios | Recibir las claves públicas que necesitan para comprobar lo que firma este servicio y para sellar lo que le envían. |

## Precondiciones

- El operador puede ejecutar la imagen del servicio.

## Postcondiciones

- Éxito: El operador tiene la clave y la línea que añadir a `AUTH_KEYS_FILE`, o las claves de los mensajes y las entradas para los demás servicios.
- Fallo: El comando dice qué está mal y no crea nada.
- Garantía mínima: De una clave de servicio solo se escribe en un archivo su huella Argon2id.

## Flujo principal

| Paso | Actor | Sistema |
| --- | --- | --- |
| 1 | Ejecuta `keys --id <id> --scopes <scopes> [--expires <date>]`. | Comprueba el id, cada permiso (`captionings:read`, `captionings:write`, `captionings:read_all`, `captionings:review`, `operations:read`) y la fecha. |
| 2 |  | Crea un secreto y su huella Argon2id. |
| 3 |  | Imprime la clave, para entregarla una vez al cliente, y la entrada de `AUTH_KEYS_FILE`. |
| 4 | Añade la entrada al archivo de claves. | La API la toma en `AUTH_KEYS_RELOAD_SECONDS`, sin reiniciar. |

## Flujos alternativos

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| A1 | 1 | El operador ejecuta `keys --event-keys --namespace <namespace> [--types a,b]`. | Crea un par de firma Ed25519 y un par de cifrado X25519. Imprime las claves privadas y las entradas que los demás servicios añaden a `EVENT_TRUSTED_KEYS_FILE` y `EVENT_RECIPIENT_KEYS_FILE`. `--types` lista cada tipo que puede firmar la clave. | Fin |
| A2 | 4 | El operador quita una entrada. | La clave deja de aceptarse en `AUTH_KEYS_RELOAD_SECONDS`, sin reiniciar. | Fin |

## Flujos de excepción

| ID | Empieza en el paso | Condición | Comportamiento | Termina |
| --- | --- | --- | --- | --- |
| E1 | 1 | Falta o es incorrecto el id, un permiso, la fecha, el namespace o los tipos. | Imprime el error; no se crea nada. | Fin |
| E2 | 4 | El archivo de claves tiene una entrada que no es una clave, o hay una comprobación activa sin sus claves. | El proceso se niega a arrancar y dice por qué. | Fin |

## Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-017 | Con la comprobación de firmas activa, se rechaza un mensaje sin firmar, alterado o ajeno. |
| RN-018 | Una clave quitada de `AUTH_KEYS_FILE` deja de aceptarse sin reiniciar. |

## Requisitos especiales

| Requisito | Cómo condiciona este caso de uso |
| --- | --- |
| RNF-006 Seguridad | Los secretos se muestran una vez y solo se guardan sus huellas; los permisos se comprueban contra la lista que conoce la API. |
| RNF-008 Operabilidad | Un archivo de claves incorrecto detiene el proceso al arrancar con el problema listado. |

## Puntos de extensión

Ninguno.

## Escenarios

| ID | Camino | Resultado esperado | Cubierto por |
| --- | --- | --- | --- |
| S1 | Flujo principal | Solo se leen claves bien formadas; una clave válida se acepta con sus permisos y una cambiada se rechaza. | `tests/unit/auth.spec.ts:25`, `:31` |
| S2 | A2 | Una clave quitada del archivo deja de aceptarse sin reiniciar. | `tests/unit/auth.spec.ts:46` |
| S3 | E2 | Una comprobación sin sus claves, o un archivo de claves que no es una clave, se rechaza al arrancar. | `tests/unit/message-security.spec.ts:96` |

## Especificación

Fuente de verdad del comportamiento: [specification.puml](./specification.puml)

![Especificación](./specification.svg)
