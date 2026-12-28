---
id: UC-004
name: captionFile
title: Caption a file
actor: FileManager, TranscriptionService, TranslationService
package: Captioning
status: draft
origin: code
sourceOfTruth: code
entryPoints: "CAPTIONING_START, MEDIA_PROVISION, TRANSCRIPTION_POLL, TRANSCRIPT_READY, TRANSLATION_POLL, TRANSLATION_READY, TRACK_PUBLICATION, {files}.read_grant_issued, {files}.read_grant_refused, {files}.attachment_read, {files}.attachment_read_refused, {files}.attachment_stored, {files}.attachment_refused, {files}.file_failed, {files}.file_expired, {transcription}.transcription_completed, {transcription}.transcription_failed, {transcription}.media_requested, {transcription}.transcription_started, {transcription}.transcription_canceled, {transcription}.language_detected, {translation}.translation_started, {translation}.translation_completed, {translation}.translation_failed, {translation}.translation_request_completed, {translation}.translation_canceled"
requirement: RF-004, RF-005, RF-006, RF-010, RF-014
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
| Secondary actors | Requester or ordering service (hear the events) |
| Package | Captioning |
| Goal | Turn the audio of a file into caption tracks in each language and store them in the file manager, without replacing a caption of a person and without storing a stretch the other services flagged. |
| Type | Secondary, essential |
| Level | Subfunction |
| Trigger | The job `CAPTIONING_START` that [Caption a new medium on its own](../captionNewMedium/README.md), [Ask for a captioning](../requestCaptioning/README.md), [Order a captioning on the bus](../orderCaptioning/README.md) or a retranscription of [Review a captioning](../reviewCaptioning/README.md) queued. |
| Requirement | RF-004, RF-005, RF-006, RF-010, RF-014 |
| Domain entities | Captioning, File, Rendition, Read grant, Remote request, Result part, Track, Review entry, Job |

## Context

Once a captioning is stored, the `worker` coordinates the other three services. It hands the audio to the transcription service through a short read grant, writes the original track from the transcript, has the other languages translated, and stores each track next to the file. Each step is a job in the database. Each other service is reached by the bus, its API or both, as the deployment says. The subscriber only keeps what the others tell and queues the next job. When the transcription or a translation reports stretches it could not do well, the tracks concerned are held for a person ([Review a captioning](../reviewCaptioning/README.md)).

## Stakeholders and interests

| Stakeholder | Interest |
| --- | --- |
| People who watch the video | Get captions in their language, never a doubtful stretch nobody checked, and never lose a caption a person wrote. |
| Requester or ordering service | Hears every step as an event and gets an ending with a reason it can act on. |
| File manager | Gives out as few read grants as possible, each short, and gets every one revoked when the captioning no longer needs it. |
| Transcription and translation services | Keep their own queues; are never asked twice for the same work, and are told when a captioning no longer needs it. |
| Operator | Every step can be repeated after a crash, and nothing waits for ever: each status has a deadline, except a review. |

## Preconditions

- A captioning in `waiting` with its `CAPTIONING_START` queued.
- The transports are set: `SERVICES_TRANSPORT` for transcription and translation, `FILE_MANAGER_TRANSPORT` for the file manager.

## Postconditions

- Success: Every language is `stored`, `kept` or `failed`, each with its own history and events. The captioning is `completed` when at least one language is stored or kept, or the medium had no speech, with the number that failed in its history; each language keeps its own outcome and a failed one may be retried ([Retry a language](../retryLanguage/README.md)). `captioning_completed` lists every language and the read grants are revoked.
- Success with review: Some tracks are `held` and the captioning waits in `needs_review` with `captioning_review_required` ([Review a captioning](../reviewCaptioning/README.md)).
- Failure: The captioning is `failed` with a `failure` whose `reason_code` says the stage and cause, and `captioning_failed` is published. When no track was stored or kept, the reason is that of its strongest track.
- Minimal guarantee: A caption of a person is never replaced, a held track is never stored without approval, and every read grant is revoked when the captioning ends or waits for a review.

