# IMP-09 — Observabilidad, métricas y pruebas de carga

**Rama:** `chore/imp-01-async-jobs` · **Fecha:** 2026-12-29 · **Sin commits**

## 1. Alcance y estado del entorno

IMP-09 completa la observabilidad del importador V2 (métricas consultables y logs
estructurados con correlación) y deja escritas las pruebas de integración
PostgreSQL pendientes de IMP-01–IMP-08 más los escenarios de carga 1k/5k/10k.

**Bloqueador de entorno (verificado):** no hay PostgreSQL ejecutable disponible.
Solo existe el cliente `psql` 16 (`/usr/bin/psql`); no hay binarios de servidor
(`postgres`, `initdb`, `pg_ctl`), ni usuario `postgres`, ni clúster, ni socket
Docker accesible, y **no hay red** (sin DNS: imposible `apt install` o `docker
pull`). Las suites gated (`CATALOG_IMPORT_PG_INTEGRATION=1`) se saltan
formalmente sin base de datos (16 tests en skip verificado). Nada transaccional
ha podido ejecutarse en esta máquina: ni las suites PG de IMP-04–IMP-08, ni la
migración `1798600000000`, ni la nueva `1798700000000`, ni las cargas 1k/5k/10k.
**Ninguna garantía transaccional se declara validada.**

## 2. Auditoría de observabilidad (antes → después)

Antes de IMP-09, el diagnóstico dependía de leer tablas en crudo; los únicos logs
eran tres avisos en el worker (`batch_failed`, `item_attempt_failed` con id
truncado) y dos en handlers. Faltaba: duraciones por fase, throughput, intentos
totales, recuento de reconciliaciones, distribución de errores por código y
correlación entre servicios.

| Señal                                          | Antes                                                | Después                                                 |
| ---------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------- |
| Contadores por estado                          | sí (`progress` en `getImport`)                       | sí, + `GET /:id/metrics` los expone junto a tasas       |
| Duración preparación/cola/ejecución/total      | no                                                   | sí (`timings`, §3)                                      |
| Filas/s y ms/fila                              | no                                                   | sí (`rates`, solo cuando hay ejecución)                 |
| Intentos fila/item/job y rondas de retry       | parcial (`attempt_count`, `retry_count` sin exponer) | sí (`attempts.retryRounds`)                             |
| Reconciliaciones                               | no contadas                                          | sí (`reconciliations`, §3 + auditoría `reconcile`)      |
| Errores/conflictos por código                  | solo fila a fila (`listRows`)                        | sí (`outcomes` agregado `GROUP BY status, reason_code`) |
| Estado geo + duración                          | parcial (`GET /:id/geo`)                             | sí, integrado en métricas con `durationMs`              |
| Logs con `importId/jobId/itemId/rowId/eventId` | parcial                                              | sí, §4                                                  |

No se duplica nada: las métricas **derivan** de `catalog_imports`,
`catalog_import_rows`, `async_jobs`, `async_job_items`, `catalog_import_actions`
y `catalog_import_geo_runs`; no hay contadores nuevos que puedan divergir.

## 3. Métricas de importación y geo

### 3.1 Endpoint

`GET /api/catalog/imports/:id/metrics` → `200 { data: CatalogImportMetrics }`,
bajo `@Auth(riffvalley)` y ownership existente (reutiliza `getImport`, que no
revela importaciones ajenas). Servicio:
`src/catalog/import/v2/metrics/catalog-import-metrics.service.ts`
(registrado y exportado en `CatalogImportV2Module`).

### 3.2 Contenido y semántica

- `progress`: el objeto persistido, sin transformar.
- `timings`: `prepareMs = validatedAt − createdAt` y
  `queueWaitMs = startedAt − validatedAt` (null hasta completar la fase: un
  `draft` está inactivo, no "en preparación"); `executionMs` y `totalMs` usan
  `finishedAt ?? now` (progreso en curso observable).
- `rates`: `rowsPerSecond` y `avgMsPerRow`, null sin ejecución.
- `attempts`: `rowAttempts = SUM(attempt_count)` (cada admisión a `processing`
  cuenta), `rowsExecuted` (filas con intento), `itemAttempts = SUM(...)` sobre
  los items del job actual, `jobAttemptCount` (reclamaciones del job).
- `retryRounds`: `retry_count` persistido (antes no expuesto en el snapshot).
- `reconciliations`: `COUNT(*) FROM catalog_import_actions WHERE action =
'reconcile'` (nuevo; ver §3.3).
- `outcomes`: agregado `GROUP BY status, reason_code` ordenado (aprovecha el
  índice por importación; coste despreciable frente al volumen).
- `geo`: reutiliza `getGeoStatus` + `durationMs` de la última run
  (`finished_at ?? now − created_at`).
- `job`: el bloque de `getExecution` (misma fuente, sin divergencia).

