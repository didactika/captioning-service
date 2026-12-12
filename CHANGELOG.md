# Changelog

Every change that matters to whoever deploys or calls the service. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-12

First version.

### Added

- Captionings started on their own from `file_available` of the file manager
  (`AUTO_CAPTION`, `CAPTION_MEDIA_TYPES`), by the order `caption_file` or by
  `POST /v1/captionings`, into `DEFAULT_TARGET_LANGUAGES` or the languages asked for.
- Transcription and translation reached by orders and events on the bus, through their API
  with polling, or both (`SERVICES_TRANSPORT`); the file manager through its API for files,
  read grants and attachments.
- WebVTT tracks stored as `<language>-auto` captions of the file, labelled in their own
  language, written only if absent or generated and unchanged: a caption put there by a person
  is kept unless `REPLACE_MANUAL_CAPTIONS` is on. One job per track.
- Read grants made just before they are used, renewed when the address stops working, up to
  `MEDIA_GRANT_RENEWALS` times; at most `TRANSCRIPTION_MAX_IN_FLIGHT` and
  `TRANSLATION_MAX_IN_FLIGHT` captionings sent at once.
- Results received in ordered parts, joined and checked against their fingerprint; messages
  applied through an inbox, once, in any order; cancellation by request or when the file is
  deleted, telling the other services.
- Events `captioning_started`, `caption_published`, `captioning_completed`,
  `captioning_failed`, `captioning_canceled` and `notification_generated`.
- HTTP API v1 to ask for, list, read and cancel captionings, with their tracks, history and
  the requests sent to the other services; queue, metrics and health.
- Docker image with a read-only root file system, Docker Compose and Kubernetes manifests,
  OpenAPI and AsyncAPI contracts checked by the tests.
