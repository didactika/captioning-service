---
id: UC-004
name: captionFile
title: Caption a file
actor: File manager, Transcription service, Translation service
package: Captioning
status: draft
origin: code
sourceOfTruth: code
requirement: RF-004, RF-005, RF-006, RF-010
includes: 
extends: 
---

# UC-004 Caption a file

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | **Requirements** | [Analysis](../../../analysis/use-cases/captionFile/README.md) | [Design](../../../design/use-cases/captionFile/README.md) | [Implementation](../../../implementation/use-cases/captionFile/README.md) | [Tests](../../../implementation/use-cases/captionFile/README.md#tests) |

## Use-case information

| Field | Value |
| --- | --- |
| Actor | File manager, Transcription service, Translation service |
| Package | Captioning |
| Goal | Turn the audio of a file into caption tracks in each language and store them in the file manager, without replacing a caption of a person. |
| Type | Secondary, essential |
| Level | Subfunction |
| Requirement | RF-004, RF-005, RF-006, RF-010 |
| Domain entities | Captioning, Track, Result part, Job |

## Context

Once a captioning is stored, the `worker` joins the other three services: it gets a read grant of the audio, has it transcribed, writes the original track, has it translated and stores each track. Each step is a job; each other service is reached by the bus, its API or both, as the deployment says.

## Preconditions

- A captioning in `waiting` with its `CAPTIONING_START`.
- The transports are set: `SERVICES_TRANSPORT` for transcription and translation, `FILE_MANAGER_TRANSPORT` for the file manager.

## Postconditions

- Success: Every track is `stored`, `kept` or `failed`; the captioning is `completed` when one is stored or kept, or the medium had no speech, and `failed` otherwise; `captioning_completed` or `captioning_failed` is published.
- Failure: A step that runs out of attempts fails its track, or the whole captioning.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 |  | Asks for the transcription at once (by the bus without the address of the medium, given with `provide_media` when the transcription service asks for it with `media_requested`, with a read grant of `MEDIA_GRANT_SECONDS`); the captioning moves to `transcription_requested`, then `transcribing` with `transcription_started`. |
| 2 |  | Keeps each part of the transcript once as it arrives, by event or by poll; the last part queues `TRANSCRIPT_READY`. |
| 3 |  | Joins the parts, checks their fingerprint and writes the original track in WebVTT with its `TRACK_PUBLICATION`. |
| 4 |  | Asks for the translation of the other languages at once; the captioning moves to `translation_requested`, then `translating` with `translation_started`, with one `pending` track per language. |
| 5 |  | Keeps the parts of each language; the last one queues `TRANSLATION_READY`, which writes the track and its `TRACK_PUBLICATION`. |
| 6 |  | Stores each track with a condition: when a caption of a person is at its key, keeps it; marks the track `stored` or `kept` and publishes `caption_published`. |
| 7 |  | With its last track, locks the captioning and closes it. |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 1 | The transcription service cannot read the address. | Goes back to `waiting` and gets a new grant, up to `MEDIA_GRANT_RENEWALS` times. | Step 1 |
| A2 | 3 | The medium has no speech. | Completes the captioning with no tracks. | End |
| A3 | 3 | The transcription fails, or its parts do not match their fingerprint. | Fails the captioning. | End |
| A4 | 5 | A language cannot be translated. | Fails only its track. | Step 7 |
| A5 | 1 | Another service is busy, or refuses. | Waits without spending an attempt; or fails with `<service>_not_found` or `<service>_rejected`. | End |

## Business rules

| ID | Rule |
| --- | --- |
| RN-006 | The read grant is made just before the transcription, for `MEDIA_GRANT_SECONDS`, and renewed up to `MEDIA_GRANT_RENEWALS` times. |
| RN-007 | Every captioning is sent at once; the transcription and translation services keep the queues. |
| RN-008 | A result that arrives in parts is joined in order and checked against its fingerprint before it is used. |
| RN-009 | The language of the speech gets the original track; every other target language a translated track; a medium without speech completes with no tracks. |
| RN-010 | Each track is stored by its own job, named by `CAPTION_KEY_TEMPLATE` and `CAPTION_LABEL_TEMPLATE`, as WebVTT; a language that cannot be translated fails only its own track. |
| RN-011 | A track is written only if no caption has its key, or if the caption there was generated and has not changed; a caption of a person is never replaced. |
| RN-012 | A captioning ends `completed` when at least one track is stored or kept, or the medium had no speech; `failed` otherwise. Two tracks that end at once close it once. |
| RN-019 | Another service that is busy makes a job wait without spending an attempt; a missing resource fails with `<service>_not_found`, another refusal with `<service>_rejected`. |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)
