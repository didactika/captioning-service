# Vision

## The problem

Captioning a library of videos means joining three jobs that belong to three domains: storing
files, turning speech into text and translating text. Done inside any one of them, it ties it to
the others; done by hand, it does not scale; done without care, it overwrites the captions a
person wrote.

## The product

**Caption tracks for every audio and video of a file manager, in the languages chosen, without
ever replacing a caption written by a person.**

| Stakeholder | Needs | How the service answers |
|---|---|---|
| Content teams | Captions for everything, in several languages, without asking | `AUTO_CAPTION` and `DEFAULT_TARGET_LANGUAGES` |
| Editors | Their own captions respected | Conditional writes: a manual caption is kept |
| Operators | No flood on the engines; clear dependencies | Windows of work in flight; dependencies and transports by configuration |
| Integrators | Know what happened | Events, and the history of every captioning with the requests it sent |

## Out of scope

- Transcribing, translating or storing anything itself: the other services do that.
- Rules per course, folder or library: a richer policy model is left for a later version; this
  one has defaults for every file and explicit requests.
- A user interface.
