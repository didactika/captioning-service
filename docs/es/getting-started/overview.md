---
title: Visión general
summary: Qué es el servicio de subtitulado, qué recibe y qué devuelve, con qué servicios trabaja, de qué piezas se compone y qué términos usa esta documentación.
order: 10
---

El servicio de subtitulado da a los archivos de audio y vídeo de un gestor de archivos sus subtítulos. Para cada archivo produce una *pista original*, la voz escrita en el idioma en que se habla, y una *pista traducida* por cada idioma de destino. Cada pista es un archivo WebVTT guardado como adjunto de subtítulos del archivo en el gestor de archivos, de modo que quien reproduce el archivo encuentra sus subtítulos junto a él.

El servicio es un *orquestador*: un servicio cuyo trabajo consiste en hacer que otros servicios trabajen juntos. No tiene motor propio. Guarda el estado de cada subtitulado, envía cada paso al servicio que lo hace y escribe de vuelta el resultado.

## Qué recibe y qué devuelve

| Usted aporta | Usted obtiene |
|---|---|
| El `uuid` de un archivo del gestor de archivos | Un *subtitulado*: un registro que sigue el trabajo sobre ese archivo, con un estado, un historial y sus pistas |
| De forma opcional, el idioma de la voz | Si se omite, lo detecta el servicio de transcripción |
| De forma opcional, los idiomas a los que traducir | Si se omiten, los idiomas de `DEFAULT_TARGET_LANGUAGES` |
| De forma opcional, su propio identificador del subtitulado, un texto libre suyo y una prioridad | Pistas de subtítulos guardadas en el gestor de archivos: `es-auto`, `en-auto`, etc., de forma predeterminada, con etiquetas como `Español (auto)` |
| Nada, cuando el subtitulado automático está activado | Cada audio o vídeo nuevo que anuncia el gestor de archivos se subtitula por sí solo |

El servicio no conserva medios ni subtítulos propios una vez guardados: los medios permanecen en el gestor de archivos, y el contenido de una pista se olvida en cuanto el gestor de archivos lo ha guardado. Solo se conserva su huella.

Hay tres formas de iniciar un subtitulado:

- `POST /v1/captionings` en la API HTTP;
- una *orden*, un mensaje llamado `caption_file` publicado en un bus de mensajes RabbitMQ, con el mismo cuerpo;
- el evento `file_available` del gestor de archivos, que indica que un archivo nuevo está listo, cuando `AUTO_CAPTION` está activado.

## Los servicios con los que trabaja

| Servicio | Qué hace en un subtitulado |
|---|---|
| Gestor de archivos | Guarda el archivo. Avisa cuando un archivo está disponible o se ha borrado, da un *permiso de lectura* breve (una dirección que permite leer una variante del archivo durante un tiempo limitado) y guarda cada pista de subtítulos como adjunto del archivo |
| Servicio de transcripción | Lee el audio a través de la dirección del permiso de lectura y escribe la voz como *segmentos* con tiempos, en el idioma que detecta o que se le indica |
| Servicio de traducción | Traduce los segmentos a cada idioma de destino y conserva sus tiempos |

Los tres están documentados en este portal como productos independientes: el servicio gestor de archivos, el servicio de transcripción y el servicio de traducción. [Conectar los tres servicios](page:guides/connect-the-three-services) explica qué hay que dar a cada uno.

## Qué le ocurre a un subtitulado

1. El servicio guarda el subtitulado en el estado `waiting` y pone en cola su inicio.
2. Pide enseguida al servicio de transcripción que transcriba la variante más ligera del archivo que tiene audio; por el bus el permiso de lectura se obtiene solo cuando el servicio de transcripción pide el medio, así que es corto. El subtitulado queda en `transcription_requested` y después en `transcribing`.
3. Cuando llega la transcripción, el servicio escribe la pista original y pide al servicio de traducción los demás idiomas. El subtitulado está en `translating`.
4. Cada pista se guarda en el gestor de archivos mediante su propio trabajo en cuanto está lista.
5. Cuando han terminado todas las pistas, el subtitulado termina en `completed`, o en `failed` cuando no se pudo guardar ninguna pista.

[Cómo funciona](page:concepts/how-it-works) sigue los estados y los trabajos; [El recorrido de un subtitulado](page:concepts/the-flow-of-a-captioning) sigue lo que hace cada uno de los otros servicios.

## Las piezas

El servicio está escrito en TypeScript con NestJS. Es una sola imagen de contenedor que se ejecuta como cuatro procesos, más una segunda imagen que prepara la base de datos.

| Pieza | Qué hace |
|---|---|
| `api` | Responde a la API HTTP: pide, lista, lee, reintenta y cancela subtitulados, recibe las decisiones de una revisión y muestra la cola y las métricas. No guarda estado propio, así que pueden ejecutarse varias copias en paralelo |
| `worker` | Toma trabajo de la cola: inicios, consultas periódicas, resultados, el guardado de cada pista y el borrado de los datos antiguos. Es el único proceso que llama a los otros servicios |
| `subscriber` | Lee del bus de mensajes las órdenes del servicio, los eventos del gestor de archivos y los eventos de los servicios de transcripción y de traducción. Nunca llama a la red: guarda lo que llega y pone trabajos en cola |
| `publisher` | Envía al bus de mensajes los eventos del servicio y las órdenes que envía a los otros servicios |
| PostgreSQL | Contiene los subtitulados, sus pistas, la cola de trabajo y los mensajes pendientes de envío o ya recibidos |
| RabbitMQ | El bus de mensajes. Es necesario para el subtitulado automático y para todo transporte que use órdenes |
| Imagen de migración | Aplica los cambios de la base de datos antes de que arranque una versión nueva |

