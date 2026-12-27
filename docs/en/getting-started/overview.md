---
title: Overview
summary: What the captioning service is, what it takes in and gives back, the services it works with, the pieces it is made of and the words this documentation uses.
order: 10
---

The captioning service gives the audio and video files of a file manager their captions. For each file it produces an *original track*, the speech written down in the language it is spoken in, and one *translated track* per target language. Each track is a WebVTT file stored as a caption attachment of the file in the file manager, so whoever plays the file finds its captions next to it.

The service is an *orchestrator*: a service whose job is to make other services work together. It has no engine of its own. It keeps the state of every captioning, sends each step to the service that does it, and writes the result back.

## What it takes in and what it gives back

| You give | You get |
|---|---|
| The `uuid` of a file in the file manager | A *captioning*: one record that follows the work on that file, with a status, a history and its tracks |
| Optionally, the language of the speech | When left out, the transcription service detects it |
| Optionally, the languages to translate into | When left out, the languages of `DEFAULT_TARGET_LANGUAGES` |
| Optionally, your own identifier for the captioning, a free text of yours and a priority | Caption tracks stored in the file manager: `es-auto`, `en-auto` and so on by default, with labels such as `Español (auto)` |
| Nothing, when automatic captioning is on | Every new audio or video the file manager announces is captioned on its own |

The service keeps no media and no captions of its own once they are stored: the media stay in the file manager, and the content of a track is forgotten as soon as the file manager has stored it. Only its fingerprint stays.

There are three ways to start a captioning:

- `POST /v1/captionings` on the HTTP API;
- an *order*, a message named `caption_file` published on a RabbitMQ message bus, with the same body;
- the event `file_available` of the file manager, which says that a new file is ready, when `AUTO_CAPTION` is on.

## The services it works with

| Service | What it does for a captioning |
|---|---|
| File manager | Keeps the file. It says when a file is available or deleted, gives a short *read grant* (an address that lets someone read one rendition of the file for a limited time) and stores each caption track as an attachment of the file |
| Transcription service | Reads the audio through the address of the read grant and writes down the speech as timed *segments*, in the language it detects or is told |
| Translation service | Translates the segments into each target language, keeping their times |

The three are documented on this portal as separate products: the file manager service, the transcription service and the translation service. [Connect the three services](page:guides/connect-the-three-services) explains what each one must be given.

## What happens to a captioning

1. The service stores the captioning in the status `waiting` and queues its start.
2. It asks the transcription service to transcribe the lightest rendition of the file that has audio, at once; by the bus the read grant is made only when the transcription service asks for the medium, so it is short. The captioning is `transcription_requested`, then `transcribing`.
3. When the transcript arrives, the service writes the original track and asks the translation service for the other languages. The captioning is `translating`.
4. Each track is stored in the file manager by its own job as soon as it is ready.
5. When every track has ended, the captioning ends `completed`, or `failed` when no track could be stored.

[How it works](page:concepts/how-it-works) follows the statuses and jobs; [The flow of a captioning](page:concepts/the-flow-of-a-captioning) follows what each of the other services does.

## The pieces

The service is written in TypeScript with NestJS. It is one container image that runs as four processes, plus a second image that prepares the database.

| Piece | What it does |
|---|---|
| `api` | Answers the HTTP API: asks for, lists, reads, retries and cancels captionings, takes the decisions of a review, and shows the queue and metrics. It keeps no state of its own, so several copies can run side by side |
| `worker` | Takes work from the queue: starts, polls, results, the storing of each track and the deletion of old data. It is the only process that calls the other services |
| `subscriber` | Reads from the message bus the orders of the service, the events of the file manager and the events of the transcription and translation services. It never calls the network: it stores what arrives and queues jobs |
| `publisher` | Sends to the message bus the events of the service and the orders it sends to the other services |
| PostgreSQL | Holds the captionings, their tracks, the queue of work and the messages waiting to be sent or already received |
| RabbitMQ | The message bus. Needed for automatic captioning and for every transport that uses orders |
| Migration image | Applies the database changes before a new version starts |

