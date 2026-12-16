---
id: UC-002
name: requestCaptioning
title: Pedir un subtitulado
status: draft
origin: code
sourceOfTruth: code
---

# UC-002 Pedir un subtitulado — implementación

| Resumen | Requisitos | Análisis | Diseño | Implementación | Pruebas |
| --- | --- | --- | --- | --- | --- |
| [Casos de uso](../../../requirements/use-case-overview.svg) | [Requisitos](../../../requirements/use-cases/requestCaptioning/README.md) | [Análisis](../../../analysis/use-cases/requestCaptioning/README.md) | [Diseño](../../../design/use-cases/requestCaptioning/README.md) | **Implementación** | [Pruebas](../../../implementation/use-cases/requestCaptioning/README.md#pruebas) |

Diseño: [README](../../../design/use-cases/requestCaptioning/README.md)

## Código

| Elemento | Tipo | Ubicación | Verificado |
| --- | --- | --- | --- |
| `CaptioningsController.create` | controlador | `src/modules/captionings/captionings.controller.ts:29` | sí |
| `CaptioningsService.submit` | servicio | `src/modules/captionings/captionings.service.ts:71` | sí |
| `CaptioningBodySchema` | esquema | `src/modules/captionings/captioning.schemas.ts` | sí |
| `AuthGuard` | seguridad | `src/modules/auth/auth.guard.ts:25` | sí |
| `CredentialFirst` | seguridad | `src/modules/auth/credential-first.ts:17` | sí |

## Pruebas

| Prueba | Cubre | Ubicación |
| --- | --- | --- |
| asks for a captioning through the API, lists it and cancels it | flujo principal | `tests/integration/captionings.spec.ts:258` |
| refuses a request without force through the API, and takes it with force | RN-005 | `tests/integration/existing-captions.spec.ts:47` |
| refuses a second captioning of a file in progress, and an order with too many languages | RN-003, RN-004 | `tests/integration/existing-captions.spec.ts:90` |
| answers every operation as the contract describes | contrato | `tests/contract/openapi.spec.ts:40` |
| the HTTP API at its limits | credencial antes del cuerpo, 413, 415, NUL, uuid nulo, cursores, page y limit | `tests/integration/api-hardening.spec.ts:13` |
