---
id: UC-001
name: captionNewMedium
title: Caption a new medium on its own
actor: File manager
package: Automatic
status: draft
origin: code
sourceOfTruth: code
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
| Package | Automatic |
| Goal | Have every new audio or video of the file manager captioned into the default languages without anyone asking. |
| Type | Primary, essential |
| Level | User goal |
| Requirement | RF-001, RF-005 |
| Domain entities | Captioning, File, Job |

## Context

A content team wants captions for everything in its library. The file manager announces each new file with `file_available`; when automatic captioning is on and the file qualifies, the service starts its captioning by itself.

## Preconditions

- `AUTO_CAPTION` is on and the `subscriber` listens to the events of the file manager.
- The announcement lists the renditions of the file, with whether each one has audio.

## Postconditions

- Success: A captioning exists in `waiting`, into `DEFAULT_TARGET_LANGUAGES`, with its start queued and `captioning_started` saved.
- Failure: A file that does not qualify is left alone; nothing is stored.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 | Announces `file_available` with the file and its renditions. | Records the event in the inbox, so that a repeated delivery does nothing. |
| 2 |  | Checks that the media type begins with one of `CAPTION_MEDIA_TYPES`, that a rendition has audio and that the file has no captioning in progress. |
| 3 |  | Leaves the rendition to the file manager, which gives the lightest one with audio when asked for `audio`; the language of the speech is left to be detected. |
| 4 |  | Stores the captioning, its `CAPTIONING_START` and `captioning_started`, in one transaction, and continues with [Caption a file](../captionFile/README.md). |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 2 | Automatic captioning is off, the media type does not qualify, no rendition has audio, or a captioning is in progress. | Leaves the file alone. | End |
| A2 | 2 | With `EXISTING_AUTO_CAPTIONS=keep`, the file already has automatic captions stored by the service. | Leaves the file alone. | End |

## Business rules

| ID | Rule |
| --- | --- |
| RN-001 | A new medium is captioned only when `AUTO_CAPTION` is on, its media type begins with one of `CAPTION_MEDIA_TYPES`, one of its renditions has audio and it has no captioning in progress. |
| RN-004 | Automatic captioning takes the first `MAX_TARGETS` languages of `DEFAULT_TARGET_LANGUAGES`. |
| RN-005 | With `EXISTING_AUTO_CAPTIONS=keep`, a file with automatic captions of the service is captioned again only with `force`. |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)
