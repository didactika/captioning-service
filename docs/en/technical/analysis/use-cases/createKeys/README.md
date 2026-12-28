---
id: UC-008
name: createKeys
title: Create keys
status: draft
origin: code
sourceOfTruth: code
---

# UC-008 Create keys — analysis realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/createKeys/README.md) | **Analysis** | [Design](../../../design/use-cases/createKeys/README.md) | [Implementation](../../../implementation/use-cases/createKeys/README.md) | [Tests](../../../implementation/use-cases/createKeys/README.md#tests) |

Requirements: [README](../../../requirements/use-cases/createKeys/README.md)

## Participating classes

| Class | Stereotype | Responsibility |
| --- | --- | --- |
| CreateKeysCommand | boundary | Reads the arguments and prints. |
| CreateKeysController | control | Creates secrets and key pairs. |
| Credential, MessageKeys | entity | The entry of the service key, and the keys of the messages: what is printed. The command stores neither. |

## Collaboration

![Collaboration](./collaboration.svg)

## Notes

Only the hash of a service key is stored. A lost key cannot be recovered: a new one is created and the old entry removed.
