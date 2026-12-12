# Performance

The captioning service adds little work of its own: it asks for a read grant, sends two
orders and stores the tracks. What it was measured for is the whole chain, with real
containers of the file manager, the transcription and translation services and their
engines with models without weights (`ENGINE_MODEL=fake`), PostgreSQL and RabbitMQ, all on
one workstation with 32 cores; so the figures are what the four services add around the
models.

| Run | Result |
|---|---|
| One audio of 192 s asked for through `POST /v1/captionings`, into English and French | Completed in 3.9 s: transcription, translation and both tracks stored |
| Ten audios of 192 s uploaded at once to the file manager, captioned on their own from `file_available` | All ten completed in 12.7 s, 30 tracks stored (the original in Spanish, English and French) |
| Memory of the processes of the captioning service after the run | 78 to 96 MiB each |

With real models the time is that of the models; raise `TRANSCRIPTION_MAX_IN_FLIGHT` and
`TRANSLATION_MAX_IN_FLIGHT` as the engines grow.
