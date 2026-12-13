---
id: UC-008
name: createKeys
title: Create keys
actor: Operator
package: Operations
status: draft
origin: code
sourceOfTruth: code
requirement: RF-013
includes: 
extends: 
---

# UC-008 Create keys

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | **Requirements** | [Analysis](../../../analysis/use-cases/createKeys/README.md) | [Design](../../../design/use-cases/createKeys/README.md) | [Implementation](../../../implementation/use-cases/createKeys/README.md) | [Tests](../../../implementation/use-cases/createKeys/README.md#tests) |

## Use-case information

| Field | Value |
| --- | --- |
| Actor | Operator |
| Package | Operations |
| Goal | Give a client a service key, or give the service the keys that sign and seal its messages. |
| Type | Primary, supporting |
| Level | User goal |
| Requirement | RF-013 |
| Domain entities | Service key, Message keys |

## Context

The API accepts service keys from a file, and the messages can be signed and carry sealed fields. The `keys` command of the image creates both kinds of keys, prints them and exits.

## Preconditions

- The operator can run the image of the service.

## Postconditions

- Success: The operator has the key and the line to add to `AUTH_KEYS_FILE`, or the keys of the messages and the entries for the other services.
- Failure: The command says what is wrong and creates nothing.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 | Runs `keys --id <id> --scopes <scopes> [--expires <date>]`. | Creates a secret, its Argon2id hash and the entry of the key file. |
| 2 |  | Prints the key, to give to the client once, and the entry. |
| 3 | Runs `keys --event-keys --namespace <namespace> [--types a,b]`. | Creates an Ed25519 signing pair and an X25519 encryption pair and prints the entries the other services need. |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 1 | The id, a scope, the date or the namespace is missing or wrong. | Prints the error; nothing is created. | End |

## Business rules

| ID | Rule |
| --- | --- |
| RN-018 | A key removed from `AUTH_KEYS_FILE` stops being accepted without restarting, within `AUTH_KEYS_RELOAD_SECONDS`. |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)
