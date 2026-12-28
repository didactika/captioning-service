---
id: UC-009
name: reviewCaptioning
title: Review a captioning
status: draft
origin: code
sourceOfTruth: code
---

# UC-009 Review a captioning — analysis realization

| Overview | Requirements | Analysis | Design | Implementation | Tests |
| --- | --- | --- | --- | --- | --- |
| [Use cases](../../../requirements/use-case-overview.svg) | [Requirements](../../../requirements/use-cases/reviewCaptioning/README.md) | **Analysis** | [Design](../../../design/use-cases/reviewCaptioning/README.md) | [Implementation](../../../implementation/use-cases/reviewCaptioning/README.md) | [Tests](../../../implementation/use-cases/reviewCaptioning/README.md#tests) |

Requirements: [README](../../../requirements/use-cases/reviewCaptioning/README.md)

## Participating classes

| Class | Stereotype | Responsibility |
| --- | --- | --- |
| Captionings API | boundary | Receives the three decisions, the options of a retranscription and the reads of the reviewer, the held text included. |
| Order consumer | boundary | Takes `transcript.review` and `target.review` from the events of the other services. |
| Ready runners | control | Turn what was reported into review entries with times and language, and hold the tracks concerned. |
| CaptioningController | control | Shows the captioning in review, with its `review`, and the held text of each language, to whoever may see it. |
| Captioning ledger | control | Moves the captioning to `needs_review` and takes each decision on the locked row: approve, retranscribe (with the options asked for), reject (each held language fails, then the captioning ends by RN-012). |
| Event outbox | control | Saves `captioning_review_required`, `caption_failed`, the end of the captioning and the revocation of the grants with their change. |
| Captioning sweeper | control | Leaves a captioning in `needs_review` alone: it has no deadline. |
| Captioning, Track, ReviewEntry, Job | entity | What the review keeps and changes. |

## Collaboration

### The decision

![Collaboration: the decision](./collaboration.svg)

### Holding the tracks

![Collaboration: holding the tracks](./collaboration-holding.svg)

## Notes

- The review is split between two moments. While the captioning is worked (UC-004), the ready runners hold tracks and the ledger moves the captioning to `needs_review`. Later the reviewer decides.
- Only the ledger changes the status, for a decision as for any other move. That is why two decisions at once take effect once.
