---
id: UC-008
name: createKeys
title: Create keys
status: draft
origin: code
sourceOfTruth: code
---

# UC-008 Create keys — implementation

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/createKeys/README.md) | [Analysis](../../../analysis/use-cases/createKeys/README.md) | [Design](../../../design/use-cases/createKeys/README.md) | **Implementation** | [Tests](../../../implementation/use-cases/createKeys/README.md#tests) |

Design: [README](../../../design/use-cases/createKeys/README.md)

## Code

| Element | Kind | Location | Verified |
| --- | --- | --- | --- |
| `main.keys` | command | `src/main.keys.ts` | yes |
| Service key format | security | `src/modules/auth/service-key.format.ts:8` | yes |
| `MessageKeys` | security | `src/modules/events/security/message-keys.ts:16` | yes |
| `ServiceKeyStore` | security | `src/modules/auth/service-key.store.ts:35` | yes |

## Tests

| Test | Covers | Location |
| --- | --- | --- |
| reads only well-formed keys | main flow | `tests/unit/auth.spec.ts:25` |
| accepts a valid key with its scopes, and refuses a changed one | main flow | `tests/unit/auth.spec.ts:31` |
| stops accepting a key removed from the file, without restarting | RN-018 | `tests/unit/auth.spec.ts:46` |
| refuses at start a check without its keys and a key file that is not a key | A1 | `tests/unit/message-security.spec.ts:96` |
| prints a key that the printed entry identifies with its id and scopes, and no changed secret | main flow | `tests/unit/keys-command.spec.ts:82` |
| prints keys and entries with which a signed and sealed message passes | main flow | `tests/unit/keys-command.spec.ts:154` |
