---
title: Errors
summary: Every problem code the HTTP API answers and every reason a captioning or one of its languages fails, what each means, whether it is worth trying again and what to do.
order: 40
---

The service reports two kinds of failure: an HTTP call refused with a *problem*, and a captioning, or one of its languages, that ends `failed` with a *reason code*. This page lists both.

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
| 405 | `Method not allowed` |
| 413 | `Payload too large` |
| 415 | `Unsupported media type` |
| 422 | `Unprocessable request` |
| 429 | `Too many requests` |
| 500 | `Internal error` |
| Any other status under 500 | `Error` |

A problem never carries a stack trace or internal data.

## Problem codes

| Status | `code` | Meaning | Try again? | What to do |
|---|---|---|---|---|
| 400 | `invalid_request` | A body, path or query does not match the contract, holds a field that is not in it, a cursor was not written by the service, `page` or `limit` is not written in decimal digits, a text holds a NUL character or broken UTF-16, or `file.uuid` is the nil uuid. `detail` names the first problem, such as `file.uuid: Invalid UUID` | No | Correct the call |
| 401 | `unauthorized` | No credential, or the key or token is not valid, is revoked or has expired. A request with a body is answered this before its body is read | No | Use a valid credential |
| 403 | `insufficient_scope` | The credential lacks the scope of the route; `detail` names it, such as `This operation needs the scope captionings:write.` | No | Use a credential with that scope |
| 404 | `not_found` | The captioning does not exist, or belongs to another requester (to cancel or retry, whatever the scopes); the captioning has no such language; or the route does not exist | No | Check the `uuid` and the language, or use a key with `captionings:read_all` |
| 404 | `content_not_kept` | `GET .../languages/{language}/content` for a language whose text is no longer kept: it was stored or failed and no retry can need it (`content_kept: false`) | No | Read the caption from the file manager |
| 405 | `method_not_allowed` | The route does not take that method | No | Correct the method |
| 409 | `request_uuid_taken` | Another requester already used this `request.uuid`, or it belonged to a captioning that retention removed | No | Use another uuid |
| 409 | `captioning_in_progress` | The file already has a captioning that has not ended, from `waiting` to `publishing`, or in `needs_review`; `detail` says `The file already has a captioning in progress; cancel it or wait for it to end.` A retry answers it too when reopening its captioning would give the file two in progress | Yes, once it has ended | Wait for it to end, or cancel it |
| 409 | `language_not_failed` | `POST .../languages/{language}/retry` for a language that is not `failed`, also the second of two retries sent at the same time | No | Read the language; only a failed one is retried |
| 409 | `language_not_retryable` | The language is failed but cannot be retried: a review rejected it or its original, the text of the speech is no longer kept, or the captioning failed before that text existed (its transcription failed) | No | Ask for the captioning of the file again, with a new `request.uuid` |
| 409 | `not_in_review` | A decision of a review (`approve`, `retranscribe`, `reject`) about a captioning that is not in `needs_review`, or that another decision moved first | No | Read the captioning; only one in `needs_review` takes a decision |
| 409 | `auto_captions_exist` | `EXISTING_AUTO_CAPTIONS=keep` and this service already stored automatic captions of the file | No | Send `"force": true` to caption it again |
| 413 | `payload_too_large` | The body is larger than `BODY_LIMIT_BYTES` | No | Send a smaller body |
| 415 | `unsupported_media_type` | The body is not sent as JSON, such as `text/plain` | No | Send `content-type: application/json` |
| 422 | `too_many_languages` | More target languages than `MAX_TARGETS`, counting `DEFAULT_TARGET_LANGUAGES` when none were given | No | Ask for fewer languages |
| 429 | `rate_limited` | More than `RATE_LIMIT_PER_MINUTE` calls in a minute from this identity or address | Yes, later | Slow down |
| 500 | `internal_error` | An unexpected error; the API writes it to its log | Yes | Tell whoever runs the service if it repeats |

`GET /health/ready` answers `503` with a JSON body of its own, `{"status": "unavailable", "checks": {"database": "unavailable"}}`, not with a problem.

## Reasons a captioning fails

A captioning that ends `failed` has `failure`:

```json
{ "stage": "file_manager", "reason_code": "file_manager_no_audio", "message": "No rendition of the file has audio.", "retryable": false }
```

| Field | Meaning |
|---|---|
| `stage` | The stage it failed in: `request`, `file_manager`, `transcription`, `translation`, `publication`, `review` (a person rejected it) or `captioning` (this service itself) |
| `reason_code` | A stable code, always `<stage>_<cause>`. Codes built from another service's code are that code under the stage, cut at 80 characters |
| `message` | What happened, in words |
| `retryable` | Whether asking again for the captioning of the file, with a new `request.uuid`, may succeed. Nothing is retried because of it |

