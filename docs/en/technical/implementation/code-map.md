---
id: MAP
status: draft
origin: code
sourceOfTruth: code
---

# Code map

| Model element | Kind | Code location | Verified |
| --- | --- | --- | --- |
| Captioning, Track, Result part | tables | `src/database/prisma/schemas/captioning.prisma` | yes |
| Job | table | `src/database/prisma/schemas/operations.prisma` (`process_queue`) | yes |
| Message | tables | `src/database/prisma/schemas/resilientmq.prisma` | yes |
| Intake and reading of captionings | class | `src/modules/captionings/captionings.service.ts` | yes |
| Status changes of a captioning | class | `src/modules/captionings/captioning-ledger.ts` | yes |
| Status sets (timed, active, final; open, unended, final tracks) | constants | `src/modules/captionings/captioning-statuses.ts` | yes |
| Review of a captioning: what is reported, held tracks, decisions, transcription options | types, class | `src/types/captionings/review.types.d.ts`, `src/modules/captionings/captioning-ledger.ts` (`trackReady`, `reviewRequired`, `approved`, `retranscribed`, `rejected`) | yes |
| Language records: uuid, history, events, retry, text kept | class, types | `src/modules/captionings/captioning-ledger.ts` (`languageRetried`, `moveTracks`, `stepped`, `failTracks`, `closeTracks`, `close`, `releaseText`), `src/modules/captionings/request-uuids.ts`, `src/types/captionings/captioning-ledger.types.d.ts` | yes |
| Retranslation of a retried language | runner | `src/modules/work/retranslation.runner.ts` | yes |
| Names of the requests to the other services | class | `src/modules/captionings/request-uuids.ts` | yes |
| Deadlines of a captioning | class | `src/modules/worker/captioning-sweeper.ts` | yes |
| What the other services tell | class | `src/modules/captionings/inbound.service.ts` | yes |
| File status mirror | table, class | `src/database/prisma/schemas/mirror-file-manager.prisma`, `src/modules/captionings/file-mirror.ts` | yes |
| Marks of mirrored records deleted | table, class | `src/database/prisma/schemas/operations.prisma` (`deleted_record`), `src/modules/captionings/deleted-record.service.ts` | yes |
| The rendition every read grant asks for | constant | `src/modules/clients/file-manager.rendition.ts` | yes |
| Whether a file may be captioned | class | `src/modules/work/file-availability.ts` | yes |
| Clock of the database | class | `src/database/database-clock.ts` | yes |
| HTTP API | controllers | `src/modules/captionings/captionings.controller.ts`, `src/modules/operations/operations.controller.ts` | yes |
| Orders and events received | class | `src/modules/orders/order-subscriber.service.ts` | yes |
| Runners of a captioning | classes | `src/modules/work/` | yes |
| Clients of the other services | classes | `src/modules/clients/` | yes |
| Tracks, names and fingerprints | classes | `src/modules/tracks/` | yes |
| Outbox and publisher | classes | `src/modules/events/event-outbox.ts`, `event-publisher.service.ts` | yes |
| Signatures and sealed fields | classes | `src/modules/events/security/` | yes |
| Job queue | class | `src/modules/queue/process-queue.service.ts` | yes |
| Worker and retention | classes | `src/modules/worker/service.worker.ts`, `runners/retention.runner.ts` | yes |
| Credentials and scopes | classes | `src/modules/auth/` | yes |
| Configuration per process | schemas | `src/config/schemas/` | yes |
| HTTP API contract | file | `docs/api/openapi.yaml` | yes |
| Messages contract | file | `docs/api/asyncapi.yaml` | yes |
