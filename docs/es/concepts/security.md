---
title: Seguridad
summary: Claves de servicio, tokens y ámbitos, quién ve qué subtitulados, los límites de peticiones, qué se comprueba en la entrada, las claves de los otros servicios, qué se conserva, cómo se expone cada pieza en la red y cómo se firman y se sellan los mensajes del bus.
order: 50
---

Esta página describe cómo decide el servicio quién puede hacer qué, qué comprueba, qué secretos guarda, qué conserva y cómo se llega a sus piezas. Los pasos para crear y gestionar credenciales están en [Autenticación](page:guides/authentication).

## Credenciales

Todas las rutas de la API necesitan `Authorization: Bearer <credential>`, salvo `GET /health/live` y `GET /health/ready`. Se aceptan dos tipos de credencial, juntos o por separado; al menos uno debe estar configurado, o la API no arranca.

### Claves de servicio

Una *clave de servicio* es una credencial aleatoria que crea el operador con el comando `keys` de la imagen. Tiene la forma `svk_<id>.<secret>`: el `id` da nombre a la clave, y el secreto son 32 bytes aleatorios escritos en base64url.

| Propiedad | Detalle |
|---|---|
| Almacenamiento | El archivo de claves (`AUTH_KEYS_FILE`) contiene solo una huella Argon2id de cada secreto, nunca la clave |
| Comprobación | El `id` indica qué entrada comprobar, así que una clave cuesta una comprobación, no una por entrada. Comprobar una huella Argon2id tarda decenas de milisegundos a propósito |
| Memoria | Una clave que ha superado la comprobación se recuerda durante un minuto por el SHA-256 de la clave completa, para que un cliente con mucha actividad no pague la comprobación en cada llamada. Su fecha de caducidad y su revocación se aplican igualmente mientras se recuerda |
| Cambios | El archivo se vuelve a leer cuando cambia, como máximo una vez cada `AUTH_KEYS_RELOAD_SECONDS` (30 segundos); al volver a leerlo también se olvidan las claves recordadas. Las claves se añaden, se rotan y se revocan sin reiniciar |
| Caducidad e interruptor | Una entrada puede llevar `expires_at` y `disabled: true` |
| Un archivo dañado | Un archivo que no puede leerse deja las claves como estaban, y el registro lo indica |

### Tokens

Un *JWT* es un token firmado emitido por un proveedor de identidad. Con `AUTH_JWT_ISSUER` configurado, el servicio acepta los tokens de ese emisor y comprueba:

- la firma, con uno de los algoritmos de `AUTH_JWT_ALGORITHMS` (`RS256`, `PS256`, `ES256`, `EdDSA` por defecto), con las claves públicas del emisor, tomadas de `AUTH_JWT_JWKS_URL` o de `AUTH_JWT_PUBLIC_KEY_FILE`;
- el emisor (`iss`) y la audiencia (`aud`, `AUTH_JWT_AUDIENCE`);
- la caducidad (`exp`) y el inicio de validez (`nbf`), con un minuto de tolerancia para los relojes;
- que están presentes los claims `sub` y `exp`.

Los ámbitos proceden del claim que indica `AUTH_JWT_SCOPE_CLAIM` (`scope`), como lista o como texto separado por espacios.

## Ámbitos

| Ámbito | Permite |
|---|---|
| `captionings:read` | Listar y leer los subtitulados propios y el texto de sus idiomas, y leer los contratos del servicio |
| `captionings:write` | Pedir y cancelar subtitulados, y reintentar sus idiomas fallidos |
| `captionings:review` | Aprobar, transcribir de nuevo o rechazar los subtitulados de todos los solicitantes que esperan una revisión, y leer el texto de sus idiomas |
| `captionings:read_all` | Leer los subtitulados de todos los solicitantes, también los iniciados por órdenes o por archivos nuevos. No permite cancelarlos ni reintentarlos |
| `operations:read` | Leer la cola y las métricas |

Una credencial sin el ámbito de una ruta recibe `403 insufficient_scope`, y `detail` indica el ámbito. Una ruta a la que se le olvidó indicar su ámbito queda cerrada, no abierta.

## Quién ve qué

Cada subtitulado pertenece a la identidad que lo inició: `key:<id>` para una clave de servicio, `token:<sub>` para un token, `order` para los subtitulados que llegaron como órdenes y `file-manager` para los iniciados por `file_available`.

