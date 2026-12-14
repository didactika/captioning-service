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
| Captionings stay `waiting` | No publisher, no answer from the file manager, the in-flight limit, or a rejected answer | Stuck in `waiting` |
| Captionings stay `transcribing` | The transcription service is slow, did not get the order, cannot read the address, or its events do not arrive | Stuck in `transcribing` |
| Captionings stay `translating` with tracks `pending` or `ready` | The translation service or the file manager do not answer, or their events do not arrive | Stuck in `translating` |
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
| `ENOENT … file-manager-key` (or transcription, translation) in the worker | The transport of that service uses its API and its `*_KEY_FILE` points at a file that does not exist. Keys are read only when their transport uses them | Create the file, or fix the path |
| `DATABASE_URL: must be a PostgreSQL address` | The address does not start with `postgres://` or `postgresql://` | Correct it |
| `RABBITMQ_URL: must be an amqp:// or amqps:// address` | The subscriber or the publisher have no broker | Set it, or do not run them |

## API

| Answer | Cause | What to do |
|---|---|---|
| `401 unauthorized` for a key that worked | It was removed, disabled or expired, or its file was replaced by one that cannot be read and the API kept the previous keys | Read the log of the API for `Loaded N service keys` or `The keys file could not be read` |
| `401` for a token | Wrong issuer, audience, algorithm or key; expired; no `sub` | Compare the token with the `AUTH_JWT_*` variables |
| `403 insufficient_scope` | The credential lacks the scope named in `detail` | Use another credential |
| `404 not_found` for a captioning that exists | It belongs to another requester: an order (`order`), a new file (`file-manager`) or another key | Use a key with `captionings:read_all` |
| `409 request_uuid_taken` | Another requester used that `request.uuid` | Use another uuid |
| `409 captioning_in_progress` | The file already has a captioning `waiting`, `transcribing` or `translating` | Wait for it to end, or cancel it |
| `409 auto_captions_exist` | `EXISTING_AUTO_CAPTIONS=keep` and the file has automatic captions stored by this service | Send `"force": true` |
| `422 too_many_languages` | More than `MAX_TARGETS` languages, counting `DEFAULT_TARGET_LANGUAGES` when none were given | Ask for fewer, or check `DEFAULT_TARGET_LANGUAGES` |
| `429 rate_limited` | More than `RATE_LIMIT_PER_MINUTE` calls in a minute | Slow down; behind a proxy, check `TRUST_PROXY` so that clients are not counted as one address |
| `503` on `/health/ready` | The API cannot reach the database | Check `DATABASE_URL` and the database |

## Stuck in `waiting`

A captioning in `waiting` has not been sent to the transcription service yet. `transcription.uuid` is `null`.

| Cause | How to tell | What to do |
|---|---|---|
| The in-flight limit of transcription is reached | `GET /v1/captionings?status=transcribing` lists `TRANSCRIPTION_MAX_IN_FLIGHT` captionings; `CAPTIONING_START` pending in the queue | Wait, or raise the limit if the transcription service can take more |
| No worker runs | `CAPTIONING_START` pending and none processing | Start the worker |
| No publisher runs, with the file manager on the bus | The outbox grows; the file manager never receives `issue_read_grant` | Start the publisher (in Compose, the profile `events`) |
| The file manager does not take the order | Nothing arrives there | Check that both use the same exchange, that `FILE_MANAGER_EVENT_NAMESPACE` is its namespace, and that it trusts the signing key of this service if it checks signatures |
| The answer `read_grant_issued` does not arrive here | The subscriber is not running, `FILE_MANAGER_TRANSPORT` differs between the worker and the subscriber, or the answer names another `requester` than `EVENT_NAMESPACE` and is ignored | Run the subscriber with the same configuration as the worker |
| The answer is rejected | The subscriber logs `Rejected the message file-manager.read_grant_issued …` | A signature not trusted, a sealed address that no key of `EVENT_ENCRYPTION_KEY_FILE` opens, or an address in clear with `EVENT_ENCRYPTION_CHECK=require`. Fix the keys; the captioning stays `waiting` and must be canceled and asked for again |
| The file manager refused with a retryable reason | The history shows no change; the next try is one minute later, up to `MEDIA_GRANT_RENEWALS` times | Wait; it fails with `file_manager_<code>` after the last one |
| The file manager is busy or failing, through its API | `CAPTIONING_START` retrying; failed calls to `file-manager` in the metrics | Fix the file manager; the job goes on by itself |

## Stuck in `transcribing`

`transcription.uuid` is set: read that request in the transcription service.

| Cause | How to tell | What to do |
|---|---|---|
| The transcription is long or queued there | The transcription service shows it in progress | Wait. Long media take as long as their transcription |
| The order did not reach the transcription service | It does not know the `uuid` | Check the publisher, the exchange, `TRANSCRIPTION_EVENT_NAMESPACE`, and that it trusts this service's key if it checks signatures |
| Its events do not reach this service | It shows the transcription completed or failed | Check that the subscriber runs and that the namespaces match; the subscriber may have rejected them (see Messages). With `SERVICES_TRANSPORT=bus` nothing recovers a lost answer: cancel and ask again, or use `both` |
| It cannot read the address | It failed with a refusal of the host or of access | Add the hosts of the file manager and of its storage provider to its list of allowed media hosts; see [Connect the three services](page:guides/connect-the-three-services) |
| The original track waits to be stored | `tracks` holds the original track `ready` and no language to translate | See Tracks |

## Stuck in `translating`

