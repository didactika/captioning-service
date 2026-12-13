---
title: Errors
summary: Every problem code the HTTP API answers and every reason a captioning or one of its tracks fails, what each means, whether it is worth trying again and what to do.
order: 40
---

The service reports two kinds of failure: an HTTP call refused with a *problem*, and a captioning, or one of its tracks, that ends `failed` with a *reason code*. This page lists both.

## The shape of a problem

Every refused call answers with the content type `application/problem+json`:

```json
{
  "type": "https://captioning.example.org/problems/auto-captions-exist",
  "title": "Conflict",
  "status": 409,
  "code": "auto_captions_exist",
  "detail": "The file already has automatic captions and EXISTING_AUTO_CAPTIONS is keep; send force: true to replace them."
}
```

| Field | Meaning |
|---|---|
| `type` | Built from the code: `PUBLIC_BASE_URL`, then `/problems/`, then the code with `_` written as `-` |
| `title` | Built from the HTTP status, the same for every code of that status. See the table below |
| `status` | The HTTP status |
| `code` | A stable code, written for programs. Decide on this field |
| `detail` | What happened, in words. It may change between versions, and is left out when there is nothing to add |

| Status | `title` |
|---|---|
| 400 | `Invalid request` |
| 401 | `Unauthorized` |
| 403 | `Forbidden` |
| 404 | `Not found` |
| 409 | `Conflict` |
| 413 | `Payload too large` |
| 422 | `Unprocessable request` |
| 429 | `Too many requests` |
| 500 | `Internal error` |
| Any other status under 500, such as 405 or 415 | `Error` |

A problem never carries a stack trace or internal data.

## Problem codes

| Status | `code` | Meaning | Try again? | What to do |
|---|---|---|---|---|
| 400 | `invalid_request` | A body, path or query does not match the contract, holds a field that is not in it, or a cursor was not written by the service. `detail` names the first problem, such as `file.uuid: Invalid UUID` | No | Correct the call |
| 401 | `unauthorized` | No credential, or the key or token is not valid, is revoked or has expired | No | Use a valid credential |
| 403 | `insufficient_scope` | The credential lacks the scope of the route; `detail` names it, such as `This operation needs the scope captionings:write.` | No | Use a credential with that scope |
| 404 | `not_found` | The captioning does not exist, or belongs to another requester; or the route does not exist | No | Check the `uuid`, or use a key with `captionings:read_all` |
| 405 | `method_not_allowed` | The route does not take that method | No | Correct the method |
| 409 | `request_uuid_taken` | Another requester already used this `request.uuid` | No | Use another uuid |
| 409 | `captioning_in_progress` | The file already has a captioning `waiting`, `transcribing` or `translating`; `detail` says `The file already has a captioning in progress; cancel it or wait for it to end.` | Yes, once it has ended | Wait for it to end, or cancel it |
| 409 | `auto_captions_exist` | `EXISTING_AUTO_CAPTIONS=keep` and this service already stored automatic captions of the file | No | Send `"force": true` to caption it again |
| 413 | `payload_too_large` | The body is larger than `BODY_LIMIT_BYTES` | No | Send a smaller body |
| 415 | `unsupported_media_type` | The body is not sent as JSON | No | Send `content-type: application/json` |
| 422 | `too_many_languages` | More target languages than `MAX_TARGETS`, counting `DEFAULT_TARGET_LANGUAGES` when none were given | No | Ask for fewer languages |
| 429 | `rate_limited` | More than `RATE_LIMIT_PER_MINUTE` calls in a minute from this identity or address | Yes, later | Slow down |
| 500 | `internal_error` | An unexpected error; the API writes it to its log | Yes | Tell whoever runs the service if it repeats |

`GET /health/ready` answers `503` with a JSON body of its own, `{"status": "unavailable", "checks": {"database": "unavailable"}}`, not with a problem.

## Reasons a captioning fails

A captioning that ends `failed` has `failure`:

```json
{ "reason_code": "no_audio", "message": "No rendition of the file has audio.", "retryable": false }
```

| Field | Meaning |
|---|---|
| `reason_code` | A stable code, listed below. Codes built from another service's code are cut at 60 characters |
| `message` | What happened, in words |
| `retryable` | Whether asking again may succeed without changing anything |

The same object is in the event `captioning_failed`. "Try again" below means asking for a new captioning of the file, with a new `request.uuid`.