- Un solicitante ve, lista, lee y cancela solo sus propios subtitulados.
- Un subtitulado de otro solicitante responde `404`, como si no existiera, para que nadie averigüe qué existe preguntando.
- Con `captionings:read_all`, un solicitante ve todos los subtitulados; sigue cancelando y reintentando solo los suyos.
- Un `request.uuid` que ya usó otro solicitante, o un subtitulado que borró la retención, responde `409 request_uuid_taken`, con o sin `captionings:read_all`.

## Límites de peticiones

Cada identidad puede hacer `RATE_LIMIT_PER_MINUTE` peticiones por minuto (600 por defecto), contadas por su sujeto una vez comprobada su credencial, de modo que quienes llaman desde una misma dirección no comparten presupuesto. Las autenticaciones fallidas se cuentan por dirección, las mismas por minuto; una dirección que las supera recibe `429 rate_limited` antes de comprobar ninguna credencial, así que probar claves no cuesta nada. Las rutas de estado de salud no se limitan. Los contadores viven en cada réplica de la API.

Con `TRUST_PROXY=true`, la dirección del cliente se lee de las cabeceras que añade un proxy inverso. Actívelo solo cuando la API esté detrás de un proxy que usted controle; de lo contrario, quien llama podría falsificar su dirección.

## Qué se comprueba en la entrada

| Comprobación | Respuesta cuando falla |
|---|---|
| Cada cuerpo y cada consulta se valida con su esquema; se rechazan los campos que no figuran en el contrato | `400 invalid_request`, con el primer problema en `detail` |
| Cada `uuid`, en el cuerpo, la ruta y la consulta, es un uuid | `400 invalid_request` |
| Códigos de idioma: dos o tres letras, con una región opcional | `400 invalid_request` |
| `request.reference` de 200 caracteres como máximo; `priority` uno de `high`, `normal`, `low` | `400 invalid_request` |
| No más idiomas de destino que `MAX_TARGETS` | `422 too_many_languages` |
| Tamaño del cuerpo: como máximo `BODY_LIMIT_BYTES` (16 MiB) | `413` |

Los mensajes que toma el `subscriber` también se validan con sus esquemas; uno que no sigue su esquema se confirma, se registra y nunca se reintenta.

La referencia se devuelve sin cambios en cada respuesta y en cada evento, y viaja a los servicios de transcripción y de traducción dentro de las solicitudes: no ponga en ella secretos ni datos personales.

Los errores se escriben como `application/problem+json` con un `code` estable. Nunca llevan una traza de pila ni datos internos; un error inesperado responde `500 internal_error` y se escribe en el registro.

## Respuestas

Cada respuesta de la API lleva:

| Cabecera | Valor | Por qué |
|---|---|---|
| `cache-control` | `no-store` | Nadie entre medias guarda una copia |
| `x-content-type-options` | `nosniff` | Una respuesta nunca se interpreta como algo que no es |
| `referrer-policy` | `no-referrer` | Ninguna dirección se filtra a otro sitio |
| `content-security-policy` | `default-src 'none'; frame-ancestors 'none'` | Una respuesta no puede cargar nada ni mostrarse dentro de un marco |

Los navegadores solo pueden llamar a la API desde los orígenes que figuran en `CORS_ORIGINS`; por defecto, ninguno.

## Las claves de los otros servicios

Con los transportes que usan sus API, el `worker` llama al gestor de archivos, al servicio de transcripción y al servicio de traducción con claves de servicio que estos crearon para el servicio de subtitulado. Dé a cada una solo los ámbitos que necesita:

| Servicio | Ámbitos | Necesaria con |
|---|---|---|
| Gestor de archivos | `files:read`, `grants:create`, `attachments:write` | `FILE_MANAGER_TRANSPORT=api`, o `bus` con `FILE_MANAGER_URL` para revocar permisos a través de la API |
| Transcripción | `transcriptions:read`, `transcriptions:write` | `SERVICES_TRANSPORT` `api` o `both` |
| Traducción | `translations:read`, `translations:write` | `SERVICES_TRANSPORT` `api` o `both` |