The same object is in the event `captioning_failed`. `retryable` follows one rule: it is `true` for the causes that pass (a service unavailable or busy, a deadline, attempts spent, a cancellation nobody here asked for, a captioning of the file in progress) and for failures the other service declares retryable, and `false` for the rest.

| `reason_code` | Meaning | Retryable | What to do |
|---|---|---|---|
| `request_auto_captions_exist` | An order `caption_file` without `force` for a file whose automatic captions are kept (`EXISTING_AUTO_CAPTIONS=keep`) | No | Send the order with `force: true` |
| `request_captioning_in_progress` | An order `caption_file` for a file that already had a captioning in progress | Yes | Wait for it to end, or cancel it, and send a new order |
| `request_too_many_languages` | An order `caption_file` with more target languages than `MAX_TARGETS` | No | Ask for fewer languages |
| `file_manager_no_audio` | No rendition of the file has audio | No | Nothing to caption |
| `file_manager_not_found` | The file manager answered `404` or `410`: the file does not exist | No | Check the `uuid` of the file |
| `file_manager_rejected` | The file manager refused a call through its API with `400` or `422` | No | See the message |
| `file_manager_unavailable` | The API of the file manager did not answer, or failed, after every attempt | Yes | Check the file manager and `FILE_MANAGER_URL` |
| `file_manager_<code>` | With the file manager on the bus: it refused `issue_read_grant` with that code. A retryable refusal is tried again first, up to `MEDIA_GRANT_RENEWALS` times | Its own | See the documentation of the file manager service |
| `file_manager_file_failed` | The file manager gave the file up (`file_failed`, or a read of the file through its API found it `failed`): its content will never be available. The message names the reason, such as `provider_processing_failed` | No | Upload the content again as a new file |
| `file_manager_file_expired` | The content of the file never arrived before its upload closed (`file_expired`, or `expired` through the API) | No | Upload the content again |
| `file_manager_file_deleted` | The file was deleted before the captioning started (the API answered `410`, or `file_deleted` was heard first). A captioning in progress when the file is deleted is canceled instead | No | Nothing to caption |
| `file_manager_file_not_available` | With the file manager on the bus, it refused the grant with `file_not_available` and the events did not tell whether the file failed or expired | No | See the file in the file manager |
| `file_manager_timeout` | The file manager did not answer for a read grant, or the file did not become available, before the deadline of `waiting`, even after the order was sent again | Yes | Check the file manager and its queue |
| `file_manager_order_undelivered` | No queue took `issue_read_grant` after `OUTBOX_ORDER_MAX_ATTEMPTS` | Yes | Check that the file manager is subscribed |
| `transcription_media_access_denied` | The transcription service could not read the address of the grant, after `MEDIA_GRANT_RENEWALS` renewals | Yes | Raise `MEDIA_GRANT_SECONDS`; check the allowed media hosts of the transcription service |
| `transcription_<code>` | The transcription was rejected or failed with that code (`transcription_failed`, or found `rejected` or `failed` by polling) | Its own when `failure.side` is `requester`; also yes for a cause that passes when it is `service` | See the documentation of the transcription service |
| `transcription_canceled` | The transcription service canceled the transcription without this service asking | Yes | Ask again |
| `transcription_timeout` | Nothing moved the captioning in `transcription_requested` or `transcribing` before its deadline, even after `transcribe_media` was sent again | Yes | Check the transcription service and its queue; raise `TIMEOUT_TRANSCRIPTION_*_SECONDS` if its queue is that long |
| `transcription_order_undelivered` | No queue took `transcribe_media` or `provide_media` after `OUTBOX_ORDER_MAX_ATTEMPTS` | Yes | Check that the transcription service is subscribed |
| `transcription_result_mismatch` | The parts of the transcript did not match the fingerprint the transcription service gave | Yes | Ask again; if it repeats, report it to whoever runs the transcription service |
| `transcription_option_unsupported` | The model of the transcription service cannot honour an option a review asked for when it sent the captioning back (`transcript_mode`, or a `region_max_seconds` outside the bounds of the model) | No | Ask for the captioning again: a new one starts without the options |
| `transcription_not_found`, `transcription_rejected`, `transcription_unavailable` | Through its API, the transcription service answered `404`/`410`, refused the request, or did not answer after every attempt | No, no, yes | Check `TRANSCRIPTION_URL` and the service |
| `translation_not_found`, `translation_rejected`, `translation_unavailable` | The same, for the translation service | As above | Check `TRANSLATION_URL` and the service |
| `translation_timeout`, `translation_order_undelivered` | Only when the translation fails every language: see the reasons of a language below | Yes | As below |
| `publication_<cause>` | The captioning failed while storing its languages: the file is gone (`publication_file_not_found`), or every language failed to be stored and the strongest reason is this one | Depends | See the reasons of a language |
| `review_rejected` | A person with `captionings:review` rejected the captioning while it waited for a review, and no language had been stored; its held languages were not stored | No | Ask again with a new `request.uuid` when the medium is fixed |
| `captioning_retries_exhausted`, `captioning_internal_error` | A job of this service failed until it ran out of attempts, such as a database error | Yes, once the cause is fixed | Read the log of the worker |
| `captioning_timeout` | A job of this service did not move the captioning before its deadline (for example the worker was stopped for hours) | Yes | Check the worker |
| `captioning_no_track_stored` | No language was stored or kept and none of them says why | No | Read the log of the worker |

