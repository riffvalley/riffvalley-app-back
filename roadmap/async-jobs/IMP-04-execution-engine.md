# IMP-04 — Motor de ejecución asíncrona

Ejecución persistente de importaciones validadas en `src/catalog/import/v2/execution/` (servicio + handler registrado como `catalog-import`). Sin cambios en V1, password-reset ni lógica de `async-jobs` (solo dos lecturas nuevas: `getJob`, `listJobItems`).

## Arquitectura

- `CatalogImportExecutionService`: `startExecution` (encolado idempotente), `getExecution` (estado), `ensureRunning` (queued→running, tolerante a carreras), `finalizeIfQuiet` (cierre por agregación, tolerante a carreras).
- `CatalogImportExecutionHandler` (`AsyncJobHandler` `catalog-import`): procesa un item por invocación, sin estado propio; todo el estado vive en `catalog_import_rows`, receipts y `async_job_items`.
- Endpoints: `POST /:id/start` (202) y `GET /:id/execution` (estado de importación + snapshot del job). Pausa/reanudación/cancelación/confirm quedan para IMP-08.

## Inicio y encolado

`ready` (o `queued` sin job, que recupera un inicio interrumpido) → `registerJob` idempotente (`catalog-import:{importId}`, items con `catalog-import:{importId}:{clientRowId}` ordenados por `row_index`) → `linkExecution` (rechaza re-enlazar otro job) → `ready→queued` → enlace fila↔item por `payload.clientRowId`. El worker puede reclamar items antes de terminar el enlace: el handler resuelve por contenido, no por enlace, así que no hay condición de carrera. Rechaza: no-`ready`, ya en ejecución, o sin filas pendientes.

## Idempotencia y recuperación (prioritaria)

- Receipts V1 reutilizados sin modificar: `execute({editorId: owner, batchId: importId, rowId: clientRowId}, 'create-event')`. Mismo contenido → replay con el resultado anterior; contenido distinto → `IMPORT_CONTENT_CHANGED` (conflicto, nunca reutilización silenciosa); en vuelo → reintento.
- Materialización (evento + lineup) y reserva ocurren en la transacción del receipt; la fila editorial se marca `created` después. Una caída intermedia se recupera re-ejecutando: replay → mismo `eventId` → fila resuelta. Probado con un intento previo simulado que ya había persistido el evento.
- Lease perdido: la fila terminal con el mismo evento hace la re-ejecución un no-op; no hay sobrescritura porque el handler nunca escribe sobre filas terminales. Probado con dos workers con leases solapados.
- Concurrencia: lock de V1 reutilizado tal cual (`pg_advisory_xact_lock(hashtextextended('event-import:' || locality, 731908))`), así que V1 y V2 se serializan entre sí; `SKIP LOCKED` impide doble claim.
- Sin operaciones externas en ninguna transacción (sin geocode, sin resolución): las tx son cortas y locales.

## Tratamiento por fila

Estrictamente con IDs explícitos, sin crear entidades del catálogo:

- `venueId` ausente → `conflict NEEDS_VENUE_RESOLUTION`; tour sin `tourId` → `NEEDS_TOUR_RESOLUTION`; IDs inexistentes (venue/tour/artista) → `invalid *_UNKNOWN`; tipo no concert con tour → `invalid`.
- Coincidencia `(venue, fecha, tipo, nombre)` → `conflict VENUE_DATE_CONFLICT` (conservador: sin auto-merge, documentado como placeholder hasta el motor de conflictos).
- Lineup: `artistId` presente se enlaza, ausente se guarda como snapshot (`artistId` nulo, soportado por el DDL).
- `updated` inalcanzable desde el handler (solo `applyAuthorizedUpdate`).
- Errores: terminales/integridad → `failed EXECUTION_FAILED` sin reintento; resto → reintento con backoff de IMP-01; al agotar intentos, fila a `failed` (imprescindible para que `finalizeIfQuiet` no se bloquee).

## Sincronización de estados

Editorial (`catalog_imports/rows`) manda sobre ejecución (`async_jobs/items`). Cierre solo cuando `pending = processing = 0` en estado `running`: sin fallos → `succeeded`, mixto → `partially_succeeded`, todo fallido → `failed`. Contadores coherentes por construcción (toda escritura pasa por `transitionRow`).

## Pruebas

Unidad: starter (orden, replay, resume, rechazos, agregaciones, no-cierre con filas abiertas), handler (13 casos: replay, lease, terminales, conflictos,hash, agotamiento, reintento), controlador (start/execution, 404/409). Integración PG real (`catalog-import-execution.postgres.integration.spec.ts`, omitida sin servidor): flujo validación→ejecución→cierre con worker real, replay, recuperación tras commit, dos workers concurrentes y lease expirado. No puedo declarar verificada la recuperación ante caídas de proceso reales (sin PG local); los escenarios están probados a nivel de garantías (replay, serialización, lease), no con `kill -9`.

## Riesgos para IMP-05

Conservadurismo ruidoso: `VENUE_DATE_CONFLICT` puede marcar como conflicto conciertos distintos el mismo día (matiné/vespertino) y `NEEDS_*_RESOLUTION` bloquea filas sin IDs hasta la resolución. Sin cancelación: si el job muere de forma no recuperable, la importación queda en `running` (reconciliación manual vía `finalizeIfQuiet`/reintento; IMP-08). `registerJob` inserta items secuencialmente (10k ≈ segundos, una sola vez por importación). Sin `UNIQUE` de evento: la deduplicación entre importaciones distintas depende del check conservador, no de restricción DDL.
