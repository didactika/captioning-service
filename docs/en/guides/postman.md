---
title: Postman
summary: How to call the service from Postman with the collection of the repository, setting the address and the key as collection variables, and what each folder and request does and answers.
order: 70
---

Postman is a desktop and web application for sending HTTP requests by hand. The repository ships a ready *collection* for it, a saved group of requests, written from the OpenAPI document of the service. This guide imports it and walks through the main requests. A *collection variable* is a value every request of the collection can use, written `{{name}}`.

## What you need

| What | Where to get it |
|---|---|
| The collection | [Postman collection](asset:postman/captioning-service.postman_collection.json), or `docs/_assets/postman/captioning-service.postman_collection.json` in the repository |
| The address of the service | For a local installation, `http://localhost:3000` |
| A service key | See [Authentication](page:guides/authentication). For every request of this guide it needs `captionings:read`, `captionings:write` and `operations:read`; the requests of a review also need `captionings:review` |
| The `uuid` of a file | An audio or video of the file manager the service is connected to |

The collection is written by `tools/build-postman.mjs` from `docs/api/openapi.yaml`. It holds one folder per group of operations of the contract, one request per operation and per example body, and every example answer of the contract saved with its request.

## 1. Import the collection

1. In Postman choose **Import**.
2. Select the file `captioning-service.postman_collection.json`.

Postman creates the collection "Captioning service API".

## 2. Set the address and the key

Open the collection and go to its **Variables** tab:

| Variable | Value | Meaning |
|---|---|---|
| `baseUrl` | `http://localhost:3000`, or the address of your deployment | Where the API answers. Every request starts with `{{baseUrl}}` |
| `key` | Your service key, `svk_…`, or a token | Empty in the file. Keep its value out of shared workspaces |

The collection already uses **Bearer Token** authorization with `{{key}}` as the token, and every request inherits it. The two health requests are marked to send no credential.

## 3. The folders and requests

| Folder | Request | Call | Scope |
|---|---|---|---|
| `captionings` | Ask for the captioning of a file | `POST /v1/captionings`, with only the file: the default languages | `captionings:write` |
| `captionings` | Ask for the captioning of a file (Speech in Spanish, into English and Portuguese) | `POST /v1/captionings`, with every option | `captionings:write` |
| `captionings` | Ask for the captioning of a file (Caption again, replacing the automatic captions it has) | `POST /v1/captionings`, with `force: true` | `captionings:write` |
| `captionings` | List captionings, newest first | `GET /v1/captionings` | `captionings:read` |
| `captionings` | Read a captioning: status, languages, the requests sent to the other services and its history | `GET /v1/captionings/:uuid` | `captionings:read` |
| `captionings` | Cancel a captioning in progress, and the work asked of the other services | `DELETE /v1/captionings/:uuid` | `captionings:write` |
| `captionings` | Read one language of a captioning: its uuid, status, history, failure and attempts | `GET /v1/captionings/:uuid/languages/:language` | `captionings:read` |
| `captionings` | Read the text of a language, in WebVTT, while the service keeps it | `GET /v1/captionings/:uuid/languages/:language/content` | `captionings:read` or `captionings:review` |
| `captionings` | Ask again for a failed language of a captioning | `POST /v1/captionings/:uuid/languages/:language/retry` | `captionings:write` |
| `captionings` | Approve a captioning that waits for a review: its held tracks are stored | `POST /v1/captionings/:uuid/approve` | `captionings:review` |
| `captionings` | Send a captioning that waits for a review back to the transcription | `POST /v1/captionings/:uuid/retranscribe` | `captionings:review` |
| `captionings` | Send a captioning that waits for a review back to the transcription (Transcribe again without the repetitions, in regions of at most 30 seconds) | `POST /v1/captionings/:uuid/retranscribe`, with `transcript_mode` and `region_max_seconds` | `captionings:review` |
| `captionings` | Reject a captioning that waits for a review: its held languages fail and nothing more is stored | `POST /v1/captionings/:uuid/reject` | `captionings:review` |
| `contracts` | The contract of this HTTP API, as JSON | `GET /v1/openapi.json` | `captionings:read` |
| `contracts` | The contract of this HTTP API, as YAML | `GET /v1/openapi.yaml` | `captionings:read` |
| `contracts` | The contract of the messages of the service, as JSON | `GET /v1/asyncapi.json` | `captionings:read` |
| `contracts` | The contract of the messages of the service, as YAML | `GET /v1/asyncapi.yaml` | `captionings:read` |
| `operations` | Work waiting and in progress, by job type | `GET /v1/operations/queue` | `operations:read` |
| `operations` | Metrics of the service | `GET /v1/operations/metrics` | `operations:read` |
| `operations` | The process is up | `GET /health/live` | None |
| `operations` | The process can serve | `GET /health/ready` | None |

