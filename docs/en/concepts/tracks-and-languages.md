---
title: Tracks and languages
summary: Which tracks a file gets, how each language is a record of its own and retried on its own, how they are named and labelled, the default target languages, how the language of the speech is found, which media are captioned on their own, and when captions already on a file are kept or replaced.
order: 40
---

A captioning produces caption *tracks*: one WebVTT file per language, stored as an attachment of the kind `caption` of the file in the file manager. This page explains which tracks a file gets, what they are called and what happens to captions the file already has.

## Which tracks a file gets

| Track | Language | Made from |
|---|---|---|
| Original (`kind: original`) | The language of the speech | The transcript |
| Translated (`kind: translated`) | Each target language other than that of the speech | The translation of the transcript |

The target languages are those of the request, or, when the request names none, those of `DEFAULT_TARGET_LANGUAGES`. A target language equal to the language of the speech does not get a second track: the original track already covers it. A language repeated in the request is counted once.

For example, with `DEFAULT_TARGET_LANGUAGES=en,fr,pt`, a video spoken in Spanish gets four tracks, `es-auto` (original), `en-auto`, `fr-auto` and `pt-auto`; a video spoken in English gets three, `en-auto` (original), `fr-auto` and `pt-auto`.

A medium without speech gets no track: its captioning ends `completed` with `language: null`.

## Every language is a record

Each track is a *language* of its captioning, with a life of its own, listed in `languages` and readable alone at `GET /v1/captionings/{uuid}/languages/{language}`:

| Field | Meaning |
|---|---|
| `uuid` | Derived from the captioning and the language (a UUID version 5): the same on every retry, and in every event about the language (`caption_published`, `caption_failed`, `caption_canceled`, `captioning_completed`) |
| `status` | `pending`, `ready`, `storing`, `held`, `stored`, `kept`, `failed` or `canceled` |
| `history` | Every move, with its time and, when it matters, why: a failure code, `review_approved`, `retry_requested` |
| `failure` | Why it failed, by itself (`cause: track`) or with its captioning (`cause: captioning`) |
| `attempts` | 1, and one more for every retry |
| `translation.uuid` | The `request.uuid` of the translation that produced it; a retry sends a new one |

The original and every translation share the one transcription of the captioning: a translation is translated from the text of the original.

A captioning ends `completed` once every language ended and at least one was stored or kept, `failed` when none was. A language that failed does not make the captioning fail: it keeps its own outcome, and it may be asked for again on its own.

## Retrying a language

`POST /v1/captionings/{uuid}/languages/{language}/retry` asks again for a failed language; see [Follow and cancel](page:guides/follow-and-cancel).

- A translation is translated again from the text of the original, with a new `request.uuid` (`translation.uuid`) that counts the attempts; sending the same retry twice translates once.
- The original is stored again, when its store failed.
- A captioning that had ended is reopened and ends again.
- A language a review rejected, or of a captioning whose transcription failed, cannot be retried (`409 language_not_retryable`): the captioning is asked for again as a whole.

### How long the text is kept

The text of a translation is forgotten once it is stored or failed: a retry translates it again. The text of the original is kept, even after it is stored, while any language of the captioning is failed, so that a retry can translate from it or store it again; it is forgotten once every language ended without a failure (stored, kept or canceled), and in any case with the captioning, `RETENTION_REQUEST_DAYS` after it ended. `content_kept` says whether the text of a language is kept, and `GET /v1/captionings/{uuid}/languages/{language}/content` reads it while it is, as WebVTT.

## Target languages

| Setting | Default | Effect |
|---|---|---|
| `DEFAULT_TARGET_LANGUAGES` | None | The languages every file is captioned into when nothing else is asked, as codes separated by commas, such as `en,fr,pt`. Empty means only the original track |
| `target_languages` in the request | `DEFAULT_TARGET_LANGUAGES` | The languages of this captioning |
| `MAX_TARGETS` | 20 | The most target languages one captioning may have |

A language is a code of two or three letters in lower case, with an optional region after a dash: `es`, `pt-br`, `ast`. The API accepts upper case and turns it to lower case.

Through the API, more languages than `MAX_TARGETS` are refused with `422 too_many_languages`, also when they come from `DEFAULT_TARGET_LANGUAGES`. Through the order `caption_file`, the captioning is stored and ends at once in `captioning_failed` with `request_too_many_languages`. Automatic captioning uses the first `MAX_TARGETS` languages of `DEFAULT_TARGET_LANGUAGES`.

Whether a language can be translated depends on the translation service. A language it cannot translate into fails only its own track, with a code such as `translation_pair_unsupported`; the other tracks are stored, and the captioning completes.

## The language of the speech

The language of the speech is the language of the original track and the language the translation starts from. It comes from, in this order:

1. the language the transcription service gives in its transcript;
2. the language it announced with `language_detected`;
3. the language asked for: `source_language` of the request, or, for automatic captioning, the only language the file manager lists for the file;
4. `und`, the code for an undetermined language, when none of these is known.

When the language is asked for, it is passed to the transcription service in `options.languages`, which then transcribes in that language instead of detecting it. When it is not, the list is empty and the transcription service detects it. Automatic captioning never asks for a language: a file says nothing of the language it is spoken in, so it is always detected.

A segment the transcription service marks in another language than the main one is written in the track inside a WebVTT language span, `<lang en>…</lang>`.

## Names and labels

Each track is stored under a *key*, its name in the file manager, and a *label*, the text a player shows. Both come from templates:

| Variable | Default | Gives for Spanish | Gives for Brazilian Portuguese |
|---|---|---|---|
| `CAPTION_KEY_TEMPLATE` | `{language}-auto` | `es-auto` | `pt-br-auto` |
| `CAPTION_LABEL_TEMPLATE` | `{language_name} (auto)` | `Español (auto)` | `Português (Brasil) (auto)` |

