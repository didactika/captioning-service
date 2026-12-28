---
id: UC-008
name: createKeys
title: Create keys
actor: Operator
package: Operations
status: draft
origin: code
sourceOfTruth: code
entryPoints: main.keys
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
| Secondary actors | The client that gets the key; the other services that trust the keys of the messages |
| Package | Operations |
| Goal | Give a client a service key, or give the service the keys that sign and seal its messages. |
| Type | Primary, supporting |
| Level | User goal |
| Trigger | The operator runs the `keys` command of the image. |
| Requirement | RF-013 |
| Domain entities | Credential, Message keys |

## Context

The API accepts service keys from a file (`AUTH_KEYS_FILE`), and the messages can be signed and carry sealed fields. The `keys` command of the image creates both kinds of keys, prints them and exits. It writes nothing anywhere: the operator decides where each part goes.

## Stakeholders and interests

| Stakeholder | Interest |
| --- | --- |
| Operator | Creates a key without a database and without restarting the API. |
| Client | Gets its secret once, with only the scopes it needs. A reviewer gets `captionings:review` without `captionings:write`. |
| Other services | Get the public keys they need to check what this service signs and to seal what they send to it. |

## Preconditions

- The operator can run the image of the service.

## Postconditions

- Success: The operator has the key and the line to add to `AUTH_KEYS_FILE`, or the keys of the messages and the entries for the other services.
- Failure: The command says what is wrong and creates nothing.
- Minimal guarantee: Only the Argon2id fingerprint of a service key is ever written to a file.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 | Runs `keys --id <id> --scopes <scopes> [--expires <date>]`. | Checks the id, each scope (`captionings:read`, `captionings:write`, `captionings:read_all`, `captionings:review`, `operations:read`) and the date. |
| 2 |  | Creates a secret and its Argon2id fingerprint. |
| 3 |  | Prints the key, to give to the client once, and the entry of `AUTH_KEYS_FILE`. |
| 4 | Adds the entry to the key file. | The API takes it within `AUTH_KEYS_RELOAD_SECONDS`, without restarting. |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 1 | The operator runs `keys --event-keys --namespace <namespace> [--types a,b]`. | Creates an Ed25519 signing pair and an X25519 encryption pair. Prints the private keys and the entries the other services add to `EVENT_TRUSTED_KEYS_FILE` and `EVENT_RECIPIENT_KEYS_FILE`. `--types` lists every type the key may sign. | End |
| A2 | 4 | The operator removes an entry. | The key stops being accepted within `AUTH_KEYS_RELOAD_SECONDS`, without restarting. | End |

## Exception flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| E1 | 1 | The id, a scope, the date, the namespace or the types are missing or wrong. | Prints the error; nothing is created. | End |
| E2 | 4 | The key file holds an entry that is not a key, or a check is on without its keys. | The process refuses to start and says why. | End |

## Business rules

| ID | Rule |
| --- | --- |
| RN-017 | With signature checks on, an unsigned, altered or foreign message is rejected. |
| RN-018 | A key removed from `AUTH_KEYS_FILE` stops being accepted without restarting. |

## Special requirements

| Requirement | How it constrains this use case |
| --- | --- |
| RNF-006 Security | Secrets are shown once and only their fingerprints are kept; scopes are checked against the list the API knows. |
| RNF-008 Operability | A wrong key file stops the process at start with the problem listed. |

## Extension points

None.

## Scenarios

| ID | Path | Expected outcome | Covered by |
| --- | --- | --- | --- |
| S1 | Main flow | Only well-formed keys are read; a valid key is accepted with its scopes, a changed one refused. | `tests/unit/auth.spec.ts:25`, `:31` |
| S2 | A2 | A key removed from the file stops being accepted without restarting. | `tests/unit/auth.spec.ts:46` |
| S3 | E2 | A check without its keys, or a key file that is not a key, is refused at start. | `tests/unit/message-security.spec.ts:96` |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)
