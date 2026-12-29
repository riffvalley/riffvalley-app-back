# IMP-02 — Persistencia de importaciones de catálogo

Capa persistente para importaciones de catálogo en `src/catalog/import/persistence/`. Solo dominio, persistencia, migración y pruebas: sin endpoints, handlers, workers de conciertos ni cambios en V1, password-reset o `async-jobs`.

## Modelo implementado

Migración `1798300000000-CreateCatalogImports` (reversible solo en vacío):

- `catalog_imports`: `id`, `owner_id → users(id) RESTRICT`, `source`, `title?`, `status` (12 estados con `CHECK`), `config/metadata jsonb`, `async_job_id?` (`UNIQUE` parcial, sin FK), 9 contadores + `version` optimista con `CHECK` de no-negatividad y de consistencia (`processed = suma de resultados`, `pending + processing + processed = total`), marcas `validated/started/finished_at`. Índices `(owner_id, created_at DESC)`, `(status)`.
- `catalog_import_rows`: `id`, `import_id → CASCADE`, `client_row_id` con `UNIQUE(import_id, client_row_id)`, `row_index` (orden original), `status` (8 estados), `raw`, `normalized?`, `content_hash char(64)` sha256 con `CHECK` hex, `provenance?`, `reason_code/message/details`, `attempt_count`, `event_id? → events(id) SET NULL`, `async_job_item_id?` (sin FK), `authorized_by/at/note?` (obligatorios si `status = updated` por `CHECK`). FKs que referencian `users`/`events` no modifican esas tablas.

Entidades TypeORM espejo en `entities/`; el DDL lo gobierna la migración (`synchronize: false`).

## Estados y transiciones

Centralizadas en `helpers/catalog-import-transitions.ts` (puras, testeadas) y respaldadas por `CHECK` de DDL:

- Import: `draft → validating → ready → queued → running → paused | cancelling → cancelled | succeeded | partially_succeeded | failed`. Terminales sin salida.
- Fila: `pending → processing → created | unchanged | conflict | invalid | failed`, con `conflict/invalid/failed → pending` para reintento.
- `updated` es inalcanzable por la transición genérica y solo se entra vía `applyAuthorizedUpdate` desde `created/unchanged/conflict`, con `authorized_by/at/note` obligatorios (doble garantía: servicio + `CHECK`).
- Un fallo de geocodificación futuro es un `reason_code` más (`invalid` o `conflict` según el caso); esta capa no clasifica causas y nunca auto-invalida.
- Estado editorial (`catalog_import_rows.status`) y estado de ejecución (`async_job_items.status`) no se derivan entre sí: la correspondencia es por `async_job_id` / `async_job_item_id` almacenados, leídos por la futura ejecución.

## Contadores y progreso

Materializados en `catalog_imports` y movidos en la misma transacción que cada cambio de fila (`FOR UPDATE` sobre la importación). `progressPct` se calcula al leer (`processed/total`), nunca se almacena, para no contradecir a los contadores. `reconcileCounters` recuenta desde las filas bajo lock, corrige deriva y la reporta (`{fixed, stored, actual}`).

## Aislamiento

Todo método exige `ownerId` y filtra/joinea por `owner_id`; ids ajenos responden `CatalogImportNotFoundError` sin revelar existencia. Sin endpoints en esta tarea; IMP-03 aplicará roles sobre este servicio.

## Pruebas

- `catalog-import-transitions.spec.ts`: máquina de estados completa y hash canónico.
- `catalog-imports.service.spec.ts`: propiedad, contadores, idempotencia, reglas de `eventId`/`reasonCode`, `updated` solo explícito.
- `catalog-imports.postgres.integration.spec.ts` (omitido sin `CATALOG_IMPORT_PG_INTEGRATION=1` + Postgres local `i1_11b_*`): ciclo real con `CHECK`s, replay concurrente, reconciliación, aislamiento y unicidad de `async_job_id`. Requiere stubs mínimos `users(id)`/`events(id)` creados en el propio spec porque las FK los exigen.

## Pendiente y riesgos para IMP-03

- Sin Postgres local en este entorno: las garantías transaccionales/CHECK/concurrencia están implementadas y testeadas en mock, pero la prueba real queda pendiente de CI o máquina con Postgres.
- Decisiones abiertas: valores permitidos de `source`; si `linkExecution` puede re-enlazarse tras fallo (hoy se permite); paginación/cursor de filas; edición de `raw` (hoy `conflict → pending` conserva el payload; cambiarlo exigirá recalcular `content_hash`).
- Riesgo: `CHK_catalog_imports_counters_consistent` convierte cualquier bug futuro de deltas en error duro de escritura; todo cambio de contadores debe pasar por `reconcileCounters` en staging con datos reales.
