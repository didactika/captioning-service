---
title: Authentication
summary: How to create, rotate, expire and revoke service keys, how to accept the tokens of an identity provider, how to check that a credential works, and where the keys the service uses to call the other services go.
order: 10
---

Every call to the API, except the two health routes, carries a credential in the header `Authorization: Bearer <credential>`. The credential is a service key created by the operator, or a token (JWT) of an identity provider. This guide creates and manages both. [Security](page:concepts/security) explains how they are checked.

## What you need

| What | Why |
|---|---|
| The image of the service, or the Compose files of the repository | To run the `keys` command |
| Write access to the file named by `AUTH_KEYS_FILE` | The keys are accepted from that file |
| For tokens, an identity provider and access to the configuration of the `api` | To accept its tokens |

## Create a service key

The image holds a command, `keys`, that creates a key and prints it. It writes nothing anywhere.

1. Create the key with the `keys` command:

   ```bash
   docker run --rm ghcr.io/didactika/captioning-service:1.0.0 \
     node dist/main.keys.js --id ingest --scopes captionings:read,captionings:write
   ```

With Docker Compose, from `etc/compose`:

```bash
docker compose run --rm --no-deps --entrypoint node api dist/main.keys.js \
  --id ingest --scopes captionings:read,captionings:write --expires 2027-12-31T00:00:00Z
```

| Option | Meaning |
|---|---|
| `--id` | The name of the key: letters, digits, `_` and `-`, up to 64 characters, starting with a letter or a digit. It becomes the identity `key:<id>` that owns the captionings asked for with it |
| `--scopes` | What the key may do, separated by commas. At least one |
| `--expires` | Optional. A date, or a date and time with `Z` or an offset, in ISO 8601, after which the key stops working |

The command prints the key once, and the entry for the keys file:

```text
Key (shown once, give it to whoever will use it):
svk_ingest.Q2hvb3NlIGEgbG9uZyByYW5kb20gc2VjcmV0IGZvciBkb2Nz

Entry for AUTH_KEYS_FILE:
{
  "id": "ingest",
  "hash": "$argon2id$v=19$m=19456,t=2,p=1$…",
  "scopes": ["captionings:read", "captionings:write"],
  "expires_at": "2027-12-31T00:00:00.000Z"
}
```

2. Give the key to whoever will use it.
3. Add the entry to the list `keys` of the file named by `AUTH_KEYS_FILE`:

   ```json
   {
     "keys": [
       { "id": "admin", "hash": "$argon2id$…", "scopes": ["captionings:read", "captionings:write", "operations:read"] },
       { "id": "ingest", "hash": "$argon2id$…", "scopes": ["captionings:read", "captionings:write"], "expires_at": "2027-12-31T00:00:00.000Z" }
     ]
   }
   ```

The API reads the file again when it changes, at most every `AUTH_KEYS_RELOAD_SECONDS` (30 seconds). No restart is needed. Each entry takes exactly the fields `id`, `hash`, `scopes`, and optionally `expires_at` and `disabled`; a file with any other field, or that is not valid JSON, is refused as a whole and the previous keys stay, with an error in the log of the API.

Expected result: within `AUTH_KEYS_RELOAD_SECONDS` the key is accepted; see [Check a credential](#check-a-credential).

### Choose the scopes

| Who | Scopes |
|---|---|
| An application that asks for captionings and follows its own | `captionings:read`, `captionings:write` |
| A dashboard that shows every captioning, including automatic ones | `captionings:read`, `captionings:read_all` |
| A person or tool that reviews captionings in `needs_review` | `captionings:read`, `captionings:read_all`, `captionings:review` |
| Monitoring | `operations:read` |

A key sees only the captionings asked for with it. Captionings started by orders belong to `order` and those started by new files to `file-manager`; only `captionings:read_all` shows them. A key cancels only its own captionings, whatever its scopes; any other is canceled with the order `cancel_captioning` on the bus.

## Rotate a key

1. Create a new key with another `id` and the same scopes.
2. Add its entry to the keys file, next to the old one.
3. Give the new key to its user and wait until it uses it.
4. Remove the old entry.

Captionings belong to the identity that asked for them. After a rotation, a key with a new `id` no longer sees the captionings of the old one, unless it has `captionings:read_all`. To keep that view, keep the `id` and replace only the `hash`: create the new key with the same `--id`, and replace the entry when the user switches.

## Revoke a key

1. Remove the entry of the key from the file, or add `"disabled": true` to it.

Expected result: the API stops accepting it at its next reading of the file, within `AUTH_KEYS_RELOAD_SECONDS`, because reading the file also forgets the keys remembered.

## Accept tokens of an identity provider

1. Set, in the configuration of the `api`:

   ```bash
   AUTH_JWT_ISSUER=https://identity.example.org
   AUTH_JWT_AUDIENCE=captioning-service
   AUTH_JWT_JWKS_URL=https://identity.example.org/.well-known/jwks.json
   AUTH_JWT_ALGORITHMS=RS256
   AUTH_JWT_SCOPE_CLAIM=scope
   ```

2. Restart the `api`.

Expected result: a call with a token of the issuer is answered; see [Check a credential](#check-a-credential).

| Variable | Meaning |
|---|---|
| `AUTH_JWT_ISSUER` | The issuer, compared with the claim `iss`. Setting it switches tokens on |
| `AUTH_JWT_AUDIENCE` | Required with the issuer; compared with `aud` |
| `AUTH_JWT_JWKS_URL` or `AUTH_JWT_PUBLIC_KEY_FILE` | Where the public keys of the issuer are: its JWKS address, or a file with a JWKS or a PEM key when the API cannot reach the issuer |
| `AUTH_JWT_ALGORITHMS` | The algorithms accepted. Narrow it to the one your issuer uses |
| `AUTH_JWT_SCOPE_CLAIM` | The claim with the scopes, as a list or as text separated by spaces |

The token needs `sub` and `exp`. Its identity is `token:<sub>`, which owns the captionings asked for with it. Keys and tokens may be used together.

## Check a credential

1. Call the API with the credential:

   ```bash
   curl -i -H "authorization: Bearer svk_ingest.…" http://localhost:3000/v1/captionings?limit=1
   ```

Expected result: `200`. Any other answer says what is wrong:

| Answer | Meaning |
|---|---|
| `200` | The credential works and has `captionings:read` |
| `401 unauthorized` | No credential, or the key or token is wrong, expired, disabled or unknown |
| `403 insufficient_scope` | The credential works but lacks the scope; `detail` names it |

Every refused call is written to the audit log with the route and the identity, or `anonymous`.

## The keys the service itself uses

The captioning service also holds keys, to call the APIs of the other services when a transport uses them. Those keys are created by each of those services, not by this one, and go into the files of `FILE_MANAGER_KEY_FILE`, `TRANSCRIPTION_KEY_FILE` and `TRANSLATION_KEY_FILE`. [Connect the three services](page:guides/connect-the-three-services) explains which scopes each needs.
