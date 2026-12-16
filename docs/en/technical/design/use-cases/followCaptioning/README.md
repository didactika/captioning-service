---
id: UC-005
name: followCaptioning
title: Follow captionings
status: draft
origin: code
sourceOfTruth: code
---

# UC-005 Follow captionings — design realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/followCaptioning/README.md) | [Analysis](../../../analysis/use-cases/followCaptioning/README.md) | **Design** | [Implementation](../../../implementation/use-cases/followCaptioning/README.md) | [Tests](../../../implementation/use-cases/followCaptioning/README.md#tests) |

Analysis: [README](../../../analysis/use-cases/followCaptioning/README.md)

## Elements

| Design element | Kind | Code target |
| --- | --- | --- |
| `CaptioningsController.get`, `list` | HTTP route | `src/modules/captionings/captionings.controller.ts` |
| `CaptioningsService.get`, `list` | service | `src/modules/captionings/captionings.service.ts` |
| `CaptioningViews` | view | `src/modules/captionings/captioning.views.ts` |

## Sequence

![Sequence](./sequence.svg)

## Contracts

| Operation | Input | Output | Errors |
| --- | --- | --- | --- |
| `GET /v1/captionings/{uuid}` | uuid | `200` the captioning with tracks, history, requests sent, deadline and `review` | `401`, `403`, `404`, `429` |
| `GET /v1/captionings` | `status` (`needs_review` too), `reference`, `file_uuid`, `page`, `limit`, `cursor` | `200` HAL: `data`, `pagination`, `_links` | `400`, `401`, `403`, `429` |

## Data touched

| Table or entity | Operation |
| --- | --- |
| `captioning.captioning`, `track` | read |
