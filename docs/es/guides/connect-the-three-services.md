---
title: Conectar los tres servicios
summary: Paso a paso, cómo conectar el servicio de subtitulado con los servicios gestor de archivos, de transcripción y de traducción por el bus, a través de sus API o de ambas formas, con las claves, las direcciones, los espacios de nombres, los permisos de lectura y las claves de mensajes que necesita cada uno, y cómo comprobar toda la cadena.
order: 50
---

El servicio de subtitulado hace su trabajo a través de otros tres servicios: el servicio gestor de archivos, el servicio de transcripción y el servicio de traducción, cada uno documentado en este portal. Esta guía los conecta. Decida primero cómo se llega a cada uno; [Transportes](page:concepts/transports) explica las opciones.

| Opción | Variables | Qué debe preparar |
|---|---|---|
| Todo por el bus (valor predeterminado) | `SERVICES_TRANSPORT=bus`, `FILE_MANAGER_TRANSPORT=bus` | Un broker de mensajes y un exchange compartidos por los cuatro servicios; espacios de nombres; permisos en el broker de mensajes |
| Todo a través de las API | `SERVICES_TRANSPORT=api`, `FILE_MANAGER_TRANSPORT=api` | Tres direcciones y tres claves; el bus solo para el subtitulado automático |
| Órdenes con la API como alternativa | `SERVICES_TRANSPORT=both` | Las dos cosas anteriores para transcripción y traducción |
| Mixta | Por ejemplo, `SERVICES_TRANSPORT=bus`, `FILE_MANAGER_TRANSPORT=api` | Lo que necesita cada parte |

Cada paso que sigue indica el proceso que lee cada variable. El `worker` es el que se comunica con los otros servicios; el `subscriber` toma sus eventos; la `api`, el `worker` y el `subscriber` validan todos ambos transportes y los espacios de nombres. Dé a todos el mismo archivo de configuración. El `worker` comprueba los transportes al arrancar y rechaza una configuración con la que no puede trabajar: un transporte por API sin su dirección, o `EVENTS_ENABLED=false` con cualquier transporte en el bus.

## 1. El bus compartido

Es necesario para el subtitulado automático y para todo transporte que use órdenes.

1. Use el broker de mensajes que usan los otros tres servicios, y el mismo exchange: `EVENT_EXCHANGE` (`events` por defecto) debe ser igual en los cuatro servicios. Es un exchange de tipo topic.
2. Apunte `RABBITMQ_URL` del `subscriber` y del `publisher` a él, con un usuario propio para el servicio de subtitulado. Use `amqps://`.
3. Dé a ese usuario los permisos de [Seguridad](page:concepts/security): sus propias colas (`ORDER_QUEUE`, `ORDER_RETRY_QUEUE` y `ORDER_DEAD_LETTER_QUEUE`; por defecto `captioning.inbox`, `captioning.inbox.retry` y `captioning.inbox.dead`), publicar sus eventos y las órdenes que envía, y vincularse a los eventos que toma.
4. Configure los espacios de nombres con el `EVENT_NAMESPACE` de cada servicio:

   ```bash
   EVENT_NAMESPACE=captioning
   FILE_MANAGER_EVENT_NAMESPACE=file-manager
   TRANSCRIPTION_EVENT_NAMESPACE=transcription
   TRANSLATION_EVENT_NAMESPACE=translation
   ```

5. Mantenga `EVENTS_ENABLED=true` y ejecute el `publisher` y el `subscriber`.

Cuando arranca, el `subscriber` vincula su cola a cada clave de enrutamiento que toma, una clave exacta para cada una:

