---
id: UC-005
name: followCaptioning
title: Follow captionings
status: draft
origin: code
sourceOfTruth: code
---

# UC-005 Follow captionings — implementation

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/followCaptioning/README.md) | [Analysis](../../../analysis/use-cases/followCaptioning/README.md) | [Design](../../../design/use-cases/followCaptioning/README.md) | **Implementation** | [Tests](../../../implementation/use-cases/followCaptioning/README.md#tests) |

Design: [README](../../../design/use-cases/followCaptioning/README.md)

## Code

| Element | Kind | Location | Verified |
| --- | --- | --- | --- |
| `CaptioningsController.get`, `list` | controller | `src/modules/captionings/captionings.controller.ts:66`, `:53` | yes |
| `CaptioningsService.get`, `list` | service | `src/modules/captionings/captionings.service.ts:324`, `:340` | yes |
| `CaptioningViews` | view | `src/modules/captionings/captioning.views.ts:10` | yes |

## Tests

| Test | Covers | Location |
| --- | --- | --- |
| asks for a captioning through the API, lists it and cancels it | main flow | `tests/integration/captionings.spec.ts:260` |
| writes and reads cursors and refuses foreign ones | A2 | `tests/unit/shared.spec.ts:63` |
| has every route of the service and no route the service lacks | contract | `tests/contract/openapi.spec.ts:110` |