When no language was stored or kept, the captioning fails with the reason of its strongest language: the original's when it failed by itself, otherwise the first failed translation by language; the message names the language.

## Reasons a language fails

A language that fails has its own `failure`, the object above with `cause`: `track` when it failed by itself and the captioning went on with the others, `captioning` when the captioning failed or was canceled while the language was open. It appears in `languages[].failure`, in the event `caption_failed` and, as `reason_code`, in the language list of `captioning_completed`. Its `retryable` is always `false`, since it speaks of asking again for the whole captioning: a failed language is asked for again on its own with `POST /v1/captionings/{uuid}/languages/{language}/retry` (see [Retry a language](page:guides/retry-a-language)), whatever its reason, except `review_rejected`.

| `reason_code` | Meaning | What to do |
|---|---|---|
| `translation_<code>` | The translation into that language failed with that code, such as `translation_pair_unsupported` | See the documentation of the translation service |
| `translation_failed` | The translation ended without saying why for that language | Ask again |
| `translation_not_reported` | The translation ended without naming that language at all | Ask again; report it to whoever runs the translation service |
| `translation_canceled` | The translation service canceled the translation without this service asking | Ask again |
| `translation_timeout` | The translation did not move before the deadline of `translation_requested` or `translating`, even after `translate_content` was sent again | Check the translation service and its queue |
| `translation_result_mismatch` | The parts of that language did not match their fingerprint | Ask again |
| `translation_source_not_kept` | A retry of the language found the text of the original no longer kept | Ask for the captioning of the file again |
| `translation_content_too_large` | The text to translate does not fit in one `translate_content` of `EVENT_MAX_BYTES`; it was not sent, and the original track is stored all the same | Raise `EVENT_MAX_BYTES` here and in the translation service, or use `SERVICES_TRANSPORT=api` |
| `publication_rejected` | The file manager did not accept the caption through its API (`400`/`422`) | See the message |
| `publication_invalid_attachment`, `publication_superseded`, `publication_exists`, `publication_invalid_order` | On the bus, the file manager refused the caption with `attachment_refused` and a reason its contract marks not retryable: the same order would be refused again, so it is not sent again | See the message |
| `publication_retries_exhausted` | The store was refused as retryable or failed every time it was tried (five times on the bus, `WORKER_MAX_ATTEMPTS` through the API) | Check the file manager |
| `publication_unavailable` | Storing the track through the API of the file manager did not get through | Check the file manager |
| `publication_timeout` | No answer to the store before the deadline of `publishing` | Check the file manager |
| `publication_order_undelivered` | No queue took `store_attachment` after `OUTBOX_ORDER_MAX_ATTEMPTS` | Check that the file manager is subscribed |
| `publication_caption_too_large` | The caption does not fit in one `store_attachment` of `EVENT_MAX_BYTES`; it was not sent | Raise `EVENT_MAX_BYTES` (the file manager takes captions of up to 5 MiB), or use `FILE_MANAGER_TRANSPORT=api` |
| `review_rejected` | A review rejected the held text of the language; it cannot be retried | Ask for the captioning of the file again |
| `captioning_canceled` (`cause: captioning`) | The captioning was canceled while the language was open (its status is then `canceled`, not `failed`); a store that answers afterwards still records the language `stored` | Nothing |

A captioning ends `completed` when every language ended and at least one was stored or kept, whatever happened to the others, and `failed` when none was. `completed_with_failures` is no longer used: the captionings that had it were moved to `completed`, with the reason in their history.

## Messages refused on the bus

A message the subscriber cannot use is acknowledged, logged and never retried; no event answers it. The log lines and their causes are listed in [Troubleshooting](page:guides/troubleshooting).
