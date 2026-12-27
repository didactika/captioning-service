---
title: Firmar y sellar los mensajes
summary: Cómo crear las claves de mensajes, intercambiarlas con los otros servicios, activar las comprobaciones de firma y de sellado y firmar mensajes desde un solicitante escrito en otro lenguaje.
order: 65
---

La firma y el sellado son opcionales y están desactivados por defecto. [Seguridad](page:concepts/security) explica de qué protege cada capa; esta guía las activa.

## Qué necesita

| Qué | Dónde |
|---|---|
| El bus de mensajes configurado | [Eventos y órdenes](page:guides/events-and-orders) |
| La imagen del servicio, o una copia compilada | [Instalación](page:getting-started/installation) |
| Las claves públicas de los servicios y solicitantes que participan | Quien opera cada uno |

Cada servicio que participa tiene dos pares de claves:

| Par de claves | La clave privada, que guarda el servicio | La clave pública, que se da a los demás |
|---|---|---|
| Firma, Ed25519 | `EVENT_SIGNING_KEY_FILE`: firma lo que publica el servicio | `EVENT_TRUSTED_KEYS_FILE` de los servicios que toman sus mensajes |
| Cifrado, X25519 | `EVENT_ENCRYPTION_KEY_FILE`: abre los campos sellados para el servicio | `EVENT_RECIPIENT_KEYS_FILE` de los servicios que sellan campos para él |

## Paso a paso

1. Cree las claves del servicio. El comando no escribe nada en ningún sitio; solo muestra. `--namespace` es el `EVENT_NAMESPACE` del servicio, y `--types` indica todos los tipos que puede firmar, sus propios eventos y las órdenes que envía a los otros servicios.

   ```bash
   docker run --rm ghcr.io/didactika/captioning-service:1.0.0 node dist/main.keys.js --event-keys --namespace captioning \
     --types captioning.*,transcription.transcribe_media,transcription.provide_media,transcription.cancel_transcription,translation.translate_content,translation.cancel_translation,file-manager.issue_read_grant,file-manager.read_attachment,file-manager.store_attachment,file-manager.revoke_read_grant
   ```

   Fuera de la imagen, desde una copia compilada, ejecute `node dist/main.keys.js` con las mismas opciones. Sin `--types`, la clave solo puede firmar `captioning.*`. Muestra cuatro partes:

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

2. Ponga cada parte en su sitio:

   | Parte mostrada | Dónde va |
   |---|---|
   | La clave privada de firma | Un archivo propio a partir de un secreto de la plataforma, como `/run/secrets/captioning-service/event-signing.pem`. `EVENT_SIGNING_KEY_FILE` apunta a él en `api`, `worker` y `subscriber`, que escriben todos en la bandeja de salida |
   | La entrada para `EVENT_TRUSTED_KEYS_FILE` | El archivo de claves de confianza del gestor de archivos, de los servicios de transcripción y de traducción, y de cada consumidor de los eventos de este servicio |
   | La clave privada de cifrado | Otro archivo a partir de un secreto, como `/run/secrets/captioning-service/event-encryption.pem`, para `EVENT_ENCRYPTION_KEY_FILE`. El `subscriber` abre con ella `grant.url` de `read_grant_issued` |
   | La entrada para `EVENT_RECIPIENT_KEYS_FILE` | El archivo de claves de destinatarios del gestor de archivos, para que selle la dirección del permiso para este servicio |

3. Reúna las entradas de los otros servicios. El archivo de claves de confianza de este servicio contiene las claves de firma de los servicios gestor de archivos, de transcripción y de traducción, y de cada solicitante que envía órdenes. La entrada que se muestra para un solicitante permite a su clave firmar los tipos de su propio espacio de nombres; cambie sus `types` por las órdenes que envía aquí:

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

   El archivo de claves de destinatarios contiene la clave de cifrado del servicio de transcripción, para que `media.url` de `transcribe_media` y de `provide_media` se selle para él:

   ```json
   {
     "keys": [
       { "namespace": "transcription", "public_key": "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VuAyEAf2Hc…\n-----END PUBLIC KEY-----\n" }
     ]
   }
   ```

   El `namespace` de la entrada debe ser igual a `TRANSCRIPTION_EVENT_NAMESPACE`. Cuando un espacio de nombres aparece más de una vez, se usa la primera entrada.

