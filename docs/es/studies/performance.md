---
title: Rendimiento
summary: Cuánto tarda, según las mediciones, toda la cadena de cuatro servicios alrededor de los modelos, cómo se midió, las cifras, lo que dicen y lo que no dicen, y cómo repetir la medición.
order: 10
---

El servicio de subtitulado añade poco trabajo propio: pide un permiso de lectura, envía dos órdenes y guarda las pistas. Por eso, lo que se midió es toda la cadena: el tiempo que añaden en conjunto los cuatro servicios alrededor de los modelos de transcripción y de traducción, y la memoria que ocupa el servicio de subtitulado mientras lo hace.

## Qué se midió y cómo

| Aspecto | Configuración |
|---|---|
| Máquina | Una estación de trabajo con 32 núcleos, que ejecutaba todos los contenedores |
| Servicios | Contenedores reales del gestor de archivos, del servicio de transcripción, del servicio de traducción y del servicio de subtitulado, con PostgreSQL y RabbitMQ |
| Motores | Los motores de transcripción y de traducción ejecutaban *modelos sin pesos* (`ENGINE_MODEL=fake`): sustitutos que responden al instante con un texto inventado en lugar de ejecutar una red neuronal |
| Medios | Audios de 192 segundos |
| Idiomas | Inglés y francés como idiomas de destino; en la ejecución de diez audios, la voz era en español |
| Medidas | El tiempo desde la petición hasta que se guardaron todas las pistas, y la memoria de cada proceso del servicio de subtitulado tras la ejecución |

Como los modelos no hacían un trabajo real, las cifras son lo que añaden los cuatro servicios alrededor de los modelos: colas, mensajes, permisos de lectura, unión de resultados y guardado de pistas. No incluyen el tiempo de transcribir ni de traducir.

## Las cifras

| Ejecución | Resultado |
|---|---|
| Un audio de 192 segundos pedido a través de `POST /v1/captionings`, al inglés y al francés | Completado en 3.9 segundos: transcripción, traducción y pistas en inglés y en francés guardadas |
| Diez audios de 192 segundos subidos a la vez al gestor de archivos y subtitulados por sí solos a partir de `file_available` | Los diez completados en 12.7 segundos, con 30 pistas guardadas: la original en español, inglés y francés para cada uno |
| Memoria de cada proceso del servicio de subtitulado tras la ejecución | De 78 a 96 MiB |

## Lo que dicen las cifras

- Alrededor de los modelos, la cadena tarda unos pocos segundos por subtitulado: 3.9 segundos para un audio y 12.7 segundos para diez a la vez. Con modelos reales, el tiempo de un subtitulado es el de la transcripción y la traducción de su audio; los servicios le añaden poco.
- Diez subtitulados iniciados a la vez por archivos nuevos se completaron juntos, con todas las pistas guardadas, en la misma máquina que todo lo demás.
- Cada proceso del servicio de subtitulado se mantuvo por debajo de 100 MiB tras la ejecución, lo que encaja con las peticiones y los límites de la base de Kubernetes (de 128 a 256 MiB pedidos, de 256 a 768 MiB permitidos).

## Lo que no dicen

- No miden los motores de transcripción ni de traducción con modelos reales, cuyo tiempo y cuya memoria se miden en los estudios de esos servicios.
- Proceden de una sola máquina con todos los servicios en ella, así que no incluyen latencia de red entre máquinas.
- Cubren como máximo diez subtitulados a la vez; las fuentes no indican qué límites de trabajos en curso se fijaron para la ejecución.

## Configuración recomendada

Con modelos reales, el tiempo es el de los modelos. Suba `TRANSCRIPTION_MAX_IN_FLIGHT` y `TRANSLATION_MAX_IN_FLIGHT` a medida que crezcan los servicios de transcripción y de traducción, para mantenerlos ocupados sin poner en cola allí trabajo que espera mejor aquí; véase [Despliegue y dimensionamiento](page:guides/deployment-and-sizing). Las cifras de memoria respaldan las peticiones y los límites de la base de Kubernetes tal como están.

## Cómo repetirlo

El repositorio no contiene un script para esta medición. Para repetirla:

1. Ejecute los cuatro servicios y sus motores en una sola máquina, con `ENGINE_MODEL=fake` en los motores de transcripción y de traducción, PostgreSQL y RabbitMQ, y el servicio de subtitulado conectado como en [Conectar los tres servicios](page:guides/connect-the-three-services).
2. Para la ejecución individual, configure `DEFAULT_TARGET_LANGUAGES` como desee y pida un audio con `"target_languages": ["en", "fr"]` y `"source_language": "es"`.
3. Para la ejecución en paralelo, configure `AUTO_CAPTION=true` y `DEFAULT_TARGET_LANGUAGES=en,fr`, y suba diez audios a la vez al gestor de archivos.
4. Tome los tiempos de los propios subtitulados: `created_at` y `finished_at` de cada uno en `GET /v1/captionings`, o el `fired_at` de `captioning_started` y `captioning_completed` en el bus.
5. Lea la memoria de cada contenedor del servicio de subtitulado una vez terminada la ejecución, por ejemplo con `docker stats --no-stream`.