## Main flow

| Step | Actor | System |
| --- | --- | --- |
| 1 |  | The `worker` takes `CAPTIONING_START` and finds the file `available` in its mirror of the file manager. |
| 2 |  | Asks for the transcription: by the bus, `transcribe_media` goes without the address of the medium (`TRANSCRIPTION_MEDIA_ON_DEMAND`); by the API, with a read grant got first. The request uuid is derived from the captioning, so a repeat asks for nothing new. The captioning moves to `transcription_requested`. |
| 3 | Transcription service: sends `media_requested` when its turn comes. | `MEDIA_PROVISION` gets a read grant of the lightest rendition with audio for `MEDIA_GRANT_SECONDS`, from the file manager or by the order `issue_read_grant`, and answers `provide_media`, with the address sealed when encryption is on. |
| 4 | Transcription service: sends `transcription_started` and `language_detected`. | Moves the captioning to `transcribing` and keeps the language of the speech. Through the API, the poll sees the same. |
| 5 | Transcription service: sends the parts of `transcription_completed`. | Keeps each part once, in any order. The last part queues `TRANSCRIPT_READY` and the captioning moves to `transcribed`. |
| 6 |  | Joins the parts in order and checks their fingerprint. Writes the original track in WebVTT and queues its `TRACK_PUBLICATION`. |
| 7 |  | Asks for the translation of every other target language at once (`translate_content`, or the API), with one `pending` track per language. The captioning moves to `translation_requested`. |
| 8 | Translation service: sends `translation_started`, then the parts of `translation_completed` per language. | Moves to `translating`, keeps each part once, and for each language that is complete queues `TRANSLATION_READY`. That job writes the track and queues its `TRACK_PUBLICATION`. |
| 9 | File manager: takes each caption, through its API with a condition or by the order `store_attachment`. | Writes a track only where no caption is, or where the caption there was generated and has not changed. It marks the track `stored` or `kept` and publishes `caption_published`. The captioning is `publishing` meanwhile. |
| 10 |  | With its last language, locks the captioning and closes it as `completed` (at least one stored or kept) or `failed` (none). It publishes `captioning_completed` with every language, its uuid and outcome, and revokes its read grants. |

## Alternative flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| A1 | 1 | The file is `pending_upload` or `processing`. | Waits in `waiting` (`waiting_on` `file_manager.file`) until the event of the file says it is available. | Step 2 |
| A2 | 1 | `EXISTING_MANUAL_CAPTIONS=use`, the request gave the language of the speech and the file has a caption of a person in it. | Reads that caption, asks for no transcription and goes straight to `transcribed`, translating from it. Writes no automatic track in that language. | Step 7 |
| A3 | 4 | `EXISTING_MANUAL_CAPTIONS=use` and the detected language has a caption of a person. | Asks the file manager for it (`read_attachment`, up to `MANUAL_CAPTION_WAIT_SECONDS`) and translates from it instead of the transcript. Without an answer in time it goes on from the transcript. | Step 7 |
| A4 | 3 | The transcription service cannot read the address. | Goes back to `waiting` and gets a new grant, up to `MEDIA_GRANT_RENEWALS` times. | Step 2 |
| A5 | 2 | Another service is busy, or does not accept the key of this one. | The job waits without spending an attempt, and the operators are told once. | Step 2 |
| A6 | Any | A status passes its deadline (`TIMEOUT_<STATUS>_SECONDS`) without progress. | Sends the order of the stage again once and starts a new deadline. | Same step |
| A7 | 6 | The medium has no speech (and no caption of a person). | Completes the captioning with no tracks. | End |
| A8 | 6 | Only the language of the speech was asked for. | Writes the original track and goes straight to `publishing`. | Step 9 |
| A9 | 6 | The transcript reports stretches (`transcript.review`). | Keeps them as review entries with the language of the speech. Holds the original track (`held`) instead of queuing its store. Every translation will be held too. | Step 7 |
| A10 | 6 | The transcription left out every word for review. | Holds the empty original track and asks for no translation; it is not taken for silence. | Step 10 |
| A11 | 8 | A language reports pieces it could not translate (`target.review`). | Keeps them with the times of their segments and the target language, and holds that track. | Step 9 |
| A12 | 8 | The translation ends `partially_completed`. | The languages that failed fail only their own track. | Step 9 |
| A13 | 9 | A caption of a person is at the key. | Leaves it and ends the track `kept`. | Step 10 |
| A14 | 10 | Some tracks are `held` and every other one ended. | Moves to `needs_review` with no deadline. It revokes the read grants, deletes the result parts and publishes `captioning_review_required`. Extension point **Held for review**. | [UC-009](../reviewCaptioning/README.md) |

