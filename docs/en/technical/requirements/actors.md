---
id: ACT
status: draft
origin: code
sourceOfTruth: code
---

# Actors

| Actor | Type | Goal | Related use cases |
| --- | --- | --- | --- |
| Requester | Primary | Caption a file when needed over HTTP, follow it and cancel it. An application or a person with a service key or a token, with the scopes `captionings:write` and `captionings:read` (`captionings:read_all` to see every captioning). | [UC-002](./use-cases/requestCaptioning/README.md), [UC-005](./use-cases/followCaptioning/README.md), [UC-006](./use-cases/cancelCaptioning/README.md) |
| Ordering service | Primary | Caption a file through the message bus: send `caption_file` or `cancel_captioning` and listen to the events. | [UC-003](./use-cases/orderCaptioning/README.md), [UC-006](./use-cases/cancelCaptioning/README.md) |
| File manager | Primary and secondary | Announces new and deleted files, gives read grants of the audio and stores the captions. | [UC-001](./use-cases/captionNewMedium/README.md), [UC-004](./use-cases/captionFile/README.md), [UC-006](./use-cases/cancelCaptioning/README.md) |
| Transcription service | Secondary | Turns the audio into a transcript with its language. | [UC-004](./use-cases/captionFile/README.md) |
| Translation service | Secondary | Translates the segments of the transcript into each target language. | [UC-004](./use-cases/captionFile/README.md) |
| Operator | Primary | Run the service: choose the transports and limits, create keys, watch health, the queue and the alerts. Holds `operations:read` and runs the images. | [UC-007](./use-cases/operateService/README.md), [UC-008](./use-cases/createKeys/README.md) |
