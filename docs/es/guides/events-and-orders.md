---
title: Eventos y órdenes
summary: Cómo pedir subtitulados a través del bus de mensajes y seguirlos por sus eventos, con las claves de enrutamiento, un ejemplo completo de cada mensaje, las reglas de orden y repetición, los avisos para los operadores y cómo firmar y comprobar los mensajes.
order: 60
---

Además de su API HTTP, el servicio se comunica a través de un bus de mensajes RabbitMQ. Una aplicación puede enviarle *órdenes* (mensajes que le piden que haga algo) y escuchar sus *eventos* (mensajes que cuentan lo que ha ocurrido). El servicio también usa el bus para comunicarse con los servicios gestor de archivos, de transcripción y de traducción; esa parte se trata en [Conectar los tres servicios](page:guides/connect-the-three-services).

[Referencia: eventos](page:reference/events) indica todos los campos de todos los mensajes; el [documento AsyncAPI](asset:api/asyncapi.yaml) es el contrato.

## Qué necesita

| Qué | Dónde |
|---|---|
| Un broker de mensajes RabbitMQ | `RABBITMQ_URL` del `subscriber` y del `publisher`. Use `amqps` |
| Eventos activados | `EVENTS_ENABLED=true` en la `api`, el `worker`, el `subscriber` y el `publisher` |
| El `subscriber` en marcha | Lee las órdenes. No hace falta si solo escucha eventos |
| El `publisher` en marcha | Envía los eventos |
| El exchange | `EVENT_EXCHANGE`, un exchange de tipo topic, `events` por defecto |
| El espacio de nombres | `EVENT_NAMESPACE`, `captioning` por defecto: la primera parte de cada clave de enrutamiento de este servicio |

Con Docker Compose, el perfil `events` arranca el broker de mensajes, el `subscriber` y el `publisher`; véase [Instalación](page:getting-started/installation).

## Claves de enrutamiento

Cada mensaje viaja por el exchange con la clave de enrutamiento `<namespace>.<name>`, y su propiedad AMQP `type` contiene el mismo valor. Las órdenes y los eventos de este servicio, con los valores predeterminados:

| Clave de enrutamiento | Tipo | Lo envía | Cuándo |
|---|---|---|---|
| `captioning.caption_file` | Orden | Usted | Quiere subtitular un archivo |
| `captioning.cancel_captioning` | Orden | Usted | Ya no quiere un subtitulado |
| `captioning.captioning_started` | Evento | El servicio | Se ha creado un subtitulado |
| `captioning.caption_published` | Evento | El servicio | Se ha guardado un idioma, o se ha conservado un subtítulo de una persona |
| `captioning.caption_failed` | Evento | El servicio | Ha fallado un idioma; se puede reintentar |
| `captioning.caption_canceled` | Evento | El servicio | Se ha cancelado un idioma junto con su subtitulado |
| `captioning.captioning_review_required` | Evento | El servicio | Todos los textos están listos y la transcripción o una traducción informó de tramos que comprobar; las pistas afectadas quedan retenidas hasta que una persona decide ([Revisar un subtitulado](page:guides/review-a-captioning)) |
| `captioning.captioning_completed` | Evento | El servicio | Han terminado todos los idiomas, con al menos uno guardado o conservado, o el medio no tenía voz; de nuevo cuando un reintento lo reabrió |
| `captioning.captioning_failed` | Evento | El servicio | El subtitulado no puede completarse |
| `captioning.captioning_canceled` | Evento | El servicio | Se ha cancelado, a petición o porque se borró su archivo |
| `captioning.notification_generated` | Evento | El servicio | Un trabajo en segundo plano terminó en fallo; está pensado para los operadores |

Cada mensaje es JSON. Empieza por `uuid`, el identificador del mensaje, y `fired_at`, cuándo ocurrió, en ISO 8601 UTC con milisegundos, seguidos de objetos en snake_case. Cada evento de este servicio identifica su subtitulado con `captioning.uuid` y, cuando la hubo, `captioning.reference`, y su archivo con `file.uuid`.

## Pedir un subtitulado

Publique en el exchange `events`, con la clave de enrutamiento `captioning.caption_file` y la propiedad AMQP `type` fijada en el mismo valor:

```json
{
  "uuid": "834247f9-d5d8-483b-91c1-190e8b100840",
  "fired_at": "2026-12-11T09:00:00.000Z",
  "request": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01", "priority": "high" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "source_language": "es",
  "target_languages": ["en", "pt"]
}
```

El cuerpo es el de `POST /v1/captionings` con los campos de sobre `uuid` y `fired_at`. `source_language`, `target_languages` y `force` son opcionales, como en la API. Las diferencias:

