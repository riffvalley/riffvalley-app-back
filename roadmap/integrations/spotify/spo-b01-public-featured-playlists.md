# SPO-B01 — Endpoint público de playlists destacadas

## Estado

- **Estado:** EN REVISIÓN
- **Rama:** `feat/spotify-public-playlists`
- **Base:** `origin/main` (`456b89c`)
- **Alcance:** backend-only. No incluye el plugin WordPress.

## Objetivo

Exponer `GET /api/riff-valley-playlists/public/featured`, de solo lectura y sin autenticación, con hasta 20 festivales y tres selecciones musicales. El contrato contiene exclusivamente `id`, `name`, `link` e `imageUrl`.

## Selección y seguridad

- Seleccionar solo `isPublic = true` con ID de Spotify no vacío y válido.
- Exigir que `link` sea HTTPS en `open.spotify.com/playlist/{id}` y que el ID del enlace coincida con `spotifyPlaylistId`.
- Incluir únicamente `festival` en `festivals` y cualquier tipo distinto de `festival` en `selections`.
- No filtrar por estado editorial ni por usuario; todas las playlists actuales pertenecen a Riff Valley.
- Exigir una URL de portada HTTPS no vacía de los dominios Spotify `i.scdn.co` o `spotifycdn.com`.
- Recuperar candidatos elegibles con orden SQL determinista (`updatedAt DESC`, `id ASC`), mezclarlos en memoria mediante Fisher–Yates y devolver hasta 20 festivales. No usar `RANDOM()` en PostgreSQL. Las selecciones conservan orden determinista y límite 3.
- Seleccionar por SQL únicamente las cuatro columnas del DTO. No cargar relaciones ni llamar a Spotify.
- Aplicar `ThrottlerGuard` y un límite de 60 solicitudes por minuto.

## Clasificación comprobada

Los tipos de entidad actuales son `festival`, `especial`, `genero` y `otras` (`RiffValleyPlaylistType`). La selección usa `type <> 'festival'` para incluir todos los tipos no festival sin inventar una nueva clasificación.

En la respuesta completa de producción (`GET /api/riff-valley-playlists?limit=200`) había 10 filas. La búsqueda local de `50 bandas de core australianas`, `core australianas` y `australianas` en nombre, descripción y enlace no encontró coincidencias. La búsqueda `q=core` del endpoint sí encontró `MODERN HARDCORE [RV]`, tipo `genero`. Por tanto, «50 bandas de core australianas» no existe en los registros actuales consultados.

## Riesgo detectado en rutas existentes

`GET /api/riff-valley-playlists/festivals` y `/genres` siguen siendo públicas y conservan sus contratos. La consulta de listado carga `user`, `content` y cuenta de artistas. `toPublicContentReference` reduce `content`, pero propaga el resto de la entidad, incluido `protectedTrackUris` y la relación `user`.

Esto expone metadatos internos de sincronización (URIs de pistas protegidas) y datos del usuario asignado a cualquier consumidor anónimo. No se observaron tokens ni credenciales en estos campos. Se registra como **incidencia prioritaria de exposición de información interna**.

Los consumidores frontend confirmados en `beta` son `getRiffValleyPlaylistFestivals()` y `getRiffValleyPlaylistGenres()` ([servicio, líneas 85–92](../../../../riffvalley-app-front/src/services/riff-valley-playlists/riffValleyPlaylists.ts:85)), usados por las vistas [Festivals Kanban](../../../../riffvalley-app-front/src/views/riffValleyPlaylists/RiffValleyPlaylistFestivalsKanban.vue:297) y [Genres Kanban](../../../../riffvalley-app-front/src/views/riffValleyPlaylists/RiffValleyPlaylistGenresKanban.vue:341). Esas vistas usan estado, descripción, visibilidad, usuario y otros campos del listado. Este bloque no cambia los contratos para evitar regresiones; una reducción futura requiere revisar esos consumers y coordinar una migración.

## Implementación

Consulta dedicada en `RiffValleyPlaylistService`, DTO público explícito, ruta HTTP con rate limit y pruebas focalizadas para selección aleatoria, contrato, acceso anónimo, portadas y resultados vacíos/escasos. El endpoint no llama a Spotify ni carga relaciones. No se añaden tablas, migraciones, dependencias o credenciales.

## Verificación

Resultados ejecutados con Node 24.22.1:

- **Tests focalizados:** 3 suites / 10 tests pasan, incluidos HTTP anónimo, criterios SQL, DTO y regresión de rutas existentes. Supertest requiere listener local; se ejecutó con permiso fuera del sandbox.
- **Typecheck:** `scripts/typecheck-quality-gate.js` pasa; 0 errores.
- **ESLint:** `scripts/eslint-quality-gate.js` pasa; 832 diagnósticos históricos, 0 nuevos, 0 obsoletos. No se usó autocorrección.
- **Diff:** `git diff --check` pasa.

## Actualización SPO-WP02 — muestreo aleatorio de festivales

- **Estado del cambio backend:** preparado para integración en `main` como cambio backend-only.
- **Selección:** candidatos públicos con playlist Spotify vinculada y portada válida; el backend mezcla los candidatos y devuelve hasta 20. Si hay menos de 20, entrega los disponibles. La URL se valida por formato y dominio, sin comprobar si el objeto sigue existiendo en CDN.
- **Contrato:** `festivals` hasta 20; `selections` hasta 3. DTO público de cuatro campos. El orden de festivales es aleatorio por respuesta; el de selecciones mantiene el orden estable. Sin SQL aleatorio ni llamadas externas.
- **Pruebas actualizadas:** límite 20, muestra aleatoria, filtros de portada, orden SQL determinista de candidatos y ruta con payload 20/3.
- **Verificación del cambio:** 2 suites / 6 tests focalizados, typecheck, ESLint sin autocorrección y `git diff --check` pasan. Las verificaciones locales se ejecutaron con Node 26.13.0; el proyecto pide Node 24 y CI será la referencia compatible.