## Glossary

| Term | Meaning |
|---|---|
| Captioning | The work of giving one file its captions, identified by its `uuid`. It is also the `request.uuid` its requester gave, when it gave one |
| Medium, media | An audio or video file. The file manager keeps the media; this service never touches them |
| Rendition | One version of a file kept by the file manager, such as the original upload or an audio-only copy. Each rendition says whether it has audio and video |
| Read grant | An address made by the file manager that lets whoever holds it read one rendition of a file until it expires (`MEDIA_GRANT_SECONDS`) |
| Transcription | Writing down the speech of an audio as text, in timed segments |
| Segment | One timed piece of text: a start and an end in milliseconds and the words said between them |
| Language of the speech | The language the medium is spoken in. It is asked for (`source_language`) or detected by the transcription service |
| Target language | A language to caption the file into, besides that of the speech |
| Track | One caption file of one language: the *original* track, in the language of the speech, or a *translated* one |
| Automatic caption | A track written by this service, marked as generated in the file manager. Its key and label come from `CAPTION_KEY_TEMPLATE` and `CAPTION_LABEL_TEMPLATE` |
| Manual caption | A caption a person put on the file. This service never replaces it; its track ends `kept` |
| WebVTT | The text format of the tracks: `WEBVTT`, then one cue per segment with its times and text |
| Attachment | A file the file manager keeps next to another file. Captions are attachments of the kind `caption` |
| Transport | How this service reaches another service: by orders and events on the message bus, or by calls to its HTTP API. See [Transports](page:concepts/transports) |
| Polling | Asking another service again and again, at a fixed interval, whether its work has ended |
| In flight | Sent to another service and not finished there yet |
| Job | One unit of work stored in the queue, such as "store the English track of this captioning" |
| Queue | The table of PostgreSQL where jobs wait; it survives restarts |
| Attempt | One run of a job that ended in an error. A job has `WORKER_MAX_ATTEMPTS` attempts |
| Lease | The reservation a worker holds on a job while it runs it; it expires if the worker dies |
| Order | A message that asks a service to do something, such as `caption_file` or `transcribe_media` |
| Event | A message a service publishes to tell that something happened, such as `captioning_completed` |
| Message bus | The RabbitMQ broker through which orders and events travel |
| Exchange | The place on RabbitMQ where messages are published; queues receive copies of the messages whose routing key they asked for |
| Routing key | The label of a message on the bus, `<namespace>.<name>`, used to deliver it to the queues that asked for it |
| Namespace | The first part of the routing keys of one service, such as `captioning` or `file-manager` |
| Outbox | A table where events and orders are written in the same database transaction as the change they come from, and from which the publisher sends them |
| Inbox | A table that remembers the messages already received, so that a repeated delivery does nothing twice |
| Idempotency | Asking twice gives the same result as asking once; here, a repeated `request.uuid` creates no new work |
| Fingerprint | The SHA-256 hash of a list of segments, used to check that a result arrived complete and unchanged |
| Service key | A random credential created by the operator and sent in the `Authorization` header |
| JWT | A signed token issued by an identity provider, accepted as a credential when an issuer is configured |
| Scope | A permission attached to a credential, such as `captionings:write` |
| Sealed field | A field of a message encrypted so that only its receiver can read it |
| Retention | How long a kind of record is kept before the service deletes it |

## Where to go next

- [Installation](page:getting-started/installation) to run the service with Docker Compose or Kubernetes.
- [First request](page:getting-started/first-request) to caption a file from nothing.
- [Connect the three services](page:guides/connect-the-three-services) to wire the file manager, transcription and translation.
- [API reference](page:reference/api) and [events reference](page:reference/events) for every endpoint and message.
