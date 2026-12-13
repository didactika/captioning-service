---
title: Performance
summary: What the whole chain of four services was measured to take around the models, how it was measured, the figures, what they say and do not say, and how to repeat the measurement.
order: 10
---

The captioning service adds little work of its own: it asks for a read grant, sends two orders and stores the tracks. What was measured is therefore the whole chain: the time the four services together add around the models of transcription and translation, and the memory the captioning service holds while doing it.

## What was measured, and how

| Aspect | Setting |
|---|---|
| Machine | One workstation with 32 cores, running every container |
| Services | Real containers of the file manager, the transcription service, the translation service and the captioning service, with PostgreSQL and RabbitMQ |
| Engines | The engines of transcription and translation ran *models without weights* (`ENGINE_MODEL=fake`): stand-ins that answer at once with made-up text instead of running a neural network |
| Media | Audios of 192 seconds |
| Languages | English and French as target languages; in the run of ten audios the speech was Spanish |
| Measures | The time from asking until every track was stored, and the memory of each process of the captioning service after the run |

Because the models did no real work, the figures are what the four services add around the models: queues, messages, read grants, joining results and storing tracks. They do not include the time of transcribing or translating.

## The figures

| Run | Result |
|---|---|
| One audio of 192 seconds asked for through `POST /v1/captionings`, into English and French | Completed in 3.9 seconds: transcription, translation and the English and French tracks stored |
| Ten audios of 192 seconds uploaded at once to the file manager, captioned on their own from `file_available` | All ten completed in 12.7 seconds, with 30 tracks stored: the original in Spanish, English and French for each |
| Memory of each process of the captioning service after the run | 78 to 96 MiB |

## What the figures say

- Around the models, the chain takes a few seconds per captioning: 3.9 seconds for one audio, and 12.7 seconds for ten at once. With real models, the time of a captioning is that of the transcription and the translation of its audio; the services add little to it.
- Ten captionings started at once by new files completed together, every track stored, on the same machine as everything else.
- Each process of the captioning service stayed under 100 MiB after the run, which fits the requests and limits of the Kubernetes base (128 to 256 MiB requested, 256 to 768 MiB allowed).

## What they do not say

- They do not measure the transcription or translation engines with real models, whose time and memory are measured in the studies of those services.
- They come from one machine with every service on it, so they include no network latency between machines.
- They cover at most ten captionings at once; the sources do not say which in-flight limits were set for the run.

## Recommended configuration

With real models, the time is that of the models. Raise `TRANSCRIPTION_MAX_IN_FLIGHT` and `TRANSLATION_MAX_IN_FLIGHT` as the transcription and translation services grow, so that they are kept busy without queueing work that waits better here; see [Deployment and sizing](page:guides/deployment-and-sizing). The memory figures support the requests and limits of the Kubernetes base as they are.

## How to repeat it

The repository does not hold a script for this measurement. To repeat it:

1. Run the four services and their engines on one machine, with `ENGINE_MODEL=fake` in the engines of transcription and translation, PostgreSQL and RabbitMQ, and the captioning service connected as in [Connect the three services](page:guides/connect-the-three-services).
2. For the single run, set `DEFAULT_TARGET_LANGUAGES` as you wish and ask for one audio with `"target_languages": ["en", "fr"]` and `"source_language": "es"`.
3. For the parallel run, set `AUTO_CAPTION=true` and `DEFAULT_TARGET_LANGUAGES=en,fr`, and upload ten audios to the file manager at once.
4. Take the times from the captionings themselves: `created_at` and `finished_at` of each one in `GET /v1/captionings`, or the `fired_at` of `captioning_started` and `captioning_completed` on the bus.
5. Read the memory of each container of the captioning service once the run is over, for example with `docker stats --no-stream`.