| Cause | How to tell | What to do |
|---|---|---|
| The in-flight limit of translation was reached before | It was `transcribing` a long time with `TRANSCRIPT_READY` pending | Normal; raise `TRANSLATION_MAX_IN_FLIGHT` if the translation service can take more |
| The translation is in progress there | `translation.uuid` shows it in progress in the translation service | Wait |
| Its events do not reach this service | It shows the translation ended | As for transcription |
| Tracks stay `ready` | The file manager has not answered `store_attachment`, or `TRACK_PUBLICATION` is retrying through its API | Check the file manager, its events and the queue |

## Failures

| `reason_code` | Cause | What to do |
|---|---|---|
| `no_audio` | No rendition of the file has audio | Nothing to caption; check the file in the file manager |
| `file_manager_not_found` | The file does not exist, or was deleted | Check the `uuid` |
| `file_manager_rejected` | The file manager refused a call: often a key without `files:read`, `grants:create` or `attachments:write` | Check the key and its scopes |
| `file_manager_<code>` | The file manager refused the order `issue_read_grant` or `store_attachment` with that code | Read its code in the documentation of the file manager service |
| `file_manager_unavailable` | Its API did not answer after every attempt | Check the file manager and `FILE_MANAGER_URL` |
| `transcription_media_access_denied` | The address stopped working after `MEDIA_GRANT_RENEWALS` renewals | Raise `MEDIA_GRANT_SECONDS` if transcriptions wait long before they read; check the allowed hosts of the transcription service |
| `transcription_<code>` | The transcription failed with that code | Read its code in the documentation of the transcription service |
| `transcription_rejected`, `transcription_unavailable`, `translation_rejected`, `translation_unavailable` | Through their API: refused (often a key or its scopes) or not answering | Check the address, the key and the service |
| `result_mismatch` | The parts of the transcript did not match their fingerprint | Ask again; if it repeats, report it to whoever runs the transcription service |
| `no_track_stored` | Every track failed | Read the `failure` of each track |
| `auto_captions_exist` | An order without `force` with `EXISTING_AUTO_CAPTIONS=keep` | Send the order with `force: true` |
| `captioning_in_progress` | An order for a file that already had a captioning in progress | Wait for that one to end, or cancel it, and send the order again with a new `request.uuid` |
| `too_many_languages` | An order with more target languages than `MAX_TARGETS` | Ask for fewer languages |
| `retries_exhausted` | A job kept failing for another reason, such as a message larger than `EVENT_MAX_BYTES` or a database error | Read the log of the worker for the errors of that job |

A track that fails alone:

| `reason_code` | Cause |
|---|---|
| `translation_pair_unsupported` | The translation service cannot translate the language of the speech into that language |
| `translation_<code>` | The translation into that language failed with that code |
| `result_mismatch` | The parts of that language did not match their fingerprint |
| `file_manager_unavailable`, `retries_exhausted` | Its publication ran out of attempts |

## Tracks

| Symptom | Cause | What to do |
|---|---|---|
| A track is `kept` | A caption with the origin `manual` holds its key in the file manager | Nothing: the caption of a person is never replaced. Remove it in the file manager first if the automatic one should be there |
| The tracks have other names than expected | `CAPTION_KEY_TEMPLATE` or `CAPTION_LABEL_TEMPLATE` changed; tracks written before keep their old names | Remove the old ones in the file manager if they are no longer wanted |
| A track is labelled `und (auto)` | The language of the speech was unknown (`und`) | Give `source_language`, or check why the transcription found no language |
| An automatic caption was replaced | `EXISTING_AUTO_CAPTIONS=replace`, the default | Use `keep` to caption a file again only with `force` |

## Automatic captioning

See [Caption every new medium](page:guides/caption-every-new-medium) for the conditions. In short: `AUTO_CAPTION=true`, the subscriber bound to `file-manager.file_available` on the same exchange, a media type that begins with a prefix of `CAPTION_MEDIA_TYPES`, a rendition with audio, no captioning in progress of the file, and, with `keep`, no automatic captions stored before.

## Messages

| Log line of the subscriber | Cause | What to do |
|---|---|---|
| `Ignored the order <type> <id>: <field>: <problem>` | The message does not follow its schema | Correct the sender. The message is not retried |
| `Rejected the message <type> <id>: it is not signed` | `EVENT_SIGNATURE_CHECK=require` and the message has no signature | Have the sender sign, or use `verify` meanwhile |
| `… it is signed by an unknown key (<fingerprint>)` | The key is not in `EVENT_TRUSTED_KEYS_FILE` | Add the entry of the sender and restart the subscriber |
| `… its signature by <name> does not hold` | The message was changed, or signed over another body or type | Check the sender; see the signing rules in [Events and orders](page:guides/events-and-orders) |
| `… <name> may not sign <type>` | The `types` of that key do not include this type | Add the type to its entry |
| `… a sealed field could not be opened: …` | No key of `EVENT_ENCRYPTION_KEY_FILE` opens the field, or it was sealed for another type or path | Give the file manager the current public key of this service |
| `… fields expected sealed came in clear: grant.url` | `EVENT_ENCRYPTION_CHECK=require` and the file manager did not seal the address | Give the file manager the public key of this service, or use `off` meanwhile |

A rejected or ignored message is acknowledged and never retried; nothing is stored for it. If it was an answer to this service, the captioning it concerned stays where it was: cancel it and ask again once the cause is fixed.

Messages that could not be stored go to `ORDER_RETRY_QUEUE` (`captioning.inbox.retry` by default) and, after `ORDER_MAX_ATTEMPTS`, to `ORDER_DEAD_LETTER_QUEUE` (`captioning.inbox.dead` by default); see [Operations](page:guides/operations).
