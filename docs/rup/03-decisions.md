# Decisions

| Id | Decision | Alternatives | Why |
|---|---|---|---|
| DEC-1 | A separate service that joins file manager, transcription and translation | A module in any of them | The process belongs to none of the three domains |
| DEC-2 | `SERVICES_TRANSPORT`: bus, API with polling, or both | Only the bus | Deployments without a bus, or with one they do not fully trust, work too |
| DEC-3 | The file manager always through its API | Its content through the bus | Read grants and conditional writes are operations, not facts |
| DEC-4 | Default languages for every file in the environment; explicit languages per request | A policy engine with rules | Enough for the first version; a richer model needs agreement first |
| DEC-5 | Conditional writes; manual captions kept | Always overwrite | A person's work is never lost |
| DEC-6 | Read grants made just before sending, renewed on `media_access_denied` | Grants made when the file arrives | No grant expires while it waits in the queue |
| DEC-7 | Windows of work in flight per service | Send everything at once | The engines are not flooded; waiting here costs nothing |
| DEC-8 | The subscriber keeps and queues; only the worker calls the network | Call the services from the consumer | Messages are applied fast, once, and in any order |
| DEC-9 | One publication job per track | One job per captioning | A track that becomes ready while another is being stored is never missed |
| DEC-10 | Results joined from their parts and checked against their fingerprint | Trust each part | A missing or changed part is found instead of stored |
