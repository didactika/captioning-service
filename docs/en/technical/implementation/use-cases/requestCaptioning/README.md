---
id: UC-002
name: requestCaptioning
title: Ask for a captioning
status: draft
origin: code
sourceOfTruth: code
---

# UC-002 Ask for a captioning — implementation

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/requestCaptioning/README.md) | [Analysis](../../../analysis/use-cases/requestCaptioning/README.md) | [Design](../../../design/use-cases/requestCaptioning/README.md) | **Implementation** | [Tests](../../../implementation/use-cases/requestCaptioning/README.md#tests) |

Design: [README](../../../design/use-cases/requestCaptioning/README.md)

## Code

| Element | Kind | Location | Verified |
| --- | --- | --- | --- |
| `CaptioningsController.create` | controller | `src/modules/captionings/captionings.controller.ts:29` | yes |
| `CaptioningsService.submit` | service | `src/modules/captionings/captionings.service.ts:71` | yes |
| `CaptioningBodySchema` | schema | `src/modules/captionings/captioning.schemas.ts` | yes |
| `AuthGuard` | security | `src/modules/auth/auth.guard.ts:25` | yes |
| `CredentialFirst` | security | `src/modules/auth/credential-first.ts:17` | yes |

## Tests

| Test | Covers | Location |
| --- | --- | --- |
| asks for a captioning through the API, lists it and cancels it | main flow | `tests/integration/captionings.spec.ts:258` |
| refuses a request without force through the API, and takes it with force | RN-005 | `tests/integration/existing-captions.spec.ts:47` |
| refuses a second captioning of a file in progress, and an order with too many languages | RN-003, RN-004 | `tests/integration/existing-captions.spec.ts:90` |
| answers every operation as the contract describes | contract | `tests/contract/openapi.spec.ts:40` |
| the HTTP API at its limits | credential before body, 413, 415, NUL, nil uuid, cursors, page and limit | `tests/integration/api-hardening.spec.ts:13` |
