---
title: Autenticación
summary: Cómo crear, rotar, hacer caducar y revocar claves de servicio, cómo aceptar los tokens de un proveedor de identidad, cómo comprobar que una credencial funciona y dónde van las claves que usa el servicio para llamar a los otros servicios.
order: 10
---

Cada llamada a la API, salvo las dos rutas de estado de salud, lleva una credencial en la cabecera `Authorization: Bearer <credential>`. La credencial es una clave de servicio creada por el operador o un token (JWT) de un proveedor de identidad. Esta guía crea y gestiona ambos. [Seguridad](page:concepts/security) explica cómo se comprueban.

## Qué necesita

| Qué | Por qué |
|---|---|
| La imagen del servicio, o los archivos de Compose del repositorio | Para ejecutar el comando `keys` |
| Permiso de escritura en el archivo que indica `AUTH_KEYS_FILE` | Las claves se aceptan desde ese archivo |
| Para los tokens, un proveedor de identidad y acceso a la configuración de la `api` | Para aceptar sus tokens |

## Crear una clave de servicio

La imagen contiene un comando, `keys`, que crea una clave y la muestra. No escribe nada en ningún sitio.

1. Cree la clave con el comando `keys`:

   ```bash
   docker run --rm ghcr.io/didactika/captioning-service:1.0.0 \
     node dist/main.keys.js --id ingest --scopes captionings:read,captionings:write
   ```

Con Docker Compose, desde `etc/compose`:

```bash
docker compose run --rm --no-deps --entrypoint node api dist/main.keys.js \
  --id ingest --scopes captionings:read,captionings:write --expires 2027-12-31T00:00:00Z
```

| Opción | Significado |
|---|---|
| `--id` | El nombre de la clave: letras, dígitos, `_` y `-`, hasta 64 caracteres, empezando por una letra o un dígito. Pasa a ser la identidad `key:<id>` a la que pertenecen los subtitulados pedidos con ella |
| `--scopes` | Lo que puede hacer la clave, separado por comas. Al menos uno |
| `--expires` | Opcional. Una fecha, o una fecha y hora con `Z` o un desfase, en ISO 8601, a partir de la cual la clave deja de funcionar |

El comando muestra la clave una sola vez, y la entrada para el archivo de claves:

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

2. Entregue la clave a quien vaya a usarla.
3. Añada la entrada a la lista `keys` del archivo que indica `AUTH_KEYS_FILE`:

   ```json
   {
     "keys": [
       { "id": "admin", "hash": "$argon2id$…", "scopes": ["captionings:read", "captionings:write", "operations:read"] },
       { "id": "ingest", "hash": "$argon2id$…", "scopes": ["captionings:read", "captionings:write"], "expires_at": "2027-12-31T00:00:00.000Z" }
     ]
   }
   ```

La API vuelve a leer el archivo cuando cambia, como máximo cada `AUTH_KEYS_RELOAD_SECONDS` (30 segundos). No hace falta reiniciar. Cada entrada admite exactamente los campos `id`, `hash`, `scopes` y, de forma opcional, `expires_at` y `disabled`; un archivo con cualquier otro campo, o que no es JSON válido, se rechaza entero y se mantienen las claves anteriores, con un error en el registro de la API.