- `request.uuid` es obligatorio: pasa a ser el `uuid` del subtitulado, y es la forma de reconocer los eventos que responden a su orden.
- Una orden que la API rechazaría se guarda y termina de inmediato en `captioning_failed`, porque usted espera un evento: `too_many_languages` cuando hay más idiomas de destino que `MAX_TARGETS`, `captioning_in_progress` cuando el archivo ya tiene un subtitulado en curso y `auto_captions_exist` con `EXISTING_AUTO_CAPTIONS=keep`, sin `force: true` y con subtítulos automáticos guardados por este servicio. Antes se publica `captioning_started`.

Los subtitulados que llegan como órdenes pertenecen a la identidad `order`. A través de la API solo pueden leerse con el ámbito `captionings:read_all`.

### Qué hace el `subscriber` con un mensaje

| Situación | Qué ocurre |
|---|---|
| La orden es válida | El subtitulado se guarda y su inicio se pone en cola, como a través de la API. Un `request.uuid` que ya existe no crea trabajo nuevo |
| El mismo mensaje se entrega dos veces | Se registra en una bandeja de entrada al llegar, y una entrega repetida no hace nada dos veces |
| El mensaje no sigue su esquema | Se confirma y se registra como `Ignored the order <type> <id>: <problem>`, y nunca se reintenta: volvería a fallar igual |
| Su firma o un campo sellado no supera las comprobaciones | Se confirma y se registra como rechazado, con el motivo, nunca se reintenta y ningún evento lo responde |
| No puede guardarse, por ejemplo porque la base de datos no responde | Va a la cola `ORDER_RETRY_QUEUE` (`<ORDER_QUEUE>.retry` por defecto) y vuelve tras `ORDER_RETRY_DELAY_MS` (10 segundos). Tras `ORDER_MAX_ATTEMPTS` intentos (5), va a `ORDER_DEAD_LETTER_QUEUE` (`<ORDER_QUEUE>.dead` por defecto) |

El `subscriber` lee de `ORDER_QUEUE` (`captioning.inbox` por defecto), vinculada al exchange con una clave de enrutamiento exacta por mensaje, y toma hasta `ORDER_PREFETCH` mensajes a la vez (16). La misma cola recibe los eventos de los otros servicios con los que trabaja este.

## Cancelar

Publique `captioning.cancel_captioning`:

```json
{
  "uuid": "b56cd760-d3f9-4280-a0d8-e7d1f7f5b4f7",
  "fired_at": "2026-12-11T09:03:09.500Z",
  "request": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" }
}
```

Hace lo mismo que `DELETE /v1/captionings/{uuid}`: el subtitulado en curso se cancela con sus idiomas abiertos (cada uno con `caption_canceled`), se cancela el trabajo pedido a los servicios de transcripción y de traducción (mediante órdenes en el bus, o a través de su API con `SERVICES_TRANSPORT=api`) y se publica `captioning_canceled`. Un subtitulado que ha terminado se queda como está. Si la cancelación llega antes que la orden que pide el subtitulado, el servicio guarda un subtitulado cancelado con ese `uuid` y no publica nada; el `caption_file` posterior no crea trabajo ni publica nada.

## Escuchar los eventos

Declare una cola propia y vincúlela al exchange con las claves de enrutamiento que quiera. Para un solicitante, estas tres comunican todos los finales:

```text
captioning.captioning_completed
captioning.captioning_failed
captioning.captioning_canceled
```

### Los eventos de un subtitulado

Un subtitulado al inglés y al portugués que se completa publica:

1. `captioning_started`, una vez, cuando se crea;
2. `caption_published` por cada idioma, a medida que cada uno se guarda o se conserva, o `caption_failed` por uno que falla;
3. `captioning_completed`, cuando han terminado todos los idiomas y al menos uno se guardó o se conservó, o `captioning_failed` cuando ninguno.

Un idioma fallido que se reintenta a través de la API reabre su subtitulado: siguen de nuevo sus eventos (`caption_published` o `caption_failed`), y el subtitulado termina de nuevo con un `captioning_completed` o un `captioning_failed` nuevo. Tome el último como resultado, y el uuid de cada idioma (`track.uuid`, el mismo en cada reintento) para relacionar los eventos de un idioma.

Cuando la transcripción o una traducción informan de tramos que no pudieron hacer bien, `captioning_review_required` llega antes del final, y el final espera a una persona: si lo aprueba, se publican las pistas retenidas y sigue `captioning_completed`; si lo rechaza, cada idioma retenido publica `caption_failed` con `review_rejected` y el subtitulado termina con `captioning_completed` cuando se había guardado algún idioma, y con `captioning_failed` cuando no se había guardado ninguno; si lo devuelve a la transcripción, el mismo subtitulado vuelve a empezar y publica de nuevo sus eventos. Enlace también `captioning.captioning_review_required` si alguien de su equipo revisa.

