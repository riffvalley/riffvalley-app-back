# IMP-03 — API V2 de preparación y validación

Capa API previa a la ejecución en `src/catalog/import/v2/` (módulo `CatalogImportV2Module`, registrado en `AppModule`). Sin ejecución, workers de conciertos, ni cambios en V1, password-reset o `async-jobs`.

## Endpoints (`/api/catalog/imports`, rol mínimo `riffvalley`)

| Método | Ruta | Efecto |
|---|---|---|
| `POST /` | crear | Import en `draft` (201). `source ∈ {manual, excel, api}` |
| `POST /:id/rows` | bloques ≤200 filas | Inserción idempotente por `clientRowId`; conflicto 409 si el hash difiere |
| `PUT /:id/rows/:clientRowId` | edición | Solo `draft` + fila `pending`; recalcula `content_hash` |
| `POST /:id/validate` | validación | `draft → validating → ready` (o `failed` sin filas procesables) |
| `GET /:id` | estado | Snapshot + contadores + `progressPct` calculado |
| `GET /:id/rows?status=&limit=&offset=` | filas | Orden estable por `row_index`, límite 1–200, filtro por estado |

Errores: DTO malformado → 400 (pipe global); inexistente o ajeno → 404 sin distinguir; transición, hash o re-enlace en conflicto → 409. Desvío deliberado del 400 de V1: el 400 queda para peticiones malformadas y el 409 para conflictos de estado.

## Decisiones IMP-02 resueltas

- **`source`**: allowlist `manual | excel | api` en el DTO (`@IsIn`); la columna sigue abierta para futuras fuentes sin migración.
- **Edición de `raw`**: permitida solo en import `draft` y fila `pending` (nuevo `editRow`); recalcula `content_hash` en la misma transacción y versiona la importación. Editar filas procesadas está prohibido: cambiaría la identidad de una operación ya juzgada.
- **Conflicto de `clientRowId`**: `addRows` compara `content_hash`; mismo contenido → replay, distinto → `CatalogImportRowConflictError` (409) con el `existingId`. Sin sobrescritura silenciosa.
- **Re-enlace de ejecución**: rechazado si ya hay otro `async_job_id`; mismo valor → idempotente. Reintentar una ejecución exige crear una importación nueva.
- **Sin migración nueva**: las tres ampliaciones son lógica de servicio sobre el DDL de IMP-02.

## Validación (solo lectura del catálogo)

`ImportValidationService.validateImport` no lee ni escribe eventos, artistas, salas, giras ni localidades, no geocodifica y no mantiene transacciones abiertas ante llamadas externas. Reglas estructurales puras (`helpers/validate-event-row.ts`, testeadas): `endDate ≥ startDate`, concierto con `lineup ≥ 1`, festival/tour con nombre, tipo conocido; más `DUPLICATE_WITHIN_IMPORT` por hash repetido dentro del lote. Filas malas → `invalid`, duplicadas → `conflict`, todo con `reasonCode`. Sin filas procesables → `failed` con `lastError`; si no, `ready` (las inválidas quedan excluidas de la ejecución futura). La validación es de un solo uso desde `draft`: tras `ready` la importación es una instantánea inmutable y corregir exige una importación nueva.

## Paginación y volumen

`listRows` usa el índice `(import_id, row_index)` con `LIMIT/OFFSET` acotado (1–200, defecto 50); la validación pagina en bloques de 200. Objetivo 5–10k filas = ~50 peticiones de 200; el cuerpo JSON resultante (~400 KB por bloque) queda muy por debajo del límite de 10 MB.

## Ownership

Todo pasa `ownerId = user.id` (`@GetUser`) a `CatalogImportsService`, que filtra por `owner_id`; un id ajeno responde 404 sin revelar existencia. Sin cambios de auth ni roles nuevos.

## Pruebas

DTO (incluido cap de 200 y `source`), servicio de validación (marcados, duplicados, fallo sin filas válidas, paginación de 201 filas en 2 rondas), controlador (ownership, 404/409, envelope de paginación) y persistencia ampliada (conflicto, edición, re-enlace). Integración Postgres real del flujo completo (`import-validation.postgres.integration.spec.ts`, omitida sin `CATALOG_IMPORT_PG_INTEGRATION=1` + Postgres `i1_11b_*`) que además demuestra que la validación no escribe en `events`.

## Pendiente para IMP-04

Crear import no es idempotente (reintentar el `POST` duplica borradores; documentado; futuro `clientRequestId`); falta `ready → draft` o corrección post-validación por diseño (instantánea inmutable); la integración PG quedó sin ejecutar aquí por falta de servidor local; el guard de `linkExecution` vive en el servicio pero ningún endpoint V2 lo usa aún (la ejecución lo usará).