Guarde cada clave en un archivo propio a partir de un secreto de la plataforma y apunte `FILE_MANAGER_KEY_FILE`, `TRANSCRIPTION_KEY_FILE` y `TRANSLATION_KEY_FILE` a ellos. Las variables `FILE_MANAGER_KEY`, `TRANSCRIPTION_KEY` y `TRANSLATION_KEY` reciben la propia clave y solo se leen cuando la variable del archivo no tiene valor; prefiera los archivos, que mantienen los secretos fuera del entorno. Las claves de transcripción y de traducción solo se leen cuando `SERVICES_TRANSPORT` usa sus API, y la del gestor de archivos siempre que `FILE_MANAGER_URL` tiene valor; cada una se lee una vez, al arrancar el `worker`: después de cambiar una, reinícielo.

## La dirección de los medios

La dirección de un permiso de lectura permite a quien la tenga leer los medios de un archivo hasta que caduca. El servicio la trata con cuidado:

- se crea cuando hace falta, nunca antes: cuando el servicio de transcripción pide el medio (lo predeterminado por el bus) o justo antes de pedir la transcripción; vale durante `MEDIA_GRANT_SECONDS` (una hora por defecto);
- indica una sola variante, la más ligera con audio, de modo que el servicio de transcripción solo puede leer esa;
- en el bus, puede viajar sellada en ambos sentidos: del gestor de archivos a este servicio en `grant.url` de `read_grant_issued`, y de este servicio al de transcripción en `media.url` de `transcribe_media` o de `provide_media`. Todos los servicios vinculados a `read_grant_issued` ven ese evento, por eso conviene que la dirección vaya sellada;
- con `EVENT_ENCRYPTION_CHECK=require`, se rechaza un `read_grant_issued` cuyo `grant.url` llega en claro.

Reduzca `MEDIA_GRANT_SECONDS` para acortar la vida de una dirección; el servicio renueva un permiso que deja de funcionar antes de leerse, hasta `MEDIA_GRANT_RENEWALS` veces.

## Qué se conserva

| Dato | Se conserva |
|---|---|
| El subtitulado: archivo, idiomas, estado, historial, fallo, los identificadores enviados a los otros servicios | `RETENTION_REQUEST_DAYS` después de terminar (30 días) |
| El contenido de una pista | Hasta que se guarda, se conserva, falla o se cancela; después, solo su huella. El original conserva su texto mientras haya un idioma fallido |
| Las partes de un resultado | Hasta que se unen o termina el subtitulado |
| Trabajos, con sus detalles; un trabajo que lleva un permiso guarda su dirección sellada hasta que termina | `RETENTION_FINISHED_JOB_DAYS` (7) o `RETENTION_FAILED_JOB_DAYS` (30) |
| Los mensajes enviados y recibidos, tal como se escribieron o llegaron | `RETENTION_MESSAGE_DAYS` (7) |
| El registro de auditoría: quién pidió, reintentó, canceló o revisó qué subtitulado, y cada llamada rechazada | `RETENTION_AUDIT_DAYS` (365 días) |
| El registro de las llamadas a otros servicios: nombre, ruta sin identificadores, resultado y duración | `RETENTION_SERVICE_CALL_DAYS` (30 días) |

## Red

| Pieza | Escucha | Llega a |
|---|---|---|
| `api` | Puerto 3000 (`APP_PORT`). Acceda a ella a través de su proxy inverso o su ingress, con HTTPS | PostgreSQL |
| `worker` | Nada | PostgreSQL; las API de los otros servicios, cuando las usa un transporte |
| `subscriber` | Nada | PostgreSQL, RabbitMQ |
| `publisher` | Nada | PostgreSQL, RabbitMQ |
| Migración | Nada | PostgreSQL |

En el archivo de Compose, solo la API publica un puerto en la máquina. En Kubernetes, dos network policies imponen la tabla para el tráfico entrante: la API solo recibe tráfico desde su espacio de nombres y desde el espacio de nombres `ingress`, y el `worker`, el `subscriber` y el `publisher` no lo reciben de nadie. La base no restringe el tráfico saliente.

Cada contenedor se ejecuta con un usuario que no es root, con un sistema de archivos raíz de solo lectura, sin capacidades de Linux y sin posibilidad de obtener privilegios.

## Protección de los mensajes

Las órdenes y los eventos viajan por el bus de mensajes. Quien pueda publicar en el exchange podría enviar una orden en nombre de otro sistema, o responder en nombre del gestor de archivos; quien pueda leer el tráfico o una cola podría leer la dirección de un medio. Cuatro capas se ocupan de ello. Todas son opcionales y están desactivadas por defecto, y cada una se activa por separado, de modo que pueden adoptarse sistema a sistema.

