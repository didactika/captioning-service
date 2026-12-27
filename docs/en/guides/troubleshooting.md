---
title: Troubleshooting
summary: From a symptom to its cause and what to do, for the API, the start of the processes, captionings that do not move or fail, tracks, automatic captioning and the messages on the bus.
order: 100
---

Find the symptom in the table, then read the section it points to. The codes are explained in [Errors](page:reference/errors); the logs and the queue in [Operations](page:guides/operations).

| Symptom | Most likely cause | Section |
|---|---|---|
| A process stops right after starting | A variable is missing or wrong, or a key file is missing | Start-up |
| `401` on every call | The key is wrong, revoked, expired, or the keys file was not read | API |
| Captionings stay `waiting` | No worker, the file is not available yet, or the read grant asked while waiting does not arrive | Stuck in `waiting` |
| Captionings stay `transcribing` | The transcription service is slow, did not get the order, cannot read the address, or its events do not arrive | Stuck in `transcribing` |
| Captionings stay `translating` with tracks `pending` or `ready` | The translation service or the file manager do not answer, or their events do not arrive | Stuck in `translating` |
| Captionings stay `needs_review` | The transcription or a translation reported something to check, and nobody decided yet | Review |
| Captionings fail | See `failure.reason_code` | Failures |
| A track is `kept` instead of `stored` | A caption of a person had that key | Tracks |
| New files are not captioned | Automatic captioning off, subscriber not bound, or the file is not taken | Automatic captioning |
| Messages are rejected or ignored | Signatures, sealed fields or schemas | Messages |

## Start-up

A process that cannot use its environment stops at once and lists every problem:

```text
The worker environment is not usable:
  FILE_MANAGER_TRANSPORT=api needs FILE_MANAGER_URL
```

| Message | Cause | What to do |
|---|---|---|
| `set AUTH_KEYS_FILE, AUTH_JWT_ISSUER or both: nobody could call the API` | The API has no way to check a credential | Set at least one |
| `AUTH_JWT_AUDIENCE is required with AUTH_JWT_ISSUER`, `AUTH_JWT_JWKS_URL or AUTH_JWT_PUBLIC_KEY_FILE is required with AUTH_JWT_ISSUER` | Tokens half configured | Complete them |
| `PUBLIC_BASE_URL: …` | Missing or not an `http(s)` address | Set the address the API is reached at |
| `CAPTION_KEY_TEMPLATE must contain {language}…` | The template would give every language the same key | Put `{language}` in it |
| `CAPTION_KEY_TEMPLATE must give keys of letters, digits, _ . : -…` | The template gives keys the file manager does not accept, for example with `{language_name}` or spaces | Use only `{language}` and those characters |
| `FILE_MANAGER_TRANSPORT=api needs FILE_MANAGER_URL` | The file manager through its API without its address | Set it, or use `bus` |
| `EVENT_SIGNATURE_CHECK needs EVENT_TRUSTED_KEYS_FILE`, `EVENT_ENCRYPTION_CHECK needs EVENT_ENCRYPTION_KEY_FILE` | A check without its keys | Set the file, or the check to `off` |
| `EVENT_… (<file>) could not be read: …` | A file of message keys is missing or malformed | Check the path and the content: PEM keys, or `{"keys": [...]}` |
| `SERVICES_TRANSPORT=api needs TRANSCRIPTION_URL`, `… needs TRANSLATION_URL` (also with `both`) | An API transport without the address of its service | Set the address, or use `bus` |
| `EVENTS_ENABLED=false stops every order on the bus: …` | Events are off while a transport still uses orders | Turn events on, or set `SERVICES_TRANSPORT=api` and `FILE_MANAGER_TRANSPORT=api` |
| `ENOENT … file-manager-key` (or transcription, translation) in the worker | A `*_KEY_FILE` that is read points at a file that does not exist. The transcription and translation keys are read when `SERVICES_TRANSPORT` uses their APIs; the file manager key whenever `FILE_MANAGER_URL` is set | Create the file, or fix the path |
| `FILE_MANAGER_REVOKES_BY_BUS needs FILE_MANAGER_TRANSPORT=bus: …` | Revoking by orders is on while the file manager is reached through its API | Turn it off, or set `FILE_MANAGER_TRANSPORT=bus` |
| `DATABASE_URL: must be a PostgreSQL address` | The address does not start with `postgres://` or `postgresql://` | Correct it |
| `RABBITMQ_URL: must be an amqp:// or amqps:// address` | The subscriber or the publisher have no broker | Set it, or do not run them |

## API