Consultas en orden fijo y documentado: `retry_count` → intentos de filas →
`outcomes` → reconciliaciones → intentos de items (solo con job) → timestamps de
la run geo. Todo solo lectura.

### 3.3 Auditoría de reconciliaciones

`POST /:id/reconcile` ahora registra la acción en `catalog_import_actions`
(actor + acciones aplicadas como nota), lo que alimenta la métrica y deja rastro
auditable de una operación antes invisible. Requiere la migración
`1798700000000-AddReconcileCatalogImportAction` (amplía el `CHECK` de `action`
con `'reconcile'`; `down` borra esas filas y restaura el check; no toca
`catalog_imports` ni `async_jobs`). La acción ya está aceptada en
`ManagementActionType`, que sigue cerrada (el gate de tipos la cubre).

## 4. Logs y diagnóstico

Formato `evento clave=valor` (grep-able), sin payloads, tokens ni datos
sensibles; los UUID completos permiten seguir una operación entre servicios.

- `CatalogImportExecutionService`: `catalog_import_start` (import/job/total/
  replay), `pause`/`resume`/`cancel` (import/job/estado), `retry` (import/ronda/
  reintentadas/omitidas/job), `catalog_import_reconcile` (import/antes/después/
  job/acciones/filas abiertas; incluye el caso `failed-stuck`).
- `CatalogImportManagementService`: `catalog_import_row_discard` y
  `catalog_import_row_resolve` (import/fila/actor; resolve incluye `eventId`).
- `CatalogImportGeoService`: `catalog_import_geo_prepare` (import/run/job/
  claves totales/reutilizadas/omitidas; también cuando todo se reutiliza).
- `AsyncJobsService`: `async_job_leases_requeued` y
  `async_job_attempts_exhausted` (warn solo cuando hay > 0; silencio en el caso
  común para no inundar el log cada 60 s).
- `AsyncJobsWorker`: `async_job_worker_claim` (info solo si hay jobs, con ids),
  `batch_failed` e `item_attempt_failed` ahora con `workerId` + `jobId`/`itemId`
  completos (antes id truncado sin worker), `async_job_lease_lost` (debug).

El handler de ejecución ya registraba `finalize failed for import <id>` (warn).
No se registran `raw`, `normalized`, `details` ni Authorization.

## 5. Integración PostgreSQL pendiente (IMP-01–IMP-08)

Estado a 2026-12-29 en esta máquina: **todas en skip formal, 0 ejecutadas**.
Cada spec exige `CATALOG_IMPORT_PG_INTEGRATION=1` + PostgreSQL loopback
(`127.0.0.1`/`localhost`/`::1`), `DB_NAME=i1_11b_*`, usuario y contraseña (el
guard `assertIsolatedTarget` aborta en cualquier otro caso; nunca tocan
producción). Comando en una máquina con PostgreSQL:

```bash
DB_HOST=localhost DB_PORT=5432 DB_NAME=i1_11b_local DB_USERNAME=... DB_PASSWORD=... \
CATALOG_IMPORT_PG_INTEGRATION=1 ./node_modules/.bin/jest --config ./package.json <spec>
```

| Spec (gated)                            | Qué demuestra con PG real                                | Estado          |
| --------------------------------------- | -------------------------------------------------------- | --------------- |
| `async-jobs` PG (IMP-01)                | claim, SKIP LOCKED, heartbeat, reaper, backoff           | pendiente       |
| `catalog-imports.service` PG (IMP-02)   | restricciones, contadores, ownership                     | pendiente       |
| `import-validation` PG (IMP-03)         | validación sin escrituras en catálogo                    | pendiente       |
| `catalog-import-execution` PG (IMP-04)  | end-to-end, replay idempotente, recuperación tras commit | pendiente       |
| robustez/recuperación PG (IMP-05)       | reintentos, pérdida de lease, concurrencia               | pendiente       |
| `catalog-import-geo` PG (IMP-06)        | caché, reintentos, throttle 1/s                          | pendiente       |
| procedencia PG (IMP-07)                 | unicidad `(source, externalId)`, conflictos              | pendiente       |
| `catalog-import-management` PG (IMP-08) | pausa/cancel/retry/resolve/discard + acciones            | pendiente       |
| `catalog-import-load` PG (IMP-09, §6)   | 1k/5k/10k + geo 30 claves                                | pendiente       |
| migración `1798700000000`               | `up`/`down` del CHECK (vía spec fuente + carga)          | pendiente de PG |

## 6. Pruebas de carga

### 6.1 Diseño (`catalog-import-load.postgres.integration.spec.ts`)

Una importación por escenario en un esquema aislado `i1_11b_load_*` (se elimina
al final), con 100 venues y 100 localidades con coordenadas precargadas:

| Escenario             | Filas                 | Workers | Particularidad                        |
| --------------------- | --------------------- | ------- | ------------------------------------- |
| `single-worker-1000`  | 1.000                 | 1       | referencia                            |
| `two-workers-5000`    | 5.000                 | 2       | concurrencia real entre workers       |
| `single-worker-10000` | 10.000                | 1       | objetivo de diseño                    |
| `geo-new-keys`        | 300 filas / 30 claves | 1 (geo) | Nominatim **mockeado** (`fetch` stub) |