| Capa | Protege frente a | Cómo activarla |
|---|---|---|
| TLS hacia el broker de mensajes | Alguien en la red que lee o cambia los mensajes entre un proceso y el broker de mensajes | `RABBITMQ_URL=amqps://…`, y `NODE_EXTRA_CA_CERTS` cuando el certificado del broker de mensajes procede de una autoridad de certificación privada |
| Firmas | Un mensaje falsificado o cambiado por alguien que puede publicar en el exchange o llegar al broker de mensajes; un sistema que envía un tipo de mensaje que no debería enviar | `EVENT_SIGNING_KEY_FILE` en el emisor; `EVENT_SIGNATURE_CHECK` y `EVENT_TRUSTED_KEYS_FILE` en el receptor |
| Campos sellados | Que cualquiera salvo el receptor lea un campo sensible: otros consumidores, los administradores del broker de mensajes, sus registros y sus copias guardadas | `EVENT_RECIPIENT_KEYS_FILE` en el emisor; `EVENT_ENCRYPTION_KEY_FILE` en el receptor |
| Campos rechazados en claro | Un emisor que olvidó sellar un campo que el receptor espera sellado | `EVENT_ENCRYPTION_CHECK=require` en el receptor |

TLS protege los mensajes solo durante el trayecto. Las firmas y los campos sellados permanecen con el mensaje, también dentro del broker de mensajes y de sus colas.

### Firmas

Una *firma* demuestra quién escribió un mensaje y que nadie lo cambió. El servicio usa *Ed25519*: el emisor guarda una clave privada y da a cada receptor la clave pública correspondiente. La firma cubre el tipo del mensaje, que es su clave de enrutamiento, su identificador de mensaje y todo su cuerpo, escrito como JSON canónico (claves ordenadas, sin espacios). Cualquier cambio en el cuerpo hace que falle, y un cuerpo firmado no puede reutilizarse con otro tipo.

Cuando `EVENT_SIGNING_KEY_FILE` está configurada, el servicio firma cada mensaje que escribe en su bandeja de salida, tanto sus eventos como sus órdenes a los otros servicios, y el `publisher` envía la firma con él en dos cabeceras: `x-signature-key`, la huella de la clave, y `x-signature`. Cada clave de `EVENT_TRUSTED_KEYS_FILE` puede indicar en `types` los tipos de mensaje que puede firmar, de modo que un sistema con una clave válida tampoco puede firmar los mensajes de otro.

El `subscriber` comprueba cada mensaje que toma, tanto las órdenes de los solicitantes como los eventos del gestor de archivos, de transcripción y de traducción:

| `EVENT_SIGNATURE_CHECK` | Mensaje sin firmar | Mensaje firmado por una clave de confianza permitida para su tipo | Clave desconocida, clave no permitida para el tipo o firma que no es válida |
|---|---|---|---|
| `off` | Se acepta | Se acepta | Se acepta |
| `verify` | Se acepta | Se acepta | Se rechaza |
| `require` | Se rechaza | Se acepta | Se rechaza |

`verify` está pensado para el periodo en que los otros sistemas empiezan a firmar; cambie a `require` cuando todos lo hagan.

### Campos sellados

Un campo sellado solo puede leerlo su receptor: un texto de la forma `sealed:v1:<fingerprint>:<data>`, cifrado con una clave acordada mediante *X25519*, derivada con *HKDF-SHA256* y usada con *AES-256-GCM*, y vinculado al tipo del mensaje y a la ruta del campo.

| Campo | Lo sella | Para | Cuándo |
|---|---|---|---|
| `grant.url` de `file-manager.read_grant_issued` | El gestor de archivos | Este servicio | El gestor de archivos tiene la clave pública de este servicio entre sus claves de destinatarios |
| `media.url` de `transcription.transcribe_media` y de `transcription.provide_media` | Este servicio (el `worker`) | El servicio de transcripción | El `EVENT_RECIPIENT_KEYS_FILE` de este servicio tiene una entrada para el espacio de nombres del servicio de transcripción |

El `subscriber` abre cada campo sellado que encuentra con las claves de `EVENT_ENCRYPTION_KEY_FILE`; si ninguna lo abre, el mensaje se rechaza. Con `EVENT_ENCRYPTION_CHECK=require`, también se rechaza un `read_grant_issued` cuyo `grant.url` llegó en claro.