## Exception flows

| ID | Starts at step | Condition | Behaviour | Ends |
| --- | --- | --- | --- | --- |
| E1 | 1 | The file failed, expired or was deleted before the start, or no rendition has audio. | Fails with `file_manager_file_failed`, `file_manager_file_expired`, `file_manager_file_deleted` or `file_manager_no_audio`. | End |
| E2 | 2 | The other service answers `404`/`410`, or refuses the request. | Fails with `<service>_not_found` or `<service>_rejected`. | End |
| E3 | 4 | The address still cannot be read after every renewal. | Fails with `transcription_media_access_denied`. | End |
| E4 | 5 | The transcription is rejected, fails or is canceled by its service. | Fails with `transcription_<code>` or `transcription_canceled`. | End |
| E5 | 6 | The parts do not match their fingerprint. | Fails with `transcription_result_mismatch`. | End |
| E6 | Any | A status passes its deadline a second time, or no queue takes an order. | Fails the stage with `<stage>_timeout` or `<stage>_order_undelivered`. A translation that times out fails only its tracks. | End |
| E7 | 7 | The text does not fit in one `translate_content` of `EVENT_MAX_BYTES`. | Fails the translated tracks with `translation_content_too_large` and still stores the original. | Step 9 |
| E8 | 8 | A language fails, or the translation never names it. | Fails only that track (`translation_<code>`, `translation_not_reported`). | Step 9 |
| E9 | 9 | A store runs out of attempts, the caption is too large, or the file is gone. | Fails the track (`publication_<cause>`), or the whole captioning when the file is gone. | Step 10 |
| E10 | 10 | No track was stored or kept. | Fails with the reason of its strongest track. | End |

## Business rules

| ID | Rule |
| --- | --- |
| RN-006 | The read grant is made just before the transcription needs it, for `MEDIA_GRANT_SECONDS`, and renewed up to `MEDIA_GRANT_RENEWALS` times. |
| RN-007 | Every captioning is sent at once; the transcription and translation services keep the queues. |
| RN-008 | A result that arrives in parts is joined in order and checked against its fingerprint before it is used. |
| RN-009 | The language of the speech gets the original track; every other target language a translated track; a medium without speech completes with no tracks. |
| RN-010 | Each track is stored by its own job, named by `CAPTION_KEY_TEMPLATE` and `CAPTION_LABEL_TEMPLATE`, as WebVTT; a language that cannot be translated fails only its own track. |
| RN-011 | A track is written only if no caption has its key, or if the caption there was generated and has not changed; a caption of a person is never replaced. |
| RN-012 | A captioning ends `completed` with at least one language stored or kept, `failed` with none, never while one is held. Two languages that end at once close it once. |
| RN-026 | Every language has a uuid derived from the captioning and the language. |
| RN-027 | Every move of a language is in its history and told by `caption_published`, `caption_failed` or `caption_canceled`. |
| RN-029 | The text of the original is kept while a language is failed. |
| RN-031 | The transcription options a review asked for are sent with every later transcription. |
| RN-015 | Every message is applied once, and any order of arrival reaches the same state. |
| RN-019 | Another service that is busy makes a job wait without spending an attempt; a missing resource fails with `<service>_not_found`, another refusal with `<service>_rejected`. |
| RN-020 | What the transcription or a translation reports is kept, and the tracks it concerns are held. |
| RN-021 | With some tracks held and every other ended, the captioning waits in `needs_review` without a deadline or read grants. |
| RN-025 | A result without `review` means nothing to check; a transcript whose every word was left out is held, not taken for silence. |