In both templates:

- `{language}` is the language code of the track, such as `es`;
- `{language_name}` is the name of the language written in that same language, with its first letter in capitals, as the language data of Node.js gives it. A language without a name, such as the undetermined language `und`, is shown by its code as it is, so such a track is labelled `und (auto)` by default.

The key template is checked when each process that reads it starts:

- it must contain `{language}`, so that every language gets its own key;
- filled with `es` and with `pt-br`, it must give a key made of letters, digits and `_ . : -`, starting with a letter or a digit, of at most 120 characters. A key template with `{language_name}` fails this check, because names such as `Español` hold letters outside that set.

The key template may be up to 100 characters long, the label template up to 120.

Changing a template changes the names of the tracks written from then on. Tracks already stored under the old names stay in the file manager.

## The format of a track

Each track is WebVTT: the line `WEBVTT`, a blank line, then one cue per segment with its start and end as `HH:MM:SS.mmm` and its text. The characters `&`, `<` and `>` of the text are escaped.

```text
WEBVTT

00:00:01.200 --> 00:00:04.380
Bienvenidos a la primera sesión del curso.

00:00:04.600 --> 00:00:08.120
Hoy veremos cómo se organiza el material.
```

It is stored with the media type `text/vtt`, the origin `generated`, its key, its label and its language.

## Captions written by people

A person may put a caption on a file in the file manager, for example a corrected Spanish track. Captions written by people are uploaded to the file manager directly, through its own means, not through this service. The file manager marks them with the origin `manual`.

This service never replaces them. Every track is written with a condition: it is stored only if the file has no caption with that key, or if the caption there was generated and has not changed since it was read. When a caption of a person holds the key:

- nothing is written;
- the track ends `kept`, which counts as success;
- `caption_published` is published with `status: kept`.

With the default key template, automatic tracks end in `-auto`, so a person's caption under another key, such as `es`, never meets them; both stay on the file.

## Translating from a caption written by a person

A caption a person wrote in the language of the speech has been reviewed, so it is a better source for the other languages than a new transcription. With `EXISTING_MANUAL_CAPTIONS=use`, the default:

- the service looks, among the captions of the file with the origin `manual`, for one in the language of the speech: the same code first (`es`), then the same main language (`es-mx` for `es`);
- when it finds one, the target languages are translated from its text, with its times, instead of from the transcription;
- no automatic track is written in that language: the original track ends `kept` under the key of the person's caption and `caption_published` is published with `status: kept`; the history shows the step `translation_requested` with the reason `manual_caption`;
- when the captioning gives `source_language`, the caption is looked for before anything else and, when found, nothing is transcribed at all; otherwise the audio is transcribed first, to know the language, and the caption is looked for then.

How the caption is read depends on `FILE_MANAGER_TRANSPORT`. With `api`, it is listed and read through the API of the file manager. With `bus`, the order `read_attachment` is sent and the answer `attachment_read` or `attachment_read_refused` is waited for, up to `MANUAL_CAPTION_WAIT_SECONDS`; an answer that does not arrive in time is not waited for, and the captioning goes on from the transcription. When the event `file_available` lists the attachments of the file and none is a caption of a person, nothing is asked.

With `EXISTING_MANUAL_CAPTIONS=ignore`, the audio is always transcribed and the automatic track of the speech language is written next to the person's caption, as before.

## Captioning a file again

A file can be captioned more than once, for example after new languages were added. What happens to the automatic captions it already has depends on `EXISTING_AUTO_CAPTIONS`:

| `EXISTING_AUTO_CAPTIONS` | Captioning again |
|---|---|
| `replace` (default) | Allowed. The new automatic tracks replace the automatic captions with the same keys; captions of people stay |
| `keep` | A file whose automatic captions this service has stored is captioned again only when the request says `force: true` |

With `keep` and without `force`:

| Way | Result |
|---|---|
| `POST /v1/captionings` | `409 auto_captions_exist`; nothing is stored |
| The order `caption_file` | The captioning is stored failed at once, without being started, with `captioning_failed` with `request_auto_captions_exist` |
| `file_available` announcing the file again | The file is left alone; no captioning is created |

"Has stored" means that a captioning of this service still in its database stored at least one track of the file (`stored`, not `kept`). Captionings are deleted `RETENTION_REQUEST_DAYS` after they end (30 days by default); after that, the service no longer knows the file was captioned, and `keep` no longer holds it back. A request that repeats the `request.uuid` of an existing captioning is never refused: it answers that captioning.

`force` never replaces a caption written by a person.

Whatever the setting, a file is captioned again only once its earlier captioning has ended: a file never has two captionings in progress. The API answers `409 captioning_in_progress`, an order ends in `captioning_failed` with `request_captioning_in_progress`, and `file_available` is ignored. `force` does not change that.

## Media captioned on their own

With `AUTO_CAPTION=true`, a file announced by `file_available` is captioned when:

| Condition | Setting |
|---|---|
| Its media type begins with one of the prefixes | `CAPTION_MEDIA_TYPES`, `video/,audio/` by default. A prefix may be narrower, such as `video/mp4` |
| At least one of its renditions has audio | |
| It has no captioning in progress (`waiting` to `publishing`, or `needs_review`) | |
| `EXISTING_AUTO_CAPTIONS` does not hold it back | See above |

Captionings asked for through the API or an order are not checked against `CAPTION_MEDIA_TYPES`. With `AUTO_CAPTION=false`, nothing is captioned on its own: every captioning is asked for through the API or the order `caption_file`. See [Caption every new medium](page:guides/caption-every-new-medium).