```json
{
  "uuid": "6523de1d-ec46-4049-9547-3da874e4b5b6",
  "fired_at": "2026-12-11T09:00:00.100Z",
  "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "targets": ["en", "pt"]
}
```

`targets` son los idiomas de destino tal como se pidieron; la pista del idioma de la voz se añade cuando se conoce.

```json
{
  "uuid": "4274bb94-f10d-4e8c-92ee-a19237b9f696",
  "fired_at": "2026-12-11T09:02:18.300Z",
  "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "track": { "uuid": "ccdbdd72-f0a8-5f11-a318-37b4458403ab", "language": "es", "kind": "original", "key": "es-auto", "status": "stored" }
}
```

`status` es `stored` cuando este servicio guardó la pista, y `kept` cuando un subtítulo de una persona tenía su clave y se dejó tal como estaba. La pista en sí está en el gestor de archivos, con la clave `key`; los eventos no la llevan.

```json
{
  "uuid": "9cdf740d-cfa6-42d6-a83d-f07e938b60c6",
  "fired_at": "2026-12-11T09:02:31.400Z",
  "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "reference": "course-2026/unit-01" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "status": "completed",
  "language": "es",
  "languages": [
    { "uuid": "ccdbdd72-f0a8-5f11-a318-37b4458403ab", "language": "es", "kind": "original", "status": "stored", "key": "es-auto" },
    { "uuid": "9d9f5ab4-f18f-52f4-a742-78cd51f6261a", "language": "en", "kind": "translated", "status": "stored", "key": "en-auto" },
    { "uuid": "a4a06b82-046f-554e-b22f-1e7ffb7585c9", "language": "it", "kind": "translated", "status": "failed", "reason_code": "translation_pair_unsupported" }
  ]
}
```

`language` es el idioma de la voz, o `null` cuando el medio no tenía voz, en cuyo caso `languages` está vacío. Un idioma que falló lleva su `reason_code`. `status` es siempre `completed`: `completed_with_failures` ya no se publica, y cada idioma indica su propio resultado.

### Un subtitulado fallido

```json
{
  "uuid": "3e4f5a6b-7c8d-4e9f-8a0b-1c2d3e4f5a6b",
  "fired_at": "2026-12-11T09:00:01.000Z",
  "captioning": { "uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" },
  "failure": { "reason_code": "no_audio", "message": "No rendition of the file has audio.", "retryable": false }
}
```

[Errores](page:reference/errors) indica todos los `reason_code`.

### Un subtitulado cancelado

```json
{
  "uuid": "7a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
  "fired_at": "2026-12-11T09:03:10.000Z",
  "captioning": { "uuid": "ec786b8e-9100-44af-aea7-63057c93d17b" },
  "file": { "uuid": "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }
}
```

Se publica tanto si la cancelación vino de la API como de una orden o del borrado del archivo.

## Orden y repetición

- **No hay un orden pactado entre mensajes.** Los eventos pueden llegar en un orden distinto del que ocurrieron; un `caption_published` puede llegar después del `captioning_completed` de su subtitulado. Guarde el estado de cada subtitulado por `captioning.uuid` y el de cada pista por su `language`.
- **Un solo final por subtitulado.** Un subtitulado termina exactamente con uno de `captioning_completed`, `captioning_failed` o `captioning_canceled`, salvo una cancelación que llegó antes que su orden, que no publica nada. `captioning_review_required` no es un final: el subtitulado sigue terminando con uno de esos tres cuando una persona decide.
- **Órdenes en cualquier orden.** Una cancelación que llega antes que su orden deja el subtitulado cancelado.
- **Repetición.** Un evento puede entregarse más de una vez. Su `uuid` lo identifica: descarte uno que ya haya tratado. Una orden repetida no crea trabajo nuevo.
- **Un evento existe si y solo si se guardó su cambio.** Los eventos se escriben en una bandeja de salida en la misma transacción que el cambio, y el `publisher` los envía después. Si el broker de mensajes no está disponible, esperan en la bandeja de salida.

El `publisher` lee la bandeja de salida cada `PUBLISH_INTERVAL_MS` (2 segundos) y envía hasta `PUBLISH_BATCH_SIZE` mensajes cada vez (100). Cada mensaje se envía como mensaje persistente con el tipo de contenido `application/json`, la propiedad `message-id` fijada en su `uuid` y una cabecera `type` con su clave de enrutamiento; cuando el servicio firma, también las cabeceras `x-signature-key` y `x-signature`. Ningún mensaje supera `EVENT_MAX_BYTES` (1 MiB por defecto).