## Special requirements

| Requirement | How it constrains this use case |
| --- | --- |
| RNF-001 Safety of people's work | Every store is conditional on the caption at the key; tested by the API and by the bus. |
| RNF-002 Reliability | Every step is a job claimed under a lease and tried again with growing waits. Every move of status is a conditional update on a locked row. |
| RNF-003 Restraint | By the bus, the medium is given only when the transcription service asks for it. Every grant is revoked once the captioning ends or waits for a review. |
| RNF-004 Least exposure of media | The service never reads the media; the address can travel sealed. |
| RNF-005 Flexibility of deployment | Every step works by the bus, the APIs or both. |
| RNF-010 Safety of published captions | A held track is not queued for its store until a review approves it. |

## Extension points

| Point | Where | What |
| --- | --- | --- |
| Held for review | Step 10, alternative flow A14 | [Review a captioning](../reviewCaptioning/README.md) extends this use case when some tracks are held. |
| Start again | Step 1 | A retranscription of [Review a captioning](../reviewCaptioning/README.md) starts this use case again with the same captioning. |

## Scenarios

| ID | Path | Expected outcome | Covered by |
| --- | --- | --- | --- |
| S1 | Main flow by the bus | Every track stored, `completed`. | `tests/integration/captionings.spec.ts:84` |
| S2 | Main flow by the APIs only | Every track stored without a message on the bus. | `tests/integration/api-transport.spec.ts:37` |
| S3 | Main flow with media on demand | The transcription is sent at once; a short grant is given only when asked for. | `tests/integration/media-on-demand.spec.ts:52` |
| S4 | A1 | Waits for a file whose content has not arrived, starts once it is available. | `tests/integration/file-lifecycle.spec.ts:75` |
| S5 | A2 | No transcription; translates from the caption of a person. | `tests/integration/manual-captions.spec.ts:80` |
| S6 | A3 | Asks for that caption once the language is known, and translates from it. | `tests/integration/manual-captions.spec.ts:129` |
| S7 | A4 | A new grant, a limited number of times. | `tests/integration/captionings.spec.ts:177` |
| S8 | A7 | `completed` with no tracks. | `tests/integration/captionings.spec.ts:196` |
| S9 | A9, A14 | Every track held, `needs_review`. | `tests/integration/review.spec.ts:108` |
| S10 | A11, A14 | Only that translation held. | `tests/integration/review.spec.ts:144` |
| S11 | A12 | Completes with what was done and names every language that failed. | `tests/integration/remote-outcomes-events.spec.ts:125` |
| S12 | A13 | A caption of a person is kept, one generated is replaced. | `tests/integration/captionings.spec.ts:126` |
| S13 | Events of the translation in any order | The same end. | `tests/integration/captionings.spec.ts:149` |
| S14 | A6, E6 | The order is sent again once, then `transcription_timeout`. | `tests/integration/captioning-lifecycle.spec.ts:118` |
| S15 | E1 | Fails the captionings of a file that fails or expires. | `tests/integration/file-lifecycle.spec.ts:94` |
| S16 | E2 | Fails when the transcription service refuses or rejects it. | `tests/integration/api-transport.spec.ts:54`, `:62` |
| S17 | E7 | Translated tracks fail, the original is stored. | `tests/integration/order-size-translation.spec.ts:52` |
| S18 | E9 | One track fails when its publication runs out of attempts, and the captioning closes. | `tests/integration/worker.spec.ts:62` |
| S19 | E10 | Fails with the reason of its strongest track. | `tests/integration/captioning-lifecycle.spec.ts:301` |

## Specification

Behaviour source of truth: [specification.puml](./specification.puml)

![Specification](./specification.svg)

![Specification: translation, publication and review](./specification-publication.svg)