| Clave de enrutamiento | Vinculada |
|---|---|
| `captioning.caption_file`, `captioning.cancel_captioning` | Siempre |
| `file-manager.file_created`, `file-manager.file_imported`, `file-manager.file_available`, `file-manager.file_failed`, `file-manager.file_expired`, `file-manager.file_deleted` | Siempre |
| `transcription.media_requested`, `transcription.transcription_started`, `transcription.language_detected`, `transcription.transcription_completed`, `transcription.transcription_failed`, `transcription.transcription_canceled` | Siempre |
| `translation.translation_started`, `translation.translation_completed`, `translation.translation_failed`, `translation.translation_request_completed`, `translation.translation_canceled` | Siempre |
| `file-manager.read_grant_issued`, `file-manager.read_grant_refused`, `file-manager.attachment_read`, `file-manager.attachment_read_refused`, `file-manager.attachment_stored`, `file-manager.attachment_refused` | Solo con `FILE_MANAGER_TRANSPORT=bus` |

## 2. El gestor de archivos

### Por el bus

```bash
FILE_MANAGER_TRANSPORT=bus
MEDIA_GRANT_SECONDS=3600
MEDIA_GRANT_RENEWALS=2
```

El `worker` envía `file-manager.issue_read_grant`, `file-manager.read_attachment` y `file-manager.store_attachment` (y `file-manager.revoke_read_grant` con `FILE_MANAGER_REVOKES_BY_BUS=true`) con `requester: "captioning"`, como los define el contrato del gestor de archivos; el gestor de archivos responde con sus eventos, y el `subscriber` toma aquellos cuyo `requester` es `captioning` y los asocia mediante `request.reference`. No hace falta dirección ni clave. Configure `FILE_MANAGER_URL` y `FILE_MANAGER_KEY_FILE` solo para revocar los permisos a través de la API mientras `FILE_MANAGER_REVOKES_BY_BUS` sea `false`: el archivo de la clave se lee siempre que hay una dirección. El gestor de archivos debe aceptar esas órdenes de este servicio; si comprueba firmas, debe confiar en la clave de firma de este servicio (paso 5).

### A través de su API

```bash
FILE_MANAGER_TRANSPORT=api
FILE_MANAGER_URL=https://files.example.org
FILE_MANAGER_KEY_FILE=/run/secrets/captioning-service/file-manager-key
```

1. Pida a quien opera el gestor de archivos una clave de servicio para el servicio de subtitulado con los ámbitos `files:read`, `grants:create` y `attachments:write`.
2. Guárdela en un archivo propio y apunte `FILE_MANAGER_KEY_FILE` a él.
3. Configure `FILE_MANAGER_URL`; con este transporte, el `worker` no arranca sin ella.

### El permiso de lectura

El permiso es lo que permite al servicio de transcripción leer el audio. `MEDIA_GRANT_SECONDS` es el tiempo que funciona (una hora por defecto, de 60 segundos a siete días). Con el medio entregado cuando se pide (lo predeterminado por el bus), debe cubrir lo que tarda el servicio de transcripción en leer el audio; si no, el tiempo que una transcripción puede esperar en la cola de ese servicio antes de leerlo. Si es demasiado corto, la transcripción falla con `media_access_denied` y el subtitulado obtiene un permiso nuevo, hasta `MEDIA_GRANT_RENEWALS` veces, antes de fallar.

## 3. El servicio de transcripción

### Por el bus

```bash
SERVICES_TRANSPORT=bus
```

El `worker` envía `transcription.transcribe_media`, `transcription.provide_media` y `transcription.cancel_transcription`; el `subscriber` toma `media_requested`, `transcription_started`, `language_detected`, `transcription_completed`, `transcription_failed` y `transcription_canceled`. El servicio de transcripción debe aceptar órdenes de este servicio y, si comprueba firmas, confiar en su clave de firma para esos tres tipos.

### A través de su API

```bash
SERVICES_TRANSPORT=api
TRANSCRIPTION_URL=https://transcription.example.org
TRANSCRIPTION_KEY_FILE=/run/secrets/captioning-service/transcription-key
POLL_INTERVAL_MS=15000
```

Pida una clave con `transcriptions:read` y `transcriptions:write`; se usa para pedir, para consultar periódicamente y, cuando se cancela un subtitulado, para llamar a `DELETE /v1/transcriptions/{uuid}`. Con `api` o `both`, el `worker` no arranca sin `TRANSCRIPTION_URL`, y solo entonces lee la clave.