| Answer | Cause | What to do |
|---|---|---|
| `401 unauthorized` for a key that worked | It was removed, disabled or expired, or its file was replaced by one that cannot be read and the API kept the previous keys | Read the log of the API for `Loaded N service keys` or `The keys file could not be read` |
| `401` for a token | Wrong issuer, audience, algorithm or key; expired; no `sub` | Compare the token with the `AUTH_JWT_*` variables |
| `403 insufficient_scope` | The credential lacks the scope named in `detail` | Use another credential |
| `404 not_found` for a captioning that exists | It belongs to another requester: an order (`order`), a new file (`file-manager`) or another key | Use a key with `captionings:read_all` |
| `409 request_uuid_taken` | Another requester used that `request.uuid`, or it belonged to a captioning that retention removed | Use another uuid |
| `409 captioning_in_progress` | The file already has a captioning in progress (`waiting` to `publishing`, or `needs_review`) | Wait for it to end, or cancel it |
| `409 auto_captions_exist` | `EXISTING_AUTO_CAPTIONS=keep` and the file has automatic captions stored by this service | Send `"force": true` |
| `422 too_many_languages` | More than `MAX_TARGETS` languages, counting `DEFAULT_TARGET_LANGUAGES` when none were given | Ask for fewer, or check `DEFAULT_TARGET_LANGUAGES` |
| `429 rate_limited` | More than `RATE_LIMIT_PER_MINUTE` calls in a minute | Slow down; behind a proxy, check `TRUST_PROXY` so that clients are not counted as one address |
| `503` on `/health/ready` | The API cannot reach the database | Check `DATABASE_URL` and the database |

## Stuck in `waiting`

A captioning in `waiting` has not been sent to the transcription service yet. `transcription.uuid` is `null`. The rows about the read grant apply here when the grant is asked before the order (`TRANSCRIPTION_MEDIA_ON_DEMAND=false`, or the transcription service through its API); with the medium given on demand, the same causes stop the captioning in `transcription_requested`.

| Cause | How to tell | What to do |
|---|---|---|
| The file is not available yet: its upload or its processing has not finished | `waiting_on` is `file_manager.file` | Wait; the worker looks again every 30 seconds, until the deadline of the stage |
| No worker runs | `CAPTIONING_START` pending and none processing | Start the worker |
| No publisher runs, with the file manager on the bus | The outbox grows; the file manager never receives `issue_read_grant` | Start the publisher (in Compose, the profile `events`) |
| The file manager does not take the order | Nothing arrives there | Check that both use the same exchange, that `FILE_MANAGER_EVENT_NAMESPACE` is its namespace, and that it trusts the signing key of this service if it checks signatures |
| The answer `read_grant_issued` does not arrive here | The subscriber is not running, `FILE_MANAGER_TRANSPORT` differs between the worker and the subscriber, or the answer names another `requester` than `EVENT_NAMESPACE` and is ignored | Run the subscriber with the same configuration as the worker |
| The answer is rejected | The subscriber logs `Rejected the message file-manager.read_grant_issued …` | A signature not trusted, a sealed address that no key of `EVENT_ENCRYPTION_KEY_FILE` opens, or an address in clear with `EVENT_ENCRYPTION_CHECK=require`. Fix the keys, then wait for the order to be sent again at the deadline, or cancel the captioning and ask again |
| The file manager refused with a retryable reason | The history shows no change; the next try is one minute later, up to `MEDIA_GRANT_RENEWALS` times | Wait; it fails with `file_manager_<code>` after the last one |
| The file manager is busy or failing, through its API | `CAPTIONING_START` retrying; failed calls to `file-manager` in the metrics | Fix the file manager; the job goes on by itself |

## Stuck in `transcribing`

`transcription.uuid` is set and the status is `transcription_requested` or `transcribing`: read that request in the transcription service.

| Cause | How to tell | What to do |
|---|---|---|
| The transcription is long or queued there | The transcription service shows it queued or in progress; `transcription_requested` for a long time is a long queue | Wait. Long media take as long as their transcription; look at its queue and engine capacity |
| The order did not reach the transcription service | It does not know the `uuid` | Check the publisher, the exchange, `TRANSCRIPTION_EVENT_NAMESPACE`, and that it trusts this service's key if it checks signatures |
| Its events do not reach this service | It shows the transcription completed or failed | Check that the subscriber runs and that the namespaces match; the subscriber may have rejected them (see Messages). With `SERVICES_TRANSPORT=bus`, the deadline of the stage sends the order again once and then fails it with `transcription_timeout`; with `both`, the API is polled too |
| It cannot read the address | It failed with a refusal of the host or of access | Add the hosts of the file manager and of its storage provider to its list of allowed media hosts; see [Connect the three services](page:guides/connect-the-three-services) |
| The original track waits to be stored | `languages` holds the original `ready` and no language to translate | See Tracks |

