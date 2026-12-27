---
id: UC-008
name: createKeys
title: Crear claves
status: draft
origin: code
sourceOfTruth: code
---

# UC-008 Crear claves — implementación

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/createKeys/README.md) | [Análisis](../../../analysis/use-cases/createKeys/README.md) | [Diseño](../../../design/use-cases/createKeys/README.md) | **Implementación** | [Pruebas](../../../implementation/use-cases/createKeys/README.md#pruebas) |

Diseño: [README](../../../design/use-cases/createKeys/README.md)

## Código

| Elemento | Tipo | Ubicación | Verificado |
| --- | --- | --- | --- |
| `main.keys` | comando | `src/main.keys.ts` | sí |
| Formato de la clave de servicio | seguridad | `src/modules/auth/service-key.format.ts:8` | sí |
| `MessageKeys` | seguridad | `src/modules/events/security/message-keys.ts:16` | sí |
| `ServiceKeyStore` | seguridad | `src/modules/auth/service-key.store.ts:35` | sí |

## Pruebas

| Prueba | Cubre | Ubicación |
| --- | --- | --- |
| reads only well-formed keys | flujo principal | `tests/unit/auth.spec.ts:25` |
| accepts a valid key with its scopes, and refuses a changed one | flujo principal | `tests/unit/auth.spec.ts:31` |
| stops accepting a key removed from the file, without restarting | RN-018 | `tests/unit/auth.spec.ts:46` |
| refuses at start a check without its keys and a key file that is not a key | A1 | `tests/unit/message-security.spec.ts:96` |
| prints a key that the printed entry identifies with its id and scopes, and no changed secret | flujo principal | `tests/unit/keys-command.spec.ts:82` |
| prints keys and entries with which a signed and sealed message passes | flujo principal | `tests/unit/keys-command.spec.ts:154` |