### Claves y rotación

Cada clave se identifica por su *huella*: los primeros 16 bytes del SHA-256 de su clave pública en bruto, escritos como 32 caracteres hexadecimales. Un receptor encuentra la clave de un mensaje por esa huella, así que varias claves pueden ser válidas a la vez y una clave se rota sin detener el tráfico. Los archivos solo se leen cuando arranca un proceso: después de cambiar uno, reinicie los procesos que lo leen.

| Clave | Cómo rotarla |
|---|---|
| La clave de firma de este servicio | Añada la nueva clave pública al `EVENT_TRUSTED_KEYS_FILE` de los servicios gestor de archivos, de transcripción y de traducción y de cualquier consumidor de los eventos, junto a la anterior, y reinícielos. Después, apunte `EVENT_SIGNING_KEY_FILE` a la nueva clave privada y reinicie `api`, `worker` y `subscriber`. Retire la clave pública anterior cuando la bandeja de salida no contenga ningún mensaje firmado con ella |
| La clave de cifrado de este servicio | Añada la nueva clave privada a `EVENT_ENCRYPTION_KEY_FILE`, junto a la anterior, y reinicie el `subscriber`. Después, sustituya la clave pública de `captioning` en las claves de destinatarios del gestor de archivos y reinícielo. Retire la clave privada anterior cuando no quede en las colas ningún mensaje sellado con ella |
| La clave de otro servicio | Ese servicio rota la suya; este servicio incluye su nueva clave pública junto a la anterior en `EVENT_TRUSTED_KEYS_FILE`, o sustituye su entrada en `EVENT_RECIPIENT_KEYS_FILE` |

[Firmar y sellar los mensajes](page:guides/sign-and-seal-messages) muestra cómo crear las claves y dónde va cada parte.

### Un mensaje rechazado

Un mensaje que no supera alguna de estas comprobaciones se confirma, se escribe en el registro del `subscriber` como aviso (`Rejected the message <type> <id>: <reason>`) y nunca se reintenta: volver a intentarlo no lo haría de confianza. No va a la cola `ORDER_DEAD_LETTER_QUEUE`, y no se guarda nada de él. Una respuesta rechazada deja su subtitulado donde estaba hasta el plazo de su etapa. [Resolución de problemas](page:guides/troubleshooting) indica todos los motivos.

### Usuarios en RabbitMQ

Dé a cada servicio su propio usuario en el broker de mensajes, nunca uno compartido, con permisos limitados a lo que usa:

| Permiso | Qué necesita el servicio de subtitulado |
|---|---|
| Configure | El exchange `EVENT_EXCHANGE` y sus propias colas, `ORDER_QUEUE`, `ORDER_RETRY_QUEUE` y `ORDER_DEAD_LETTER_QUEUE`: el `publisher` y el `subscriber` los declaran al arrancar |
| Write | El exchange, para publicar sus eventos y órdenes, y sus propias colas, para mover un mensaje a `ORDER_RETRY_QUEUE` o a `ORDER_DEAD_LETTER_QUEUE` |
| Read | Sus propias colas, y el exchange, para vincular su cola a él |
| Permisos de topic sobre el exchange | Publicar las claves de enrutamiento de su espacio de nombres y de las órdenes que envía a los demás; vincularse a las claves de enrutamiento que toma |

Por ejemplo, con los nombres predeterminados:

```bash
rabbitmqctl add_user captioning '<password>'
rabbitmqctl set_permissions -p <vhost> captioning '^(events|captioning\.inbox.*)$' '^(events|captioning\.inbox.*)$' '^(events|captioning\.inbox.*)$'
rabbitmqctl set_topic_permissions -p <vhost> captioning events \
  '^(captioning\..*|transcription\.(transcribe_media|provide_media|cancel_transcription)|translation\.(translate_content|cancel_translation)|file-manager\.(issue_read_grant|read_attachment|store_attachment|revoke_read_grant))$' \
  '^(captioning|file-manager|transcription|translation)\..*$'
```

Un solicitante necesita, a su vez, el derecho a publicar las claves de enrutamiento de las órdenes que envía, como `captioning.caption_file`. Los permisos en el broker de mensajes limitan quién puede publicar; las firmas demuestran quién lo hizo, aunque un usuario tenga más derechos de los que debería.