## Stuck in `translating`

| Cause | How to tell | What to do |
|---|---|---|
| It waits in the queue of the translation service | `translation_requested` for a long time | Normal with a long queue; look at the queue and engine capacity of the translation service |
| The translation is in progress there | `translation.uuid` shows it in progress in the translation service | Wait |
| Its events do not reach this service | It shows the translation ended | As for transcription |
| Tracks stay `storing` | The file manager has not answered `store_attachment` | Check the file manager and its events; past `TIMEOUT_PUBLISHING_SECONDS` the store is sent again once, then the tracks fail with `publication_timeout` |
| Tracks stay `ready` | `TRACK_PUBLICATION` is retrying through the API of the file manager | Check the file manager and the queue |
| Captionings in progress for days | A message lost, or a service that stopped answering | Read `waiting_on` and `deadline_at`: past the deadline the worker sends the order again once and then fails the stage with `<stage>_timeout`. Messages that failed in the subscriber are in its dead queue: send them back with `node dist/main.replay.js` |

## Review

| Symptom | Cause | What to do |
|---|---|---|
| Stays `needs_review` for days | Nothing times it out: it waits for a person | List them with `GET /v1/captionings?status=needs_review`, read `review`, and approve, retranscribe or reject them with a key with `captionings:review`. See [Review a captioning](page:guides/review-a-captioning) |
| `409 not_in_review` | The captioning is not in `needs_review`, or another decision moved it first | Read it again |
| `403 insufficient_scope` on a decision | The key lacks `captionings:review` | Use a key with it |

## Failures

| `reason_code` | Cause | What to do |
|---|---|---|
| `file_manager_no_audio` | No rendition of the file has audio | Nothing to caption; check the file in the file manager |
| `file_manager_not_found` | The file does not exist, or was deleted | Check the `uuid` |
| `file_manager_rejected` | The file manager refused a call: often a key without `files:read`, `grants:create` or `attachments:write` | Check the key and its scopes |
| `file_manager_<code>` | The file manager refused the order `issue_read_grant` with that code | Read its code in the documentation of the file manager service |
| `file_manager_unavailable` | Its API did not answer after every attempt | Check the file manager and `FILE_MANAGER_URL` |
| `transcription_media_access_denied` | The address stopped working after `MEDIA_GRANT_RENEWALS` renewals | Raise `MEDIA_GRANT_SECONDS` if transcriptions wait long before they read; check the allowed hosts of the transcription service |
| `transcription_<code>` | The transcription failed with that code | Read its code in the documentation of the transcription service |
| `transcription_rejected`, `transcription_unavailable`, `translation_rejected`, `translation_unavailable` | Through their API: refused (often a key or its scopes) or not answering | Check the address, the key and the service |
| `transcription_result_mismatch` | The parts of the transcript did not match their fingerprint | Ask again; if it repeats, report it to whoever runs the transcription service |
| `<stage>_timeout` | Nothing moved the captioning before the deadline of its stage, not even after its order was sent again | Check the service of that stage and its queue; raise `TIMEOUT_<STATUS>_SECONDS` if its queue is that long |
| `<stage>_order_undelivered` | No queue took the order of the stage after `OUTBOX_ORDER_MAX_ATTEMPTS` | Check that the receiver is deployed and subscribed |
| `publication_file_not_found` | The file was gone when its tracks were stored | Nothing to caption |
| `request_auto_captions_exist` | An order without `force` with `EXISTING_AUTO_CAPTIONS=keep` | Send the order with `force: true` |
| `request_captioning_in_progress` | An order for a file that already had a captioning in progress | Wait for that one to end, or cancel it, and send the order again with a new `request.uuid` |
| `request_too_many_languages` | An order with more target languages than `MAX_TARGETS` | Ask for fewer languages |
| `captioning_retries_exhausted`, `captioning_internal_error` | A job kept failing for another reason, such as a database error | Read the log of the worker for the errors of that job |

When no language was stored or kept, the captioning fails with the reason of its strongest language, listed below. When at least one was, it ends `completed` and each failed language keeps its own reason.

A language that fails alone (it publishes `caption_failed` and may be retried):