### Los hosts de medios que puede leer

Sea cual sea el transporte, el propio servicio de transcripción consulta la dirección del permiso. Comprueba cada dirección con su propia lista de hosts de medios permitidos. Añada a esa lista:

- el host del gestor de archivos, al que apunta la dirección del permiso, como `files.example.org`;
- el host del proveedor de almacenamiento al que redirige el gestor de archivos, como `media.example.org`.

Sin ellos, la transcripción falla y el subtitulado falla con `transcription_<code>` por la dirección rechazada.

## 4. El servicio de traducción

### Por el bus

El `worker` envía `translation.translate_content` y `translation.cancel_translation`; el `subscriber` toma `translation_started`, `translation_completed`, `translation_failed`, `translation_request_completed` y `translation_canceled`. Si el servicio de traducción comprueba firmas, debe confiar en la clave de firma de este servicio para esos dos tipos.

### A través de su API

```bash
TRANSLATION_URL=https://translation.example.org
TRANSLATION_KEY_FILE=/run/secrets/captioning-service/translation-key
```

Pida una clave con `translations:read` y `translations:write`; se usa para pedir, para consultar periódicamente y, cuando se cancela un subtitulado, para llamar a `DELETE /v1/translations/{uuid}`. Con `api` o `both`, el `worker` no arranca sin `TRANSLATION_URL`. `SERVICES_TRANSPORT` se aplica a la vez a la transcripción y a la traducción.

### Idiomas

El servicio de traducción decide qué pares de idiomas traduce. Un idioma de destino al que no puede llegar desde el idioma de la voz hace fallar solo su propia pista, con `translation_pair_unsupported`. Elija `DEFAULT_TARGET_LANGUAGES` entre los idiomas a los que traduce.

## 5. Firmas y campos sellados

Opcionales y desactivados por defecto. Actívelos cuando el bus se comparta con sistemas en los que no confía plenamente. [Seguridad](page:concepts/security) explica cada capa.

1. Cree las claves del servicio de subtitulado, indicando todos los tipos que puede firmar: sus propios eventos y las órdenes que envía a los otros tres.

   ```bash
   docker run --rm ghcr.io/didactika/captioning-service:1.0.0 node dist/main.keys.js --event-keys --namespace captioning \
     --types captioning.*,transcription.transcribe_media,transcription.provide_media,transcription.cancel_transcription,translation.translate_content,translation.cancel_translation,file-manager.issue_read_grant,file-manager.read_attachment,file-manager.store_attachment,file-manager.revoke_read_grant
   ```

   Muestra la clave privada de firma, la entrada para las claves de confianza de los otros servicios, la clave privada de cifrado y la entrada para sus claves de destinatarios.

2. Dé a los otros servicios lo que necesitan de este:

   | Servicio | Recibe | Para que |
   |---|---|---|
   | Gestor de archivos | La entrada de clave de confianza, en su `EVENT_TRUSTED_KEYS_FILE` | Acepte `issue_read_grant`, `read_attachment`, `store_attachment` y `revoke_read_grant` firmados por este servicio |
   | Gestor de archivos | La entrada de clave de destinatario (`namespace: captioning`), en su `EVENT_RECIPIENT_KEYS_FILE` | Selle `grant.url` de `read_grant_issued` para este servicio |
   | Transcripción | La entrada de clave de confianza | Acepte `transcribe_media`, `provide_media` y `cancel_transcription` |
   | Traducción | La entrada de clave de confianza | Acepte `translate_content` y `cancel_translation` |
   | Solicitantes y consumidores de los eventos | La entrada de clave de confianza | Puedan comprobar los eventos `captioning.*` |

3. Tome de los otros servicios lo que necesita este:

   | De | Qué | Dónde va aquí |
   |---|---|---|
   | Gestor de archivos, transcripción, traducción | La entrada de su clave de firma | `EVENT_TRUSTED_KEYS_FILE`, para poder comprobar sus eventos |