Filas sintéticas: `venueId` real round-robin, `startDate = base + ⌊i/100⌋`
(pares venue+fecha únicos → 0 conflictos esperados), lineup nominal compartido.
Fases medidas por separado: alta por bloques de 500, validación, `prepareGeo`
(100 claves reutilizadas, 0 fetches), encolado, ejecución. Cada escenario
imprime una línea JSON (`appendMs, validateMs, geoPrepareMs, enqueueMs,
executionMs, rounds, rowsPerSecond`) y verifica: estado `succeeded`,
`created = processed = N`, 0 slots duplicados
(`GROUP BY venue_id, start_date HAVING COUNT(*) > 1`), `reconcileCounters`
sin deriva y métricas coherentes (`outcomes = [{ created, N }]`).
El escenario geo verifica `outcomes.resolved = 30` y exactamente 30 llamadas
al proveedor (las 300 filas comparten claves; el throttle real de 1/s sigue
aplicando al stub, ~30–60 s). `jest.setTimeout(1_200_000)` cubre 10k.

### 6.2 Resultados

**Pendientes: ningún escenario se ha ejecutado** (sin PostgreSQL en esta
máquina). No hay cifras reales ni benchmarks; no se presenta ninguna estimación
como medición.

## 7. Rendimiento: análisis estático y optimizaciones

Sin mediciones no se ha aplicado ninguna optimización (disciplina IMP-09 §7).
Del código se deduce el coste por fila creada (lecturas/escrituras secuenciales
por item): `ensureRunning` (getImport) + `getRow` + `pending→processing` +
receipt (reserva+resultado) + materialización (venue, advisory lock, identidad
externa, hueco venue+fecha, artistas, `INSERT event`, `INSERT event_artists`,
procedencia) + relectura + `→created` + `finalizeIfQuiet` + `completeItem`:
**≈15–20 consultas por fila**, más el arranque: `collectPendingRows` paginado,
`registerJob` por lotes y, sobre todo, `linkRowItems` con **1 SELECT + 1 UPDATE
por fila** (~20k consultas para 10k). Candidatas a medir primero en CI con PG:
`linkRowItems` (UPDATE…FROM por lote), paginación de arranque y el número de
round-trips de `finalizeIfQuiet`/`ensureRunning` por item. La geocodificación ya
está fuera del camino crítico (IMP-06) con throttle 1/s y caché persistente;
no se toca.

## 8. Verificaciones ejecutadas

- `tsc --noEmit --incremental false`: limpio.
- `nest build` (binario directo; `pnpm` bloqueado por store de solo lectura en
  sandbox): OK.
- Units focalizadas (`async-jobs`, `catalog/import`, `migrations`): 57 suites /
  444 tests en verde.
- Suite completa: 3386 en verde; 3 suites fallan con 502 del harness SSE en
  `src/editorial/*/realtime` (preexistentes, probadas contra stash en IMP-08,
  ajenas al importador); 3 suites flaky pasaron al reintento (`--onlyFailures`).
- Gates: estructural 0 nuevos, tipos 0 nuevos, ESLint 0 nuevos; prettier
  aplicado a los 13 ficheros tocados.
- Specs nuevos: `catalog-import-metrics` (2 passed), migración `1798700000000`
  (passed), controlador (reconcile audita + `GET /:id/metrics`).
- PG: 16 tests de carga + resto de suites en skip formal verificado.

## 9. Valoración final, riesgos y pendientes

**¿Preparado para 5.000–10.000 conciertos? No validable todavía.** La
arquitectura (jobs persistentes, idempotencia por receipts, geo separada,
reconciliación) y la instrumentación (métricas + logs + cargas reproducibles)
están implementadas y verificadas a nivel unitario; pero **ninguna garantía
transaccional, de concurrencia o de throughput está probada**: faltan PG real,
las cargas 1k/5k/10k y la reversibilidad de las dos migraciones pendientes.

Riesgos abiertos (por orden de impacto): (1) `linkRowItems` O(n) como posible
dominador del arranque — medir primero; (2) lease de item 60 s si un lote de
50 items se degrada; (3) un único worker monopoliza 10k filas (aceptado para
cargas puntuales); (4) `totalMs`/`executionMs` usan reloj del servidor, no
orden de serialización; (5) la métrica `reconciliations` exige la migración
`1798700000000` aplicada (sin ella el `CHECK` rechaza el `logAction` de
`reconcile` y el endpoint `POST /:id/reconcile` falla — desplegar migración
antes que código, o a la vez).

Pendiente (requiere máquina con PostgreSQL loopback o CI): ejecutar §5 y §6,
anotar las cifras reales en §6.2, aplicar solo optimizaciones medidas y
re-evaluar este veredicto.