| `reason_code` | Cause |
|---|---|
| `translation_pair_unsupported` | The translation service cannot translate the language of the speech into that language |
| `translation_<code>` | The translation into that language failed with that code |
| `translation_not_reported` | The translation ended without naming that language |
| `translation_result_mismatch` | The parts of that language did not match their fingerprint |
| `translation_timeout`, `publication_timeout` | Nothing moved it before the deadline of its stage |
| `publication_rejected` | The file manager did not accept the caption |
| `publication_unavailable`, `publication_retries_exhausted` | Its publication ran out of attempts |

## Tracks

| Symptom | Cause | What to do |
|---|---|---|
| A captioning is `completed` but a language is `failed` | That language failed alone; the others were stored | Read its `failure`, fix the cause and retry it with `POST /v1/captionings/{uuid}/languages/{language}/retry`; list them all with `?language_status=failed` |
| A retry answers `409 language_not_retryable` | A review rejected the text, the text of the speech is no longer kept, or the transcription failed and there is no text | Ask for the captioning of the file again with a new `request.uuid` |
| A retry answers `409 captioning_in_progress` | The file has another captioning in progress, which reopening this one would contradict | Wait for it to end, or cancel it |
| A retried language failed again | The cause is still there; `attempts` counts the retries and `history` each failure | Read `failure` and the documentation of the service of its stage |
| `.../content` answers `404 content_not_kept` | The text is no longer kept: the language was stored, or nothing failed | Read the caption from the file manager |
| A consumer still waits for `completed_with_failures` | That status is no longer produced, and the old rows were moved to `completed` | Treat `completed` as the end, and read the outcome of each language in `languages` or `captioning_completed` |
| A track is `kept` | A caption with the origin `manual` holds its key in the file manager | Nothing: the caption of a person is never replaced. Remove it in the file manager first if the automatic one should be there |
| The tracks have other names than expected | `CAPTION_KEY_TEMPLATE` or `CAPTION_LABEL_TEMPLATE` changed; tracks written before keep their old names | Remove the old ones in the file manager if they are no longer wanted |
| A track is labelled `und (auto)` | The language of the speech was unknown (`und`) | Give `source_language`, or check why the transcription found no language |
| An automatic caption was replaced | `EXISTING_AUTO_CAPTIONS=replace`, the default | Use `keep` to caption a file again only with `force` |

## Automatic captioning

See [Caption every new medium](page:guides/caption-every-new-medium) for the conditions. In short: `AUTO_CAPTION=true`, the subscriber bound to `file-manager.file_available` on the same exchange, a media type that begins with a prefix of `CAPTION_MEDIA_TYPES`, a rendition with audio, no captioning in progress of the file, and, with `keep`, no automatic captions stored before.

## Messages

| Log line of the subscriber | Cause | What to do |
|---|---|---|
| `Ignored the order <type> <id>: <field>: <problem>` | The message does not follow its schema, or holds what the service cannot store: a NUL character or broken UTF-16 anywhere, the nil uuid as a file, a file name over 1024 characters, a provider over 40 or an `external_id` over 255, a language over 16, a part whose `index` is not lower than its `count`, a negative time | Correct the sender. The message is not retried |
| `Rejected the message <type> <id>: it is not signed` | `EVENT_SIGNATURE_CHECK=require` and the message has no signature | Have the sender sign, or use `verify` meanwhile |
| `… it is signed by an unknown key (<fingerprint>)` | The key is not in `EVENT_TRUSTED_KEYS_FILE` | Add the entry of the sender and restart the subscriber |
| `… its signature by <name> does not hold` | The message was changed, or signed over another body or type | Check the sender; see the signing rules in [Sign and seal the messages](page:guides/sign-and-seal-messages) |
| `… <name> may not sign <type>` | The `types` of that key do not include this type | Add the type to its entry |
| `… a sealed field could not be opened: …` | No key of `EVENT_ENCRYPTION_KEY_FILE` opens the field, or it was sealed for another type or path | Give the file manager the current public key of this service |
| `… fields expected sealed came in clear: grant.url` | `EVENT_ENCRYPTION_CHECK=require` and the file manager did not seal the address | Give the file manager the public key of this service, or use `off` meanwhile |

A rejected or ignored message is acknowledged and never retried; nothing is stored for it. If it was an answer to this service, the captioning it concerned stays where it was until the deadline of its stage: the order is then sent again once, and after that the stage fails with `<stage>_timeout`. Fix the cause, and cancel the captioning and ask again if you do not want to wait.

Messages that could not be stored go to `ORDER_RETRY_QUEUE` (`captioning.inbox.retry` by default) and, after `ORDER_MAX_ATTEMPTS`, to `ORDER_DEAD_LETTER_QUEUE` (`captioning.inbox.dead` by default); see [Operations](page:guides/operations).