## Glosario

| Término | Significado |
|---|---|
| Subtitulado | El trabajo de dar sus subtítulos a un archivo, identificado por su `uuid`. Es también el `request.uuid` que indicó su solicitante, cuando indicó uno |
| Medio, medios | Un archivo de audio o de vídeo. El gestor de archivos guarda los medios; este servicio nunca los toca |
| Variante | Una versión de un archivo que guarda el gestor de archivos, como el archivo subido original o una copia solo de audio. Cada variante indica si tiene audio y vídeo |
| Permiso de lectura | Una dirección creada por el gestor de archivos que permite a quien la tenga leer una variante de un archivo hasta que caduca (`MEDIA_GRANT_SECONDS`) |
| Transcripción | Escribir como texto la voz de un audio, en segmentos con tiempos |
| Segmento | Un fragmento de texto con tiempos: un inicio y un final en milisegundos y las palabras dichas entre ambos |
| Idioma de la voz | El idioma en que se habla en el medio. Se pide (`source_language`) o lo detecta el servicio de transcripción |
| Idioma de destino | Un idioma al que subtitular el archivo, además del de la voz |
| Pista | Un archivo de subtítulos de un idioma: la pista *original*, en el idioma de la voz, o una *traducida* |
| Subtítulo automático | Una pista escrita por este servicio, marcada como generada en el gestor de archivos. Su clave y su etiqueta proceden de `CAPTION_KEY_TEMPLATE` y `CAPTION_LABEL_TEMPLATE` |
| Subtítulo manual | Un subtítulo que una persona ha puesto en el archivo. Este servicio nunca lo sustituye; su pista termina en `kept` |
| WebVTT | El formato de texto de las pistas: `WEBVTT` y, a continuación, una entrada por segmento con sus tiempos y su texto |
| Adjunto | Un archivo que el gestor de archivos guarda junto a otro archivo. Los subtítulos son adjuntos del tipo `caption` |
| Transporte | Cómo llega este servicio a otro servicio: mediante órdenes y eventos en el bus de mensajes, o mediante llamadas a su API HTTP. Véase [Transportes](page:concepts/transports) |
| Consulta periódica | Preguntar a otro servicio una y otra vez, a intervalos fijos, si su trabajo ha terminado |
| En curso | Enviado a otro servicio y todavía sin terminar allí |
| Trabajo | Una unidad de trabajo guardada en la cola, como «guardar la pista en inglés de este subtitulado» |
| Cola | La tabla de PostgreSQL donde esperan los trabajos; sobrevive a los reinicios |
| Intento | Una ejecución de un trabajo que terminó en error. Un trabajo tiene `WORKER_MAX_ATTEMPTS` intentos |
| Reserva | La reserva que mantiene un worker sobre un trabajo mientras lo ejecuta; caduca si el worker muere |
| Orden | Un mensaje que pide a un servicio que haga algo, como `caption_file` o `transcribe_media` |
| Evento | Un mensaje que publica un servicio para comunicar que algo ha ocurrido, como `captioning_completed` |
| Bus de mensajes | El broker de mensajes RabbitMQ por el que viajan las órdenes y los eventos |
| Exchange | El lugar de RabbitMQ donde se publican los mensajes; las colas reciben copias de los mensajes cuya clave de enrutamiento han pedido |
| Clave de enrutamiento | La etiqueta de un mensaje en el bus, `<namespace>.<name>`, que se usa para entregarlo a las colas que lo han pedido |
| Espacio de nombres | La primera parte de las claves de enrutamiento de un servicio, como `captioning` o `file-manager` |
| Bandeja de salida | Una tabla donde se escriben los eventos y las órdenes en la misma transacción de base de datos que el cambio del que proceden, y desde la que el `publisher` los envía |
| Bandeja de entrada | Una tabla que recuerda los mensajes ya recibidos, de modo que una entrega repetida no hace nada dos veces |
| Idempotencia | Pedir dos veces da el mismo resultado que pedir una vez; aquí, un `request.uuid` repetido no crea trabajo nuevo |
| Huella | El hash SHA-256 de una lista de segmentos, que se usa para comprobar que un resultado ha llegado completo y sin cambios |
| Clave de servicio | Una credencial aleatoria creada por el operador y enviada en la cabecera `Authorization` |
| JWT | Un token firmado emitido por un proveedor de identidad, que se acepta como credencial cuando hay un emisor configurado |
| Ámbito | Un permiso asociado a una credencial, como `captionings:write` |
| Campo sellado | Un campo de un mensaje cifrado de modo que solo su destinatario puede leerlo |
| Retención | Cuánto tiempo se conserva un tipo de registro antes de que el servicio lo borre |

## Siguientes pasos

- [Instalación](page:getting-started/installation) para ejecutar el servicio con Docker Compose o Kubernetes.
- [Primera solicitud](page:getting-started/first-request) para subtitular un archivo desde cero.
- [Conectar los tres servicios](page:guides/connect-the-three-services) para conectar el gestor de archivos, la transcripción y la traducción.
- [Referencia de la API](page:reference/api) y [referencia de eventos](page:reference/events) para cada endpoint y cada mensaje.