Each request shows, in its description, what it does and the scope it needs. The examples of answers of the contract are saved under the first request of each operation, such as `201 waiting`, `409 inProgress` or `409 autoCaptionsExist`: open them to see what an answer looks like before you send anything.

## 4. Check the connection

Send **The process can serve**. It needs no key:

```json
{ "status": "ok", "checks": { "database": "ok" } }
```

Then send **Work waiting and in progress, by job type**. A `200` confirms that the key works and has `operations:read`. A `401` means the variable `key` is empty or wrong.

## 5. Ask for a captioning

Open **Ask for the captioning of a file**. Its body names only a file:

```json
{ "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" } }
```

Replace the `uuid` with the one of your file and send it. The answer is `201 Created` with the captioning in the status `waiting`. The body has no `request.uuid`, so each send asks for a new captioning; while the first is still in progress, a second send for the same file answers `409 captioning_in_progress`, because a file never has two captionings in progress.

The request **(Speech in Spanish, into English and Portuguese)** sends every option:

```json
{
  "request": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01", "priority": "high" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "source_language": "es",
  "target_languages": ["en", "pt"]
}
```

The first time, the answer is `201`. Sending it again answers `200` with the same captioning and creates no new work. To ask for a new captioning, replace the `uuid` with `{{$guid}}`, which Postman fills with a new uuid on every send, or remove `request.uuid`, once the earlier captioning of the file has ended.

The request **(Caption again, replacing the automatic captions it has)** adds `"force": true`, needed when `EXISTING_AUTO_CAPTIONS=keep` and the file already has automatic captions; without it that answer is `409 auto_captions_exist`. `force` does not let a second captioning start while one is in progress.

## 6. Follow it

Open **Read a captioning…**. In the **Params** tab, the path variable `uuid` holds the uuid of the example; set it to the `uuid` of your captioning. Send it every few seconds until `status` is `completed`, `failed` or `canceled`. To avoid copying the uuid into every request, add a collection variable `uuid` and write `{{uuid}}` as the value of the path variable.

The answer shows `transcription.uuid` and `translation.uuid`, the requests sent to the other services, and the `languages` with their keys in the file manager, their status, history and attempts. A failed language is retried with **Ask again for a failed language of a captioning**, setting the path variables `uuid` and `language`. The captions themselves are read from the file manager.

## 7. List, cancel and look at the service

**List captionings, newest first** has nine query parameters, `page`, `limit`, `cursor`, `status`, `reference`, `reference_prefix`, `file_uuid`, `language` and `language_status`, all disabled, with example values. Tick only the ones you use and set their values: an example value left ticked filters the list by that value, or starts it at the wrong place.

**Cancel a captioning…** answers `202` with the captioning in the status `canceled`, or unchanged when it had already ended.

| Request | Shows |
|---|---|
| **Work waiting and in progress, by job type** | Jobs by type: pending, processing, retrying, failed, and how long the oldest pending one has waited |
| **Metrics of the service** | Messages, queue and calls to the other services in the last hour. Add the header `Accept: text/plain` for the Prometheus format |

## Import the OpenAPI document instead

The OpenAPI document can be imported directly: **Import**, then the file `docs/api/openapi.yaml` of the repository or the [OpenAPI document](asset:api/openapi.yaml), and choose to create a **Postman Collection**. Postman then writes its own collection; how it names and groups the requests and whether it creates the variables depends on its import settings. Create the variables `baseUrl` and `key`, set the authorization of the collection to **Bearer Token** with `{{key}}`, and make sure every request starts with `{{baseUrl}}`. The collection of the repository already has all of this.

## When a request fails

| Answer | Cause | What to do |
|---|---|---|
| `401 unauthorized` | The `key` variable is empty or wrong, or the request does not inherit the authorization | Check the variable and the **Authorization** tab |
| `403 insufficient_scope` | The key lacks the scope; `detail` names it | Use a key with that scope |
| `400 invalid_request` | The body or a parameter does not match the contract; `detail` names the field | Correct it |
| `404 not_found` | The path variable `uuid` is not a captioning of this key | Check the `uuid` |
| `409 request_uuid_taken` | Another requester already used the `request.uuid` of the body | Use a new uuid |
| `409 captioning_in_progress` | The file already has a captioning in progress | Wait for it to end, or cancel it with **Cancel a captioning…** |
| `409 auto_captions_exist` | The file has automatic captions and they are kept | Add `"force": true` |
| No answer | `baseUrl` is wrong or the service is not running | Check `baseUrl` with the health request |