## Avisos para los operadores

`notification_generated` comunica que un trabajo en segundo plano terminó en fallo tras su último intento:

```json
{
  "uuid": "9a76b421-bd29-4f66-bc8a-821005a36844",
  "fired_at": "2026-12-11T09:12:44.010Z",
  "notification": {
    "kind": "captioning_job_failed",
    "severity": "error",
    "details_version": 1,
    "details": { "job_type": "TRACK_PUBLICATION", "captioning_uuid": "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11", "language": "en", "reason_code": "file_manager_unavailable", "attempts": 10 }
  }
}
```

Diríjalo a quien opera el servicio. Véase [Operación](page:guides/operations).

## Firmar y comprobar los mensajes

La firma y el sellado son opcionales y están desactivados por defecto. [Seguridad](page:concepts/security) explica de qué protege cada capa; esta sección muestra cómo activarlas.

Cada servicio que participa tiene dos pares de claves:

| Par de claves | La clave privada, que guarda el servicio | La clave pública, que se da a los demás |
|---|---|---|
| Firma, Ed25519 | `EVENT_SIGNING_KEY_FILE`: firma lo que publica el servicio | `EVENT_TRUSTED_KEYS_FILE` de los servicios que toman sus mensajes |
| Cifrado, X25519 | `EVENT_ENCRYPTION_KEY_FILE`: abre los campos sellados para el servicio | `EVENT_RECIPIENT_KEYS_FILE` de los servicios que sellan campos para él |

### Paso a paso

1. Cree las claves del servicio. El comando no escribe nada en ningún sitio; solo muestra. `--namespace` es el `EVENT_NAMESPACE` del servicio, y `--types` indica todos los tipos que puede firmar, sus propios eventos y las órdenes que envía a los otros servicios.

   ```bash
   docker run --rm ghcr.io/didactika/captioning-service:1.0.0 node dist/main.keys.js --event-keys --namespace captioning \
     --types captioning.*,transcription.transcribe_media,transcription.cancel_transcription,translation.translate_content,translation.cancel_translation,file-manager.issue_read_grant,file-manager.store_attachment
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
       "transcription.cancel_transcription",
       "translation.translate_content",
       "translation.cancel_translation",
       "file-manager.issue_read_grant",
       "file-manager.store_attachment"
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

   El archivo de claves de destinatarios contiene la clave de cifrado del servicio de transcripción, para que `media.url` de `transcribe_media` se selle para él:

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

### Firmar sin el código de este servicio

Un solicitante escrito en otro lenguaje firma así:

| Paso | Cómo |
|---|---|
| Firma | Ed25519 sobre el JSON canónico, con las claves ordenadas en todos los niveles y sin espacios, de `{"message_id", "payload", "type"}`: la propiedad AMQP `message_id`, todo el cuerpo y la propiedad AMQP `type`. Envíela en base64url en `x-signature`, y la huella de la clave en `x-signature-key` |
| Huella | Los primeros 16 bytes del SHA-256 de la clave pública en bruto de 32 bytes, en hexadecimal en minúsculas |

El propio servicio fija el `message_id` AMQP de cada mensaje en su `uuid`; hacer lo mismo mantiene ambos alineados.

### Ajustes

| Variable | Valor predeterminado | Proceso | Significado |
|---|---|---|---|
| `EVENT_SIGNING_KEY_FILE` | | `api`, `worker`, `subscriber` | Clave privada Ed25519 que firma lo que el servicio escribe en su bandeja de salida |
| `EVENT_SIGNATURE_CHECK` | `off` | `subscriber` | `off`, `verify` o `require`: cómo se comprueban las firmas de los mensajes que se toman |
| `EVENT_TRUSTED_KEYS_FILE` | | `subscriber` | Claves públicas de confianza y los tipos que puede firmar cada una |
| `EVENT_RECIPIENT_KEYS_FILE` | | `worker` | Claves públicas de los receptores para los que se sellan campos, por espacio de nombres |
| `EVENT_ENCRYPTION_KEY_FILE` | | `subscriber` | Claves privadas X25519 que abren los campos sellados para este servicio |
| `EVENT_ENCRYPTION_CHECK` | `off` | `subscriber` | `require` rechaza un `read_grant_issued` cuyo `grant.url` llegó en claro |

La `api`, el `worker` y el `subscriber` validan todos estas seis variables y cargan los archivos que indican al arrancar; la tabla indica qué proceso actúa sobre cada una. Todas las variables se describen en [Variables de entorno](page:reference/environment-variables).