4. Configure las variables y reinicie `api`, `worker` y `subscriber`. Empiece comprobando sin rechazar los mensajes sin firmar:

   ```bash
   EVENT_SIGNING_KEY_FILE=/run/secrets/captioning-service/event-signing.pem
   EVENT_SIGNATURE_CHECK=verify
   EVENT_TRUSTED_KEYS_FILE=/run/secrets/captioning-service/event-trusted-keys.json
   EVENT_ENCRYPTION_KEY_FILE=/run/secrets/captioning-service/event-encryption.pem
   EVENT_RECIPIENT_KEYS_FILE=/run/secrets/captioning-service/event-recipient-keys.json
   ```

5. Lea el registro del `subscriber`: un mensaje rechazado se registra como `Rejected the message <type> <id>: <reason>`. Cuando todos los servicios y solicitantes firmen, configure `EVENT_SIGNATURE_CHECK=require`; cuando el gestor de archivos selle la dirección, configure `EVENT_ENCRYPTION_CHECK=require`. Vuelva a reiniciar.

Un `EVENT_SIGNATURE_CHECK` distinto de `off` necesita `EVENT_TRUSTED_KEYS_FILE`, y `EVENT_ENCRYPTION_CHECK=require` necesita `EVENT_ENCRYPTION_KEY_FILE`; sin ellos, los procesos no arrancan. Para cambiar una clave más adelante, siga la rotación descrita en [Seguridad](page:concepts/security).

Resultado esperado: `api`, `worker` y `subscriber` arrancan, y el registro del `subscriber` no muestra ninguna línea `Rejected the message`.

## Firmar sin el código de este servicio

Un solicitante escrito en otro lenguaje firma así:

| Paso | Cómo |
|---|---|
| Firma | Ed25519 sobre el JSON canónico, con las claves ordenadas en todos los niveles y sin espacios, de `{"message_id", "payload", "type"}`: la propiedad AMQP `message_id`, todo el cuerpo y la propiedad AMQP `type`. Envíela en base64url en `x-signature`, y la huella de la clave en `x-signature-key` |
| Huella | Los primeros 16 bytes del SHA-256 de la clave pública en bruto de 32 bytes, en hexadecimal en minúsculas |

El propio servicio fija el `message_id` AMQP de cada mensaje en su `uuid`; hacer lo mismo mantiene ambos alineados.

## Ajustes

| Variable | Valor predeterminado | Proceso | Significado |
|---|---|---|---|
| `EVENT_SIGNING_KEY_FILE` | | `api`, `worker`, `subscriber` | Clave privada Ed25519 que firma lo que el servicio escribe en su bandeja de salida |
| `EVENT_SIGNATURE_CHECK` | `off` | `subscriber` | `off`, `verify` o `require`: cómo se comprueban las firmas de los mensajes que se toman |
| `EVENT_TRUSTED_KEYS_FILE` | | `subscriber` | Claves públicas de confianza y los tipos que puede firmar cada una |
| `EVENT_RECIPIENT_KEYS_FILE` | | `worker` | Claves públicas de los receptores para los que se sellan campos, por espacio de nombres |
| `EVENT_ENCRYPTION_KEY_FILE` | | `subscriber` | Claves privadas X25519 que abren los campos sellados para este servicio |
| `EVENT_ENCRYPTION_CHECK` | `off` | `subscriber` | `require` rechaza un `read_grant_issued` cuyo `grant.url` llegó en claro |

La `api`, el `worker` y el `subscriber` validan todos estas seis variables y cargan los archivos que indican al arrancar; la tabla indica qué proceso actúa sobre cada una. Todas las variables se describen en [Variables de entorno](page:reference/environment-variables).
