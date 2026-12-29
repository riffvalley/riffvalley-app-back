# IMP-06 — Geocodificación y resolución geográfica del importador V2

Rama: `chore/imp-01-async-jobs`. Sin commits (directriz de la tarea).
Alcance: solo geocodificación del importador V2. Sin cambios en V1,
password-reset, `event_sources`, auto-merge ni frontend.

## 1. Arquitectura y fases geográficas

La preparación geográfica es una fase explícita, separada de la ejecución de
conciertos, y nunca bloquea la persistencia:

```
validate → POST /:id/geo (prepare) → workers (catalog-import-geo) → GET /:id/geo
                                   ↘ (en paralelo o después) start → conciertos
```

- `POST /api/catalog/imports/:id/geo` → `202 { data: GeoPrepareResult }`:
  recoge las claves geográficas distintas de todas las filas, reutiliza
  coordenadas y caché, y encola un `async_job` (`catalog-import-geo`) con un
  item por clave pendiente. Idempotente: un run abierto y activo se reutiliza;
  un run abierto con job terminado y sin items abiertos se cierra y se crea uno
  nuevo; un run abierto sin job (caída a mitad del prepare) se retoma.
- `GET /api/catalog/imports/:id/geo` → `200 { data: GeoRunStatus | null }`:
  run + job + items por estado + resultados de caché por estado.
- La ejecución de conciertos (`startExecution`) no espera ni depende de geo:
  las filas nunca cambian de estado por causas geográficas.

Ninguna transacción de persistencia permanece abierta durante llamadas a
Nominatim: el handler no usa transacciones ni receipts; la lectura de caché,
la carga de la localidad, el `fetch` (vía `NominatimGeocoderService`, que usa
su propio runner corto) y el upsert de caché son pasos secuenciales e
idempotentes sobre la clave primaria de caché.

## 2. Unidad de reutilización y claves

La unidad es la entidad geográfica, no la fila: una clave por localidad
(`locality:{id}`) o por lugar (`place:{ciudad}:{provincia}:{regionId}`,
normalizados con `normalizeGeography`). Orígenes por fila:
`raw.localityId` → clave directa; `raw.venueId` → `venues.locality_id`;
`raw.city` (+ provincia/región) → clave de lugar. Filas sin dato geográfico
se cuentan como `skippedRows` sin crear trabajo.

En el prepare se reutiliza sin encolar: localidades que ya tienen coordenadas
(upsert de caché `resolved`) y entradas de caché frescas. El handler vuelve a
comprobar coordenadas y caché antes de cada `fetch`, así que dos claves que
apuntan a la misma localidad convergen sin peticiones duplicadas.

## 3. Modelo de caché y caducidad (`geo_lookup_cache`)

Clave primaria `key`, `locality_id` (FK nullable, solo para localidades
reales), `status`, coordenadas/osm, `attempts`, `last_error`,
`last_attempt_at`, `next_retry_at`, `query` de procedencia.

- `resolved`: permanente. Las coordenadas viven además en `localities`
  (el geocodificador las persiste solo para entidades reales); la caché evita
  re-preguntar.
- `not_found`: negativo con TTL de 30 días (`next_retry_at`); pasado el TTL se
  reintenta.
- `transient_error`: backoff exponencial 1h → 24h (`next_retry_at`); el item
  además reintenta con el backoff de async-jobs (máx. 5 intentos) y luego queda
  `failed` para un futuro `POST /geo` de reanudación.
- `needs_review`: permanente, sin reintento automático (localidad
  desconocida/ambigua, contexto insuficiente, nombre vacío).

`catalog_import_geo_runs` (`import_id` FK cascade, `async_job_id`,
`total_keys`, `keys text[]`, `finished_at`, índice único parcial de un run
abierto por importación) da historial y hace el prepare reanudable.

## 4. Política de límites y reintentos (Nominatim)

- Se reutiliza el throttle global existente (`locality_geocoding_rate_limit` +
  advisory lock → máx. 1 req/s compartido con V1) y el `User-Agent`
  configurado; sin ráfagas posibles aunque haya varios workers.
- Timeout 8s, validación de HTTP/JSON/contenido y verificación geográfica
  heredados de `NominatimGeocoderService`, sin modificar V1.
- `unavailable` (red, HTTP, JSON, parse) nunca produce `invalid` ni estados
  terminales de fila: las filas ni siquiera participan en esta fase.
- Concurrencia recomendada: 1 worker geo; varios se serializan en el lock
  (con `lock_timeout` de 10s como guardarraíl).

## 5. Estados geográficos

`resolved` (reutilizada o geocodificada), `pending` (sin entrada o caducada),
`not_found`, `transient_error`, `needs_review`. Ninguno toca la máquina
editorial de filas: la falta de coordenadas no impide importar el concierto.

## 6. Pruebas realizadas

- Unitarias (30 nuevas): servicio (dedup, venue→localidad, reuse, caché
  fresca/caducada, replay/finish/resume de runs, idempotencia de registro,
  `getGeoStatus`) y handler (skip fresco, reuse, geocode ok/negativo,
  transitorio con reintento, needs_review ×4, sin transacciones abiertas,
  sin crear localidades).
- `tsc` limpio; gates structural/type-safety/ESLint con 0 hallazgos nuevos.
- Suites `src/catalog/import/v2` + `src/async-jobs`: 106 tests en verde
  (4 suites PG omitidas por guarda de entorno).
- Integración PG (`CATALOG_IMPORT_GEO_PG_INTEGRATION=1`): **pendiente, no
  ejecutada**. No hay servidor PostgreSQL en esta máquina (solo cliente `psql`,
  sin binarios de servidor). Quedan escritos 2 tests: prepare→worker→reuso con
  `fetch` mockeado (dedup, coordenadas persistidas, `not_found`, sin crear
  localidades, segundo prepare vacío) y recuperación de error transitorio.
  Deben correr en CI o con PostgreSQL de loopback.

## 7. Riesgos y validaciones pendientes

- Sin medición real: throughput (≈1 localidad nueva/s por el límite Nominatim;
  10k ciudades distintas ≈ 3h), ni test de carga del prepare con 10k filas.
- Texto y entidad del mismo lugar generan dos claves (`place:` + `locality:`);
  convergen en caché pero pueden costar 2 `fetch` la primera vez.
- Sin workers vivos, el job geo no avanza (mismo modelo que IMP-04/05);
  `POST /geo` + `GET /geo` lo hacen visible y reanudable.
- Crear localidades/venues a partir de caché (`needs_review` → resolución
  definitiva) queda para la fase de resolución de entidades, no aquí.
- `reconcileImport` no cubre runs geo: el estado se deriva en vivo en
  `GET /geo`; una reconciliación unificada sería trabajo futuro.
