---
title: Vision
summary: The problem the service solves, the product in one sentence, who needs it and what for, the qualities it aims at and what it leaves out.
order: 10
---

# Vision

This document states what the service is for. Everything in the other technical documents follows from it.

## The problem

Captioning a library of videos joins three jobs that belong to three domains:

- storing files, which a file manager does;
- turning speech into text, which a transcription service does;
- translating text, which a translation service does.

Done inside any one of those services, the joining ties it to the other two. Done by hand, it does not scale to a library. Done without care, it overwrites the captions a person wrote, or floods the engines of transcription and translation with more work than they can take.

## The product

**Caption tracks for every audio and video of a file manager, in the languages chosen, without ever replacing a caption written by a person.**

## Who needs it and what for

| Stakeholder | Needs | How the service answers |
|---|---|---|
| Content teams | Captions for everything, in several languages, without asking | `AUTO_CAPTION` captions every new medium; `DEFAULT_TARGET_LANGUAGES` sets the languages |
| Editors | Their own captions respected | Every track is written with a condition; a caption of a person is kept |
| Integrators | Caption a file when they need it, and know what happened | The API and the order `caption_file`; events; the history of every captioning with the requests it sent to the other services |
| Operators | No flood on the engines; clear dependencies; nothing lost when something restarts | Limits of work in flight per service; transports chosen by configuration; a queue in the database; an outbox and an inbox for messages |

## Qualities

| Quality | What it means here |
|---|---|
| Safety of people's work | No path of the service replaces a caption whose origin is `manual` |
| Robustness | Every step is a job in a PostgreSQL queue, tried again with growing waits; messages are applied once, in any order |
| Restraint | At most `TRANSCRIPTION_MAX_IN_FLIGHT` and `TRANSLATION_MAX_IN_FLIGHT` captionings are sent at once; the rest wait here |
| Least exposure of media | The service never reads the media; it hands the transcription service a short read grant of one rendition, which can travel sealed |
| Flexibility of deployment | The other services by the bus, through their APIs, or both, set per deployment |
| Traceability | Each captioning keeps its history and the identifiers of the requests it sent |

## Out of scope

- Transcribing, translating or storing anything itself: the other services do that.
- Uploading captions written by people: they go to the file manager directly.
- Rules per course, folder or library: this version has defaults for every file and explicit requests.
- A user interface.