| Transcripción | La entrada de su clave de cifrado (`namespace: transcription`) | `EVENT_RECIPIENT_KEYS_FILE`, para que `media.url` de `transcribe_media` y de `provide_media` se selle para él |
   | Solicitantes que envían `caption_file` | La entrada de su clave de firma, con `types` fijado en `["captioning.caption_file", "captioning.cancel_captioning"]` | `EVENT_TRUSTED_KEYS_FILE` |

4. Configure las variables de `api`, `worker` y `subscriber`, y reinícielos:

   ```bash
   EVENT_SIGNING_KEY_FILE=/run/secrets/captioning-service/event-signing.pem
   EVENT_TRUSTED_KEYS_FILE=/run/secrets/captioning-service/event-trusted-keys.json
   EVENT_SIGNATURE_CHECK=verify
   EVENT_ENCRYPTION_KEY_FILE=/run/secrets/captioning-service/event-encryption.pem
   EVENT_RECIPIENT_KEYS_FILE=/run/secrets/captioning-service/event-recipient-keys.json
   ```

5. Cuando todos los servicios firmen y el gestor de archivos selle la dirección, endurezca las comprobaciones:

   ```bash
   EVENT_SIGNATURE_CHECK=require
   EVENT_ENCRYPTION_CHECK=require
   ```

   `EVENT_ENCRYPTION_CHECK=require` rechaza un `read_grant_issued` cuyo `grant.url` llega en claro.

[Firmar y sellar los mensajes](page:guides/sign-and-seal-messages) muestra los archivos completos.

## 6. Comprobar la cadena

1. Pida el subtitulado de un archivo corto con voz:

   ```bash
   curl -H "$AUTH" -H "content-type: application/json" -X POST $CP/v1/captionings \
     -d '{ "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, "target_languages": ["en"] }'
   ```

2. Léalo cada pocos segundos y compruebe cada paso:

   | Lo que ve | El eslabón que funciona |
   |---|---|
   | `status: transcribing` y un `transcription.uuid` | El gestor de archivos dio un permiso y se hizo la petición al servicio de transcripción |
   | `status: translating` y un `translation.uuid` | Llegó la transcripción; se hizo la petición al servicio de traducción |
   | Pistas `stored` | El gestor de archivos guardó los subtítulos |
   | `status: completed` | Toda la cadena |

3. El punto donde se detiene indica qué eslabón falta:

   | Se detiene en | Qué revisar |
   |---|---|
| `waiting`, sin `transcription.uuid` | El `worker` no está en marcha, el archivo todavía no está disponible (`waiting_on: file_manager.file`) o, cuando el permiso se pide antes que la orden, el gestor de archivos no responde a `issue_read_grant`, su respuesta se rechaza o no está vinculada, o `FILE_MANAGER_URL` y su clave son incorrectas |
| `transcription_requested` durante mucho tiempo | El `publisher` no está enviando, el servicio de transcripción no recibió la orden o su cola es larga |
| `transcribing` durante mucho tiempo | El servicio de transcripción no puede leer la dirección o sus eventos no llegan a este servicio |
   | `translating` con pistas `pending` | El servicio de traducción no recibió la orden, o sus eventos no llegan a este servicio |
   | Pistas `ready` | El gestor de archivos no responde a `store_attachment` |
   | `needs_review` con pistas `held` | No es un eslabón roto: la transcripción o una traducción informó de tramos que comprobar. Véase [Revisar un subtitulado](page:guides/review-a-captioning) |
   | `failed` | `failure.reason_code`; véase [Errores](page:reference/errors) |

`GET /v1/operations/metrics` muestra las llamadas hechas a cada servicio a través de su API, con los fallos y el tiempo medio; los registros del `subscriber` muestran cada mensaje que rechazó o ignoró. [Resolución de problemas](page:guides/troubleshooting) recorre cada síntoma.