| `reason_code` | Meaning | Try again? | What to do |
|---|---|---|---|
| `no_audio` | No rendition of the file has audio, as the file manager or the file's renditions say | No | Nothing to caption |
| `auto_captions_exist` | An order `caption_file` without `force` for a file whose automatic captions are kept (`EXISTING_AUTO_CAPTIONS=keep`) | No | Send the order with `force: true` |
| `captioning_in_progress` | An order `caption_file` for a file that already had a captioning `waiting`, `transcribing` or `translating` | Yes, once it has ended | Wait for it to end, or cancel it, and send a new order |
| `too_many_languages` | An order `caption_file` with more target languages than `MAX_TARGETS`, counted after removing repeated ones, or none given and `DEFAULT_TARGET_LANGUAGES` longer than that | No | Ask for fewer languages |
| `file_manager_not_found` | The file manager answered `404` or `410` through its API: the file does not exist | No | Check the `uuid` of the file |
| `file_manager_rejected` | The file manager refused a call through its API with another `4xx`, often a key without the needed scope | No | Check `FILE_MANAGER_KEY_FILE` and its scopes |
| `file_manager_unavailable` | The API of the file manager did not answer, or failed, after every attempt | Yes | Check the file manager and `FILE_MANAGER_URL` |
| `file_manager_<code>` | With the file manager on the bus: it refused `issue_read_grant` (`read_grant_refused`) or `store_attachment` (`attachment_refused`, other than a caption of a person) with that code. A retryable grant refusal is tried again first, up to `MEDIA_GRANT_RENEWALS` times | Depends on the code | See the documentation of the file manager service |
| `transcription_media_access_denied` | The transcription service could not read the address of the grant, after `MEDIA_GRANT_RENEWALS` renewals | Yes | Raise `MEDIA_GRANT_SECONDS`; check the allowed media hosts of the transcription service |
| `transcription_<code>` | The transcription failed with that code (`transcription_failed`, or found failed by polling) | Depends on the code | See the documentation of the transcription service |
| `transcription_canceled` | Polling found the transcription canceled in the transcription service | Yes | Ask again |
| `transcription_not_found`, `transcription_rejected` | Through its API, the transcription service answered `404`/`410`, or refused the request or the key | No | Check `TRANSCRIPTION_KEY_FILE` and its scopes |
| `transcription_unavailable` | Through its API, it did not answer after every attempt | Yes | Check the service and the address |
| `translation_not_found`, `translation_rejected`, `translation_unavailable` | The same, for the translation service when asking for or polling the translation | As above | Check `TRANSLATION_URL` and `TRANSLATION_KEY_FILE` |
| `result_mismatch` | The parts of the transcript did not match their fingerprint | Yes | Ask again; if it repeats, report it to whoever runs the transcription service |
| `no_track_stored` | Every track ended failed | Yes | Read the `failure` of each track |
| `service_unavailable` | A job that calls another service hit an error of another kind several times, and ran out of attempts | Yes | Read the log of the worker |
| `retries_exhausted` | A job failed for another reason until it ran out of attempts, such as a message over `EVENT_MAX_BYTES` or a database error | Yes, once the cause is fixed | Read the log of the worker |

## Reasons a track fails

A track that fails alone has its own `failure`, and the captioning goes on. It appears in `tracks[].failure` and, as `reason_code`, in the track list of `captioning_completed`.

| `reason_code` | Meaning | What to do |
|---|---|---|
| `translation_<code>` | The translation into that language failed with that code, such as `translation_pair_unsupported` when the translation service cannot translate the language of the speech into it | See the documentation of the translation service |
| `translation_failed` | The translation ended without saying why for that language | Ask again |
| `translation_canceled` | Polling found that language canceled in the translation service | Ask again |
| `result_mismatch` | The parts of that language did not match their fingerprint | Ask again |
| `file_manager_unavailable` | Storing the track through the API of the file manager ran out of attempts | Check the file manager |
| `retries_exhausted` | Writing or storing the track ran out of attempts for another reason | Read the log of the worker |

When every track fails, the captioning fails with `no_track_stored`.

## Messages refused on the bus

A message the subscriber cannot use is acknowledged, logged and never retried; no event answers it. The log lines and their causes are listed in [Troubleshooting](page:guides/troubleshooting).
