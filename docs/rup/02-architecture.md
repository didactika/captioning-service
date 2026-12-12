# Architecture

```plantuml
@startuml
skinparam componentStyle rectangle
queue "RabbitMQ" as broker
database "PostgreSQL\ncaptioning · operations · resilientmq" as db
component "File manager" as fm
component "Transcription" as tr
component "Translation" as tl

node "api" as apiNode {
  [HTTP API v1] as api
}
node "subscriber" as subNode {
  [Orders and events] as sub
}
node "worker" as workerNode {
  [Start, polls, results, publications] as worker
}
node "publisher" as pubNode {
  [Outbox relay] as pub
}

broker --> sub : caption_file, file_available,\ntranscription and translation events
sub --> db : keep and queue, no network
api --> db
worker --> db
worker --> fm : files, read grants,\nconditional captions
worker ..> tr : API (api, both)
worker ..> tl : API (api, both)
pub --> db
pub --> broker : its events, and orders\nto transcription and translation
@enduml
```

| Module | Responsibility |
|---|---|
| `captionings` | `CaptioningsService` (start, cancel, read), `CaptioningLedger` (the only place that changes a status, closes and fails, and tells the other services), `InboundService` (what transcription and translation tell, from events or polls) |
| `clients` | `FileManagerClient`, `TranscriptionClient`, `TranslationClient`, every call logged |
| `work` | `Dispatcher` (bus, API or both) and the runners of each job |
| `tracks` | WebVTT, names of tracks, fingerprints of segments |
| `orders` | The subscriber, with one exact routing key per message |

## The life of a captioning

```plantuml
@startuml
hide empty description
[*] --> waiting
waiting --> transcribing : read grant, transcribe_media
transcribing --> waiting : address stopped working,\nrenewals left
transcribing --> translating : original track ready,\ntranslate_content
transcribing --> completed : no speech, or\nno other language
translating --> completed : every track ended,\none stored or kept
transcribing --> failed
translating --> failed : no track stored
waiting --> canceled
transcribing --> canceled
translating --> canceled
@enduml
```

Each track is published by its own job, so a track never waits for another and none is lost
when several arrive at once. The row of the captioning is locked before closing it.
