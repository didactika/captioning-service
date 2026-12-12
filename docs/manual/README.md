# User manual

How to use the captioning service, step by step. Every example uses invented identifiers.

```bash
export CP=https://captioning.example.org
export AUTH="authorization: Bearer svk_ingest.…"
```

## 1. Caption every new medium on its own

With `AUTO_CAPTION=true` (the default) and the subscriber running, every file the file manager
announces with `file_available` is captioned when its media type starts with one of
`CAPTION_MEDIA_TYPES` and one of its renditions has audio. It gets the original track, in the
language of its speech, and one track per language of `DEFAULT_TARGET_LANGUAGES`. A file with
one language in its sheet is transcribed in that language without detecting it.

## 2. Ask for the captioning of a file

```bash
curl -H "$AUTH" -H "content-type: application/json" -X POST $CP/v1/captionings -d '{
  "request": { "reference": "course-2026/unit-01", "priority": "high" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "source_language": "es",
  "target_languages": ["en", "pt"]
}'
```

Leave `target_languages` out for `DEFAULT_TARGET_LANGUAGES`, and `source_language` out to have
the language of the speech detected. The same body, with `uuid` and `fired_at`, is the order
`captioning.caption_file`. A file never has two captionings in progress.

## 3. Follow it

```bash
curl -H "$AUTH" $CP/v1/captionings/<uuid>
curl -H "$AUTH" "$CP/v1/captionings?file_uuid=0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e"
```

`status` goes `waiting` → `transcribing` → `translating` → `completed`, `failed` or `canceled`.
Each track says its language, whether it is the original or a translation, and how it ended:
`stored`, `kept` (a caption written by a person was left as it was) or `failed`.
`transcription.uuid` and `translation.uuid` are the requests sent to the other services: ask
them with those to follow the work there.

## 4. Find the captions

The tracks are captions of the file in the file manager: `es-auto`, `en-auto`… with labels
such as `Español (auto)`. Read them there, for example
`GET /v1/files/{uuid}/attachments/caption/en-auto` of the file manager.

## 5. Cancel

```bash
curl -H "$AUTH" -X DELETE $CP/v1/captionings/<uuid>
```

Deleting the file in the file manager cancels its captioning too. With orders on the bus, the
transcription or translation in progress is canceled as well.

## 6. When it fails

| Code | What happened |
|---|---|
| `no_audio` | No rendition of the file has audio |
| `file_manager_not_found` | The file does not exist in the file manager |
| `transcription_<code>` | The transcription failed with that code, for example `transcription_media_access_denied` after every renewal of the read grant |
| `translation_<code>` | The translation into one language failed; only that track fails |
| `result_mismatch` | The parts of a result did not match its fingerprint |
| `no_track_stored` | Every track failed |
| `retries_exhausted`, `*_unavailable` | A service did not answer after several attempts; operators get `notification_generated` |

## 7. Operate it

`GET /v1/operations/queue` and `GET /v1/operations/metrics` (the calls to each service, with
their average time). Raise `TRANSCRIPTION_MAX_IN_FLIGHT` and `TRANSLATION_MAX_IN_FLIGHT` as the
other services grow; the rest waits here, and changing a priority or canceling what has not
been sent costs nothing.
