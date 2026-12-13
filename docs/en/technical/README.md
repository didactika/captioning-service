---
title: Technical documentation
summary: Index of the design documentation of the service, what it is for, what it does, how it is built and where each requirement lives in the code, organised by the disciplines of the Rational Unified Process.
order: 10
---

# Technical documentation

This part of the documentation is for whoever maintains or extends the service. It follows the disciplines of the Rational Unified Process, a way of organising the documentation of a system by what it must do (requirements), how it is built (design) and where each requirement lives in the code (implementation).

The other sections explain how to use and run the service. This one explains how it is made.

## Requirements

| Document | What it answers |
|---|---|
| [Vision](./requirements/vision.md) | What problem the service solves, for whom, and what it leaves out |
| [Use cases](./requirements/use-cases.md) | Who uses it and for what, with the rules that govern each case |

## Design

| Document | What it answers |
|---|---|
| [Architecture](./design/architecture.md) | The processes, the modules, the dependencies on the other services, the life of a captioning and what happens when a part fails |
| [Data](./design/data.md) | The schemas and tables, what each one keeps and for how long |

## Implementation

| Document | What it answers |
|---|---|
| [Traceability](./implementation/traceability.md) | From each requirement to the code and the tests that cover it |

## Conventions

- The diagrams are written in PlantUML. Each one is a `.puml` file next to the page that shows it.
- Use cases are numbered `UC-1` to `UC-7`, and the rules that govern them `BR-1` to `BR-14`. The same identifiers are used in every document of this part.
- File names are given from `src/` for the code and from `tests/` for the tests.
