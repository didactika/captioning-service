# Contributing

Thank you for helping. A change is welcome when it keeps the service generic, secure,
fast and tested. Anything specific to one deployment belongs in configuration or in an
extension module, not in the core.

## Before you start

- Open an issue for anything larger than a fix, so that the design can be agreed first.
- Never commit real hosts, keys, customer data or files; examples use `example.org` and
  invented identifiers.

## The rules of the code

- One folder per feature under `src/modules`, one class per file named after the class.
  No layers (`domain/`, `infrastructure/`…).
- Every `interface` and `type` lives in a declaration file `src/types/<feature>/<name>.types.d.ts`
  (tests: `tests/support/types/<name>.types.d.ts`), imported with `import type`. Runtime values
  such as Zod schemas and constants stay in their module; `npm run typecheck` checks the
  declaration files too.
- TSDoc on every class and every public member, in English. No other comments, except a
  short reason above raw SQL.
- Every input from outside is validated with Zod; every error leaves as
  `application/problem+json` without internal data.
- A change to the API or to an event changes `docs/api/openapi.yaml` or
  `docs/api/asyncapi.yaml` in the same pull request, with examples; the contract tests
  fail otherwise.
- Configuration is environment variables with a neutral default, validated per runtime
  in `src/config/schemas`.

## Checks

```bash
npm run lint
npm run typecheck
node tools/validate-contracts.mjs
docker compose -f tests/compose.yaml up -d --wait
npx vitest run
```

The `verify` job of the pull request must be green. Commits follow
[Conventional Commits](https://www.conventionalcommits.org/) and explain why in the body.

## Releases

A release is a pull request to `main` that raises `version` in `package.json` and adds
its section to `CHANGELOG.md`. Merging it tags the version, publishes the images to the
GitHub Container Registry and creates the release.
