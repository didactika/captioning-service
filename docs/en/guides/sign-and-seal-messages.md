---
title: Sign and seal the messages
summary: How to create the message keys, exchange them with the other services, turn on signature and sealing checks, and sign messages from a requester written in another language.
order: 65
---

Signing and sealing are optional and off by default. [Security](page:concepts/security) explains what each layer protects against; this guide turns them on.

## What you need

| What | Where |
|---|---|
| The message bus set up | [Events and orders](page:guides/events-and-orders) |
| The image of the service, or a built copy | [Installation](page:getting-started/installation) |
| The public keys of the services and requesters that take part | Whoever runs each of them |

Every service that takes part has two key pairs:

| Key pair | The private key, kept by the service | The public key, given to the others |
|---|---|---|
| Signing, Ed25519 | `EVENT_SIGNING_KEY_FILE`: signs what the service publishes | `EVENT_TRUSTED_KEYS_FILE` of the services that take its messages |
| Encryption, X25519 | `EVENT_ENCRYPTION_KEY_FILE`: opens the fields sealed for the service | `EVENT_RECIPIENT_KEYS_FILE` of the services that seal fields for it |

## Step by step

1. Create the keys of the service. The command writes nothing anywhere; it only prints. `--namespace` is the `EVENT_NAMESPACE` of the service, and `--types` lists every type it may sign, its own events and the orders it sends to the other services.

   ```bash
   docker run --rm ghcr.io/didactika/captioning-service:1.0.0 node dist/main.keys.js --event-keys --namespace captioning \
     --types captioning.*,transcription.transcribe_media,transcription.provide_media,transcription.cancel_transcription,translation.translate_content,translation.cancel_translation,file-manager.issue_read_grant,file-manager.read_attachment,file-manager.store_attachment,file-manager.revoke_read_grant
   ```

   Outside the image, from a built copy, run `node dist/main.keys.js` with the same options. Without `--types`, the key may sign only `captioning.*`. It prints four parts:

   ```text
   EVENT_SIGNING_KEY_FILE of captioning (keep it secret):
   -----BEGIN PRIVATE KEY-----
   MC4CAQAwBQYDK2VwBCIEI…
   -----END PRIVATE KEY-----

   Entry for the EVENT_TRUSTED_KEYS_FILE of the services that take its messages (fingerprint a8d36fd8…):
   {
     "name": "captioning",
     "public_key": "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA…\n-----END PUBLIC KEY-----\n",
     "types": [
       "captioning.*",
       "transcription.transcribe_media",
       "transcription.provide_media",
       "transcription.cancel_transcription",
       "translation.translate_content",
       "translation.cancel_translation",
       "file-manager.issue_read_grant",
       "file-manager.read_attachment",
       "file-manager.store_attachment",
       "file-manager.revoke_read_grant"
     ]
   }

   EVENT_ENCRYPTION_KEY_FILE of captioning (keep it secret):
   -----BEGIN PRIVATE KEY-----
   MC4CAQAwBQYDK2VuBCIEI…
   -----END PRIVATE KEY-----

   Entry for the EVENT_RECIPIENT_KEYS_FILE of the services that seal fields for it (fingerprint c4d81f36…):
   {
     "namespace": "captioning",
     "public_key": "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VuAyEA…\n-----END PUBLIC KEY-----\n"
   }
   ```

2. Put each part in its place:

   | Printed part | Where it goes |
   |---|---|
   | The signing private key | A file of its own from a secret of the platform, such as `/run/secrets/captioning-service/event-signing.pem`. `EVENT_SIGNING_KEY_FILE` points at it in `api`, `worker` and `subscriber`, which all write to the outbox |
   | The entry for `EVENT_TRUSTED_KEYS_FILE` | The trusted keys file of the file manager, the transcription and translation services, and every consumer of the events of this service |
   | The encryption private key | Another file from a secret, such as `/run/secrets/captioning-service/event-encryption.pem`, for `EVENT_ENCRYPTION_KEY_FILE`. The `subscriber` opens `grant.url` of `read_grant_issued` with it |
   | The entry for `EVENT_RECIPIENT_KEYS_FILE` | The recipient keys file of the file manager, so that it seals the address of the grant for this service |