Resultado esperado: dentro de `AUTH_KEYS_RELOAD_SECONDS` la clave se acepta; véase [Comprobar una credencial](#comprobar-una-credencial).

### Elegir los ámbitos

| Quién | Ámbitos |
|---|---|
| Una aplicación que pide subtitulados y sigue los suyos | `captionings:read`, `captionings:write` |
| Un panel que muestra todos los subtitulados, incluidos los automáticos | `captionings:read`, `captionings:read_all` |
| Una persona o herramienta que revisa los subtitulados en `needs_review` | `captionings:read`, `captionings:read_all`, `captionings:review` |
| Monitorización | `operations:read` |

Una clave solo ve los subtitulados pedidos con ella. Los subtitulados iniciados por órdenes pertenecen a `order` y los iniciados por archivos nuevos a `file-manager`; solo `captionings:read_all` los muestra. Una clave solo cancela sus propios subtitulados, tenga los ámbitos que tenga; cualquier otro se cancela con la orden `cancel_captioning` del bus.

## Rotar una clave

1. Cree una clave nueva con otro `id` y los mismos ámbitos.
2. Añada su entrada al archivo de claves, junto a la anterior.
3. Entregue la clave nueva a su usuario y espere hasta que la use.
4. Retire la entrada anterior.

Los subtitulados pertenecen a la identidad que los pidió. Tras una rotación, una clave con un `id` nuevo ya no ve los subtitulados de la anterior, salvo que tenga `captionings:read_all`. Para conservar esa visibilidad, mantenga el `id` y sustituya solo el `hash`: cree la clave nueva con el mismo `--id` y sustituya la entrada cuando el usuario cambie de clave.

## Revocar una clave

1. Retire del archivo la entrada de la clave o añádale `"disabled": true`.

Resultado esperado: la API deja de aceptarla en la siguiente lectura del archivo, dentro de `AUTH_KEYS_RELOAD_SECONDS`, porque al leer el archivo también se olvidan las claves recordadas.

## Aceptar tokens de un proveedor de identidad

1. Configure, en la configuración de la `api`:

   ```bash
   AUTH_JWT_ISSUER=https://identity.example.org
   AUTH_JWT_AUDIENCE=captioning-service
   AUTH_JWT_JWKS_URL=https://identity.example.org/.well-known/jwks.json
   AUTH_JWT_ALGORITHMS=RS256
   AUTH_JWT_SCOPE_CLAIM=scope
   ```

2. Reinicie la `api`.

Resultado esperado: una llamada con un token del emisor recibe respuesta; véase [Comprobar una credencial](#comprobar-una-credencial).

| Variable | Significado |
|---|---|
| `AUTH_JWT_ISSUER` | El emisor, que se compara con el claim `iss`. Configurarlo activa los tokens |
| `AUTH_JWT_AUDIENCE` | Obligatoria con el emisor; se compara con `aud` |
| `AUTH_JWT_JWKS_URL` o `AUTH_JWT_PUBLIC_KEY_FILE` | Dónde están las claves públicas del emisor: su dirección JWKS, o un archivo con un JWKS o una clave PEM cuando la API no puede llegar al emisor |
| `AUTH_JWT_ALGORITHMS` | Los algoritmos aceptados. Redúzcalos al que use su emisor |
| `AUTH_JWT_SCOPE_CLAIM` | El claim con los ámbitos, como lista o como texto separado por espacios |

El token necesita `sub` y `exp`. Su identidad es `token:<sub>`, a la que pertenecen los subtitulados pedidos con él. Las claves y los tokens pueden usarse a la vez.

## Comprobar una credencial

1. Llame a la API con la credencial:

   ```bash
   curl -i -H "authorization: Bearer svk_ingest.…" http://localhost:3000/v1/captionings?limit=1
   ```

Resultado esperado: `200`. Cualquier otra respuesta indica qué falla:

| Respuesta | Significado |
|---|---|
| `200` | La credencial funciona y tiene `captionings:read` |
| `401 unauthorized` | No hay credencial, o la clave o el token es incorrecto, ha caducado, está desactivado o es desconocido |
| `403 insufficient_scope` | La credencial funciona pero le falta el ámbito; `detail` lo indica |

Cada llamada rechazada se escribe en el registro de auditoría con la ruta y la identidad, o `anonymous`.

## Las claves que usa el propio servicio

El servicio de subtitulado también guarda claves, para llamar a las API de los otros servicios cuando un transporte las usa. Esas claves las crea cada uno de esos servicios, no este, y van en los archivos de `FILE_MANAGER_KEY_FILE`, `TRANSCRIPTION_KEY_FILE` y `TRANSLATION_KEY_FILE`. [Conectar los tres servicios](page:guides/connect-the-three-services) explica qué ámbitos necesita cada una.
