---
id: UC-004
name: captionFile
title: Caption a file
status: draft
origin: code
sourceOfTruth: code
---

# UC-004 Caption a file — analysis realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/captionFile/README.md) | **Analysis** | [Design](../../../design/use-cases/captionFile/README.md) | [Implementation](../../../implementation/use-cases/captionFile/README.md) | [Tests](../../../implementation/use-cases/captionFile/README.md#tests) |

Requirements: [README](../../../requirements/use-cases/captionFile/README.md)

## Participating classes

| Class | Stereotype | Responsibility |
| --- | --- | --- |
| Worker | boundary | Takes the jobs of the queue. |
| CaptionFileController | control | Claims the jobs of the captioning and hands each to its runner. |
| Start runner | control | Gets the grant and asks for the transcription. |
| Dispatcher | control | Sends work to transcription and translation by the bus, the API or both. |
| Inbound | control | Takes what the other services tell, without calling the network. |
| Transcript ready runner, Translation ready runner | control | Join the parts, write the tracks, and hold them, with the review entries, when the other service reported stretches. |
| Media provision runner | control | Gives the transcription service a short read grant when it asks for the medium. |
| Track publication runner | control | Stores a track with a condition. |
| Captioning ledger | control | Moves, fails or closes the captioning, or makes it wait in `needs_review` when tracks are held. |
| Captioning sweeper | control | Sends the order of a stage again past its deadline, and fails it past the next. |
| File manager, Transcription service, Translation service | boundary | The services that do each step. |
| Captioning, Track, ResultPart, ReviewEntry | entity | What is kept at each step. |

## Collaboration

### Grant and transcription

![Collaboration: grant and transcription](./collaboration.svg)

### Translation and publication

![Collaboration: translation and publication](./collaboration-publication.svg)

## Notes

A late answer is matched by the `request.uuid` the captioning sent, or by its `request.reference` for the file manager, and ignored when the captioning moved on. The service never reads the media itself. What happens after a captioning enters `needs_review` is realized in [Review a captioning](../reviewCaptioning/README.md).