3. Collect the entries of the other services. The trusted keys file of this service lists the signing keys of the file manager, transcription and translation services, and of each requester that sends orders. A requester's printed entry lets its key sign the types of its own namespace; change its `types` to the orders it sends here:

   ```json
   {
     "keys": [
       { "name": "file-manager", "public_key": "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAf1Xa…\n-----END PUBLIC KEY-----\n", "types": ["file-manager.*"] },
       { "name": "transcription", "public_key": "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAb7Qr…\n-----END PUBLIC KEY-----\n", "types": ["transcription.*"] },
       { "name": "translation", "public_key": "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAc2Lp…\n-----END PUBLIC KEY-----\n", "types": ["translation.*"] },
       { "name": "course-catalogue", "public_key": "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAq3Vx…\n-----END PUBLIC KEY-----\n", "types": ["captioning.caption_file", "captioning.cancel_captioning"] }
     ]
   }
   ```

   The recipient keys file holds the encryption key of the transcription service, so that `media.url` of `transcribe_media` and `provide_media` is sealed for it:

   ```json
   {
     "keys": [
       { "namespace": "transcription", "public_key": "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VuAyEAf2Hc…\n-----END PUBLIC KEY-----\n" }
     ]
   }
   ```

   The `namespace` of the entry must equal `TRANSCRIPTION_EVENT_NAMESPACE`. When a namespace appears more than once, the first entry is used.

4. Set the variables and restart `api`, `worker` and `subscriber`. Start by checking without refusing unsigned messages:

   ```bash
   EVENT_SIGNING_KEY_FILE=/run/secrets/captioning-service/event-signing.pem
   EVENT_SIGNATURE_CHECK=verify
   EVENT_TRUSTED_KEYS_FILE=/run/secrets/captioning-service/event-trusted-keys.json
   EVENT_ENCRYPTION_KEY_FILE=/run/secrets/captioning-service/event-encryption.pem
   EVENT_RECIPIENT_KEYS_FILE=/run/secrets/captioning-service/event-recipient-keys.json
   ```

5. Read the log of the subscriber: a refused message is logged as `Rejected the message <type> <id>: <reason>`. Once every service and requester signs, set `EVENT_SIGNATURE_CHECK=require`; once the file manager seals the address, set `EVENT_ENCRYPTION_CHECK=require`. Restart again.

`EVENT_SIGNATURE_CHECK` other than `off` needs `EVENT_TRUSTED_KEYS_FILE`, and `EVENT_ENCRYPTION_CHECK=require` needs `EVENT_ENCRYPTION_KEY_FILE`; without them the processes do not start. To change a key later, follow the rotation in [Security](page:concepts/security).

Expected result: `api`, `worker` and `subscriber` start, and the log of the subscriber shows no `Rejected the message` line.

## Signing without this service's code

A requester written in another language signs as follows:

| Step | How |
|---|---|
| Signature | Ed25519 over the canonical JSON, keys sorted at every level and no spaces, of `{"message_id", "payload", "type"}`: the AMQP property `message_id`, the whole body and the AMQP property `type`. Send it in base64url in `x-signature`, and the fingerprint of the key in `x-signature-key` |
| Fingerprint | The first 16 bytes of the SHA-256 of the raw 32-byte public key, in lower-case hexadecimal |

The service itself sets the AMQP `message_id` of every message to its `uuid`; doing the same keeps both in step.

## Settings

| Variable | Default | Process | Meaning |
|---|---|---|---|
| `EVENT_SIGNING_KEY_FILE` | | `api`, `worker`, `subscriber` | Ed25519 private key that signs what the service writes to its outbox |
| `EVENT_SIGNATURE_CHECK` | `off` | `subscriber` | `off`, `verify` or `require`: how the signatures of the messages taken are checked |
| `EVENT_TRUSTED_KEYS_FILE` | | `subscriber` | Trusted public keys and the types each may sign |
| `EVENT_RECIPIENT_KEYS_FILE` | | `worker` | Public keys of the receivers that fields are sealed for, by namespace |
| `EVENT_ENCRYPTION_KEY_FILE` | | `subscriber` | X25519 private keys that open the fields sealed for this service |
| `EVENT_ENCRYPTION_CHECK` | `off` | `subscriber` | `require` rejects a `read_grant_issued` whose `grant.url` came in clear |

The `api`, the `worker` and the `subscriber` all validate these six variables and load the files they name at start-up; the table says which process acts on each. Every variable is described in [Environment variables](page:reference/environment-variables).
