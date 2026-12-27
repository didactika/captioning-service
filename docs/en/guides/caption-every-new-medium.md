---
title: Caption every new medium
summary: How to have every new audio and video of the file manager captioned on its own, which files are taken and which are left alone, how to choose the languages and the media types, how to see those captionings and how to switch it off.
order: 30
---

With automatic captioning, nobody asks for captions: every new audio or video the file manager announces is captioned into the default languages. This guide turns it on, explains which files are taken and shows how to follow them.

## What you need

| What | Why |
|---|---|
| The `subscriber` running, connected to the broker the file manager publishes on | The announcement of a new file is the event `file_available` of the file manager |
| `FILE_MANAGER_EVENT_NAMESPACE` equal to the namespace of the file manager | The subscriber binds `<FILE_MANAGER_EVENT_NAMESPACE>.file_available` and `.file_deleted` |
| The three other services connected | [Connect the three services](page:guides/connect-the-three-services) |

## 1. Set the configuration

```bash
AUTO_CAPTION=true
CAPTION_MEDIA_TYPES=video/,audio/
DEFAULT_TARGET_LANGUAGES=en,fr,pt
EXISTING_AUTO_CAPTIONS=replace
```

| Variable | Default | Meaning |
|---|---|---|
| `AUTO_CAPTION` | `true` | Caption every new medium the file manager announces |
| `CAPTION_MEDIA_TYPES` | `video/,audio/` | Prefixes of the media types captioned on their own, separated by commas. `video/` takes every video; `video/mp4` only MP4 videos |
| `DEFAULT_TARGET_LANGUAGES` | None | The languages every file is captioned into, besides that of its speech. Empty means only the original track |
| `EXISTING_AUTO_CAPTIONS` | `replace` | With `keep`, a file this service already captioned is left alone when it is announced again |
| `CAPTION_KEY_TEMPLATE`, `CAPTION_LABEL_TEMPLATE` | `{language}-auto`, `{language_name} (auto)` | How the tracks are named; see [Tracks and languages](page:concepts/tracks-and-languages) |

The `subscriber`, the `worker` and the `api` read these variables; give them the same values. Restart them after a change.

Expected result: the log of the subscriber shows `Taking orders and events from captioning.inbox on the exchange events`.

## 2. Upload a file

Upload an audio or a video to the file manager as usual. When its renditions are ready, the file manager publishes `file_available`:

```json
{
  "uuid": "cfd7bea1-3949-4e02-915b-ff5bfaf0a869",
  "fired_at": "2026-12-11T09:00:00.000Z",
  "file": {
    "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e",
    "library": { "provider": "local", "external_id": "media" },
    "name": "Lesson 01",
    "media_type": "video/mp4"
  },
  "renditions": [
    { "key": "original", "kind": "original", "has_audio": true, "has_video": true, "size_bytes": 734003200 },
    { "key": "audio", "kind": "audio", "has_audio": true, "has_video": false, "size_bytes": 43253760 }
  ]
}
```

The `subscriber` starts a captioning when every condition below holds:

| Condition | When it does not hold |
|---|---|
| `AUTO_CAPTION` is `true` | Nothing is done |
| The media type begins with one of `CAPTION_MEDIA_TYPES` | Nothing is done |
| At least one rendition has `has_audio: true` | Nothing is done |
| The file has no captioning in progress (`waiting` to `publishing`, or `needs_review`) | Nothing is done: an announcement repeated while the file is being captioned starts nothing |
| With `EXISTING_AUTO_CAPTIONS=keep`, this service has not stored automatic captions of the file | Nothing is done |

The captioning is created with:

| Field | Value |
|---|---|
| `source` | `event` |
| Owner | `file-manager` |
| `priority` | `normal` |
| `file.library` | The library in the file manager: its `provider` and its `external_id`, what identifies it at the provider, here `local` and `media` |
| `file.name` | The name of the file |
| Rendition | Chosen by the file manager when the grant is asked for: the lightest rendition with audio. Here `audio` |
| `source_language` | None: a file of the file manager has no language, so the transcription service detects that of the speech |
| `target_languages` | The first `MAX_TARGETS` languages of `DEFAULT_TARGET_LANGUAGES` |

`captioning_started` is published, and the captioning goes on as any other; see [The flow of a captioning](page:concepts/the-flow-of-a-captioning).

Expected result: a captioning with `source: event` for the file, seen as in step 3.

A file that is ignored leaves no captioning and no event; the service does not say why it was ignored.

## 3. See the automatic captionings

Captionings started by new files belong to the identity `file-manager`. A key sees them only with `captionings:read_all`:

```bash
curl -H "authorization: Bearer svk_dashboard.…" \
  "$CP/v1/captionings?file_uuid=0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e"
```

Each one has `"source": "event"`. On the bus, listen to `captioning.captioning_completed` and `captioning.captioning_failed` to know when each ends; see [Events and orders](page:guides/events-and-orders).

Expected result: `200` with the captionings of the file.

## When a file is deleted

When the file manager publishes `file_deleted`, every captioning of that file still in progress is canceled, with the reason `file_deleted` in its history, and `captioning_canceled` is published. When orders go on the bus, the transcription or translation in progress is canceled too.

## Choose the languages per file

Automatic captioning always uses `DEFAULT_TARGET_LANGUAGES`. To caption one file into other languages, ask for it through the API or the order `caption_file` with `target_languages`; see [Caption a file on demand](page:guides/caption-a-file-on-demand). With `EXISTING_AUTO_CAPTIONS=keep`, add `"force": true`.

## Switch it off

Set `AUTO_CAPTION=false` and restart the `subscriber`. `file_available` is then ignored, and every captioning has to be asked for through the API or the order `caption_file`. `file_deleted` still cancels the captionings in progress of a deleted file.

## What can go wrong

| Symptom | Cause | What to do |
|---|---|---|
| New files are not captioned | The subscriber is not running or not bound to the file manager's events | Check the log of the subscriber for `Taking orders and events from captioning.inbox`; check `FILE_MANAGER_EVENT_NAMESPACE` and that both use the same exchange |
| Some files are not captioned | Their media type does not begin with a prefix of `CAPTION_MEDIA_TYPES`, no rendition has audio, they are being captioned, or `keep` holds them back | Check the event of the file against the conditions above |
| Files are captioned only in their own language | `DEFAULT_TARGET_LANGUAGES` is empty | Set it |
| Every new file fails with `file_manager_<code>` or `file_manager_no_audio` | The file manager refuses the read grant | See [Troubleshooting](page:guides/troubleshooting) |
| `file_available` is rejected in the log | `EVENT_SIGNATURE_CHECK` refuses its signature | Add the key of the file manager to `EVENT_TRUSTED_KEYS_FILE`; see [Security](page:concepts/security) |
