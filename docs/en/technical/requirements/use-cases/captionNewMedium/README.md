---
id: UC-001
name: captionNewMedium
title: Caption a new medium on its own
actor: FileManager
package: Automatic
status: draft
origin: code
sourceOfTruth: code
entryPoints: "{files}.file_available, {files}.file_created, {files}.file_imported"
requirement: RF-001, RF-005
includes: captionFile
extends: 
---

# UC-001 Caption a new medium on its own

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | **Requirements** | [Analysis](../../../analysis/use-cases/captionNewMedium/README.md) | [Design](../../../design/use-cases/captionNewMedium/README.md) | [Implementation](../../../implementation/use-cases/captionNewMedium/README.md) | [Tests](../../../implementation/use-cases/captionNewMedium/README.md#tests) |

## Use-case information

| Field | Value |
| --- | --- |
| Actor | File manager |
| Secondary actors | Transcription service, Translation service (during [Caption a file](../captionFile/README.md)) |
| Package | Automatic |
| Goal | Have every new audio or video of the file manager captioned into the default languages without anyone asking. |
| Type | Primary, essential |
| Level | User goal |
| Trigger | The event `file_available` of the file manager. |
| Requirement | RF-001, RF-005 |
| Domain entities | Captioning, File, Rendition, Job |

## Context

A content team wants captions for everything in its library. The file manager announces each new file with `file_available`. When automatic captioning is on and the file qualifies, the service starts its captioning by itself, into `DEFAULT_TARGET_LANGUAGES`, with the language of the speech left to be detected. The service also follows the other events of each file (`file_created`, `file_imported`, `file_failed`, `file_expired`, `file_deleted`) in a mirror, so that it knows whether a file can be captioned.

## Stakeholders and interests

| Stakeholder | Interest |
| --- | --- |
| Content team | Every new medium gets captions without anyone asking. |
| People who wrote captions | Their captions are never replaced. Automatic captions the service already stored are kept unless someone forces a new captioning. |
| Operator | A synchronisation that imports a whole library does not start thousands of captionings, and an old event never brings back a deleted file. |

## Preconditions

- `AUTO_CAPTION` is on and the `subscriber` listens to the events of the file manager.
- The announcement lists the renditions of the file, with whether each one has audio.

## Postconditions

- Success: A captioning exists in `waiting`, into `DEFAULT_TARGET_LANGUAGES`, with its start queued and `captioning_started` saved.
- Failure: A file that does not qualify is left alone; nothing is stored.
- Minimal guarantee: The mirror of the file is updated whatever the outcome, and only by events newer than what it knows.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 | Announces `file_available` with the file, its renditions and, when known, its attachments. | Records the event in the inbox, so that a repeated delivery does nothing. |
| 2 |  | Writes the file as `available` in its mirror, only when the event is newer (`fired_at`) than what it knows and than any mark of its deletion. |
| 3 |  | Checks that `AUTO_CAPTION` is on, the media type begins with one of `CAPTION_MEDIA_TYPES`, a rendition has audio and the file has no captioning in progress. |
| 4 |  | With `EXISTING_AUTO_CAPTIONS=keep`, checks that the service has not stored automatic captions of the file. |
| 5 |  | Notes whether the file has a caption written by a person, when the event lists its attachments, so that the file manager is not asked later. |
| 6 |  | Stores the captioning (source `event`), its `CAPTIONING_START` and `captioning_started`, in one transaction. |
| 7 |  | Goes on with [Caption a file](../captionFile/README.md). |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 3 | Automatic captioning is off, the media type does not qualify, no rendition has audio, or a captioning is in progress. | Leaves the file alone. | End |
| A2 | 4 | The file already has automatic captions stored by the service. | Leaves the file alone. | End |
| A3 | 2 | The event is older than what is known of the file, or than its deletion. | Changes nothing. | End |
| A4 | 1 | The file manager announces `file_created` or `file_imported`. | Notes where the file is. An imported file is never captioned on its own. A captioning waiting for the file goes on once it is available. | End |
| A5 | 1 | The file manager announces `file_failed` or `file_expired`. | Fails every captioning of the file in progress with `file_manager_file_failed` or `file_manager_file_expired`. | End |
| A6 | 1 | The file manager announces `file_deleted`. | Cancels its captionings in progress ([Cancel a captioning](../cancelCaptioning/README.md)), removes it from the mirror and keeps a mark of the deletion until `DELETED_RECORD_RETENTION_MS`. | End |

## Exception flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| E1 | 1 | The event does not follow the contract of the file manager, or its signature is wrong. | Acknowledges it and logs why; nothing changes. | End |
| E2 | 1 | The database cannot store the message. | Sets it aside without retrying. | End |

## Business rules

| ID | Rule |
| --- | --- |
| RN-001 | A new medium is captioned only when `AUTO_CAPTION` is on, its media type begins with one of `CAPTION_MEDIA_TYPES`, one of its renditions has audio and it has no captioning in progress. |
| RN-003 | A file never has two captionings in progress; a new announcement is left alone. |
| RN-004 | Automatic captioning takes the first `MAX_TARGETS` languages of `DEFAULT_TARGET_LANGUAGES`. |
| RN-005 | With `EXISTING_AUTO_CAPTIONS=keep`, a file with automatic captions of the service is captioned again only with `force`. |
| RN-015 | Every message is applied once, and any order of arrival reaches the same state. |

## Special requirements

| Requirement | How it constrains this use case |
| --- | --- |
| RNF-001 Safety of people's work | A caption of a person is never replaced; one the service generated is kept unless forced. |
| RNF-002 Reliability | The mirror follows `fired_at` and the marks of `deleted_record`, so events in any order reach the same state. |
| RNF-003 Restraint | Imported files are never captioned on their own. |

## Extension points

| Point | Where | What |
| --- | --- | --- |
| Caption | Step 7 | Includes [Caption a file](../captionFile/README.md). |
| Delete | A6 | Includes [Cancel a captioning](../cancelCaptioning/README.md) for the captionings of the file. |

## Scenarios

| ID | Path | Expected outcome | Covered by |
| --- | --- | --- | --- |
| S1 | Main flow | Transcribed, translated into the default languages, every track stored. | `tests/integration/captionings.spec.ts:84` |
| S2 | A1 | Other media types, no audio, or one already in progress: left alone. | `tests/integration/captionings.spec.ts:223` |
| S3 | A2 | A medium announced again is left alone; one never captioned is captioned. | `tests/integration/existing-captions.spec.ts:79` |
| S4 | A3 | Events of a file in any order: an older one changes nothing. | `tests/integration/file-lifecycle.spec.ts:126` |
| S5 | A4 | Never captions an imported file on its own. | `tests/integration/file-lifecycle.spec.ts:149` |
| S6 | A5 | The captionings of a file that fails or expires fail. | `tests/integration/file-lifecycle.spec.ts:94` |
| S7 | A6 | Removed from the mirror, the mark kept until it expires. | `tests/integration/file-lifecycle.spec.ts:176`, `:202` |
| S8 | Step 5 | Asks nothing when the file was announced without a caption of a person. | `tests/integration/manual-captions.spec.ts:189` |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)
