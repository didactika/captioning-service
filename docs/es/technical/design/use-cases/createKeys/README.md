---
id: UC-008
name: createKeys
title: Crear claves
status: draft
origin: code
sourceOfTruth: code
---

# UC-008 Crear claves — realización de diseño

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/createKeys/README.md) | [Análisis](../../../analysis/use-cases/createKeys/README.md) | **Diseño** | [Implementación](../../../implementation/use-cases/createKeys/README.md) | [Pruebas](../../../implementation/use-cases/createKeys/README.md#pruebas) |

Análisis: [README](../../../analysis/use-cases/createKeys/README.md)

## Elementos

| Elemento de diseño | Tipo | Destino en el código |
| --- | --- | --- |
| `main.keys` | comando | `src/main.keys.ts` |
| Formato de la clave de servicio | seguridad | `src/modules/auth/service-key.format.ts` |
| `MessageKeys` | seguridad | `src/modules/events/security/message-keys.ts` |

## Secuencia

![Secuencia](./sequence.svg)

## Contratos

| Operación | Entrada | Salida | Errores |
| --- | --- | --- | --- |
| `keys --id --scopes [--expires]` | id, permisos, caducidad | clave y entrada del fichero | id no válido, permiso desconocido, fecha no válida |
| `keys --event-keys --namespace [--types]` | namespace, tipos de mensaje | claves de firma y cifrado, entradas para otros servicios | falta el namespace, ningún tipo en `--types` |

## Datos que toca

| Tabla o entidad | Operación |
| --- | --- |
| ninguna | el comando no toca la base de datos |
