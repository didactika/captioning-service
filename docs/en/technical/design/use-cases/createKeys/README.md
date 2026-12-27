---
id: UC-008
name: createKeys
title: Create keys
status: draft
origin: code
sourceOfTruth: code
---

# UC-008 Create keys — design realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/createKeys/README.md) | [Analysis](../../../analysis/use-cases/createKeys/README.md) | **Design** | [Implementation](../../../implementation/use-cases/createKeys/README.md) | [Tests](../../../implementation/use-cases/createKeys/README.md#tests) |

Analysis: [README](../../../analysis/use-cases/createKeys/README.md)

## Elements

| Design element | Kind | Code target |
| --- | --- | --- |
| `main.keys` | command | `src/main.keys.ts` |
| Service key format | security | `src/modules/auth/service-key.format.ts` |
| `MessageKeys` | security | `src/modules/events/security/message-keys.ts` |

## Sequence

![Sequence](./sequence.svg)

## Contracts

| Operation | Input | Output | Errors |
| --- | --- | --- | --- |
| `keys --id --scopes [--expires]` | id, scopes, expiry | key and file entry | invalid id, unknown scope, invalid date |
| `keys --event-keys --namespace [--types]` | namespace, message types | signing and encryption keys, entries for other services | missing namespace, no type in `--types` |

## Data touched

| Table or entity | Operation |
| --- | --- |
| none | the command touches no database |
