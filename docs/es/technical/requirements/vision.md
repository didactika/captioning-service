---
title: Visión
summary: El problema que resuelve el servicio, el producto en una frase, quién lo necesita y para qué, las cualidades que persigue y lo que deja fuera.
order: 10
---

# Visión

Este documento establece para qué sirve el servicio. Todo lo que contienen los demás documentos técnicos se deriva de él.

## El problema

Subtitular una biblioteca de vídeos une tres trabajos que pertenecen a tres dominios:

- guardar archivos, que lo hace un gestor de archivos;
- convertir la voz en texto, que lo hace un servicio de transcripción;
- traducir texto, que lo hace un servicio de traducción.

Si la unión se hace dentro de cualquiera de esos servicios, ese servicio queda atado a los otros dos. Si se hace a mano, no escala a una biblioteca. Si se hace sin cuidado, sobrescribe los subtítulos que escribió una persona, o satura los motores de transcripción y de traducción con más trabajo del que pueden asumir.

## El producto

**Pistas de subtítulos para cada audio y vídeo de un gestor de archivos, en los idiomas elegidos, sin sustituir nunca un subtítulo escrito por una persona.**

## Quién lo necesita y para qué

| Parte interesada | Necesita | Cómo responde el servicio |
|---|---|---|
| Equipos de contenidos | Subtítulos para todo, en varios idiomas, sin pedirlos | `AUTO_CAPTION` subtitula cada medio nuevo; `DEFAULT_TARGET_LANGUAGES` fija los idiomas |
| Editores | Que se respeten sus propios subtítulos | Cada pista se escribe con una condición; el subtítulo de una persona se conserva |
| Integradores | Subtitular un archivo cuando lo necesitan, y saber qué ha ocurrido | La API y la orden `caption_file`; los eventos; el historial de cada subtitulado con las solicitudes que envió a los otros servicios |
| Operadores | Que no se saturen los motores; dependencias claras; que no se pierda nada cuando algo se reinicia | Límites de trabajo en curso por servicio; transportes elegidos por configuración; una cola en la base de datos; una bandeja de salida y una bandeja de entrada para los mensajes |

## Cualidades

| Cualidad | Qué significa aquí |
|---|---|
| Protección del trabajo de las personas | Ningún camino del servicio sustituye un subtítulo cuyo origen es `manual` |
| Robustez | Cada paso es un trabajo en una cola de PostgreSQL, que se reintenta con esperas crecientes; los mensajes se aplican una sola vez, en cualquier orden |
| Contención | Como máximo se envían a la vez `TRANSCRIPTION_MAX_IN_FLIGHT` y `TRANSLATION_MAX_IN_FLIGHT` subtitulados; el resto espera aquí |
| Mínima exposición de los medios | El servicio nunca lee los medios; entrega al servicio de transcripción un permiso de lectura breve de una variante, que puede viajar sellado |
| Flexibilidad de despliegue | Los otros servicios por el bus, a través de sus API o de ambas formas, según se fije en cada despliegue |
| Trazabilidad | Cada subtitulado conserva su historial y los identificadores de las solicitudes que envió |

## Fuera del alcance

- Transcribir, traducir o guardar nada por sí mismo: eso lo hacen los otros servicios.
- Subir subtítulos escritos por personas: van directamente al gestor de archivos.
- Reglas por curso, carpeta o biblioteca: esta versión tiene valores predeterminados para todos los archivos y solicitudes explícitas.
- Una interfaz de usuario.
