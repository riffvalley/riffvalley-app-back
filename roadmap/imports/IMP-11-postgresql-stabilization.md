# IMP-11 — Estabilización de integración PostgreSQL del importador V2

## 1. Causas raíz

Ninguna suite fallaba por un test mal escrito salvo indicación
contraria; cada fallo trazó hasta un defecto de implementación, de
harness o de aislamiento entre tests. Por orden de descubrimiento:

1. `async-jobs.service.ts`: `registerJob` con `idempotencyKey` hacía
   `INSERT ... ON CONFLICT (idempotency_key) DO NOTHING` sin predicado,
   pero la migración crea un índice parcial
   (`WHERE idempotency_key IS NOT NULL`). PostgreSQL no empareja un
   `ON CONFLICT (columna)` con un índice parcial y la inserción con
   clave fallaba siempre.
2. TypeORM devuelve `[filas, afectadas]` en `UPDATE`/`DELETE` y filas
   planas en `SELECT`/`INSERT`. Varios retornos de persistencia y de
   async-jobs trataban el resultado como plano (`rows[0]`, `length`),
   de modo que `UPDATE...RETURNING` parecía no devolver filas.
3. La matriz de filas no incluía `pending -> invalid` ni
   `pending -> conflict` (la validación las necesita) y la de imports
   no incluía `queued -> failed` (la reconciliación la necesita).
4. `editRow` renumeraba mal los parámetros (`$3` huérfano).
5. `applyAuthorizedUpdate` no persistía `details` (`COALESCE` añadido).
6. `discardRow` repartía fila, contadores y auditoría en varias
   transacciones: parcialidad posible ante fallo tardío.
7. `finalizeIfQuiet` no contaba `conflict`/`invalid` como fracaso y
   `handleItem` devolvía el veredicto registrado en vez del
   registrado.
8. `ensureRunning` aceptaba imports `cancelled` (un worker con lease
   antiguo escribía eventos tras la cancelación).
9. `loadEventSlot` devolvía `start_date` como objeto `Date` y rompía
   la comparación de slots.
10. El `WHEN $n IS NULL` inicial envenena la inferencia de tipos de
    PostgreSQL: el primer uso de un parámetro fija su tipo. En
    `lookupLocalities` el `::text` de una rama fijaba `$3` como texto
    y `uuid = text` fallaba; la forma sin cast pero con el `IS NULL`
    primero tampoco infiere (`could not determine data type`).
    La forma válida es la comparación tipada primero
    (`col = $n OR $n IS NULL`).
11. `toLocalityEntity` ignoraba `country_name` aunque el SQL ya lo
    traía, así que `matchesGeography` fallaba siempre en la rama de
    coincidencia directa por ciudad y ninguna geocodificación por
    esa vía resolvía.
12. `retryImportRows` enlazaba el nuevo job (`linkExecution`, que
    exige `ready`/`queued`) antes de mover el import terminal a
    `queued`; el enlace fallaba con `current: failed`.
13. Los harnesses PG montaban stubs sin columnas que el código real
    usa (`created_at`/`updated_at` en regiones/localidades/venues,
    CHECK de autorización, entidades por glob) y reutilizaban
    esquemas con estado (caché geo compartida entre tests).

## 2. Correcciones

- `ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL`.
- Helpers `firstUpdatedRecord`/`firstUpdatedRow` y desenvolvimiento
  de todos los `UPDATE`/`DELETE ... RETURNING`.
- Matriz completada (`pending` += `conflict`/`invalid`,
  `queued` += `failed`); el resto de la matriz no se tocó.
- `editRow` renumerado; `details` con `COALESCE` en la actualización
  autorizada; `discardRow` atómico en una transacción con delegación
  en gestión; `finalizeIfQuiet` cuenta `conflict`/`invalid`;
  `handleItem` devuelve el veredicto registrado; `ensureRunning`
  rechaza solo `cancelled` (un import terminado aún recibe items
  obsoletos que se ignoran por estado de fila); `start_date::text`.
- Guards de nulidad con la comparación tipada primero en
  `lookupLocalities`; `toLocalityEntity` adjunta el país.
- `retryImportRows`: transición a `queued` antes de `linkExecution`
  (arista `failed/partially_succeeded/succeeded -> queued` ya
  existente en la matriz).
- Harness: entidades por glob, `uuid-ossp`, columnas y migraciones
  faltantes, stubs de geo completos.
- Tests corregidos solo cuando el contrato los desmentía
  (`@IsUUID` en `clientRowId`, `VENUE_UNKNOWN` frente a venue
  ausente, `outcomes` sobre `run.keys`, higiene de jobs huérfanos,
  aislamiento de claves de caché entre tests, mocks de Nominatim
  con `address` realista).

## 3. Decisiones de contrato y transiciones

- La matriz de estados no se relajó: cada arista añadida la exigían
  la implementación, los unitarios y el flujo diseñado.
- Veredicto registrado = item completado; ningún `RowOutcomeError`
  usa `failed`.
- `ensureRunning` bloquea solo `cancelled`. Un import terminado
  (`succeeded`/`failed`) aún recibe items con lease antiguo y los
  ignora por estado de fila (evidencia: test de stale-lease).
- `outcomes` de geo se calcula sobre `run.keys`; las localidades
  reutilizadas por coordenadas no entran en `keys` y se reportan en
  `reusedKeys`.
- Geocodificar exige contexto de región; sin región la fila queda en
  `needs_review` (`LOCALITY_CONTEXT_REQUIRED`).
- `matchesGeography` exige coincidencia de país/provincia; los mocks
  de Nominatim deben incluir `address` con `city`, `county`/`state`
  y `country`.

## 4. Resultado por suite PostgreSQL (BD real)

- execution (12 tests): verde, incluido stale-lease y concurrencia.
- management (5): verde, incluido retry sin duplicar eventos y
  descarte con auditoría.
- persistence (harness + contadores + transiciones): verde.
- validation (2): verde, incluido recálculo de hash en `editRow`.
- resolve IMP-10 (11): verde.
- discard PG: verde, incluido rollback y concurrencia.
- geo (2): verde tras el fix de país en `toLocalityEntity`.
- load-geo + volumen (1k/5k/10k filas + 30 claves geo): verde tras
  añadir `administrativeRegionId` a las filas y `address` al mock.
- receipts (gate `CON_B04A_PG_INTEGRATION`, BD `con_b04a_receipts`):
  5/5 verde.

Criterio de cierre: ninguna suite de integración PG del importador
V2 queda fallando por defectos conocidos.

## 5. Verificaciones técnicas

- `tsc --noEmit`: limpio (exit 0).
- `nest build`: limpio (exit 0).
- ESLint `--no-fix` sobre `src/catalog/import/v2/`,
  `src/catalog/import/persistence/` y `src/async-jobs/`: limpio
  (3 errores `prettier` en specs corregidos a mano).
- `git diff --check`: limpio.
- Barrido `src/catalog/import` en PG real: 403 passed y solo 5
  fallos en receipts por apuntar a la BD sin prefijo `con_b04a_`;
  en su BD aislada, 5/5 verde (incluye la corrección del mock de
  `progress` completo en `finalizeIfQuiet` y los tests de
  `ensureRunning`).

## 6. Incidencias pendientes

- El patrón `($n IS NULL OR ...)` con el `IS NULL` primero también
  aparece en `activity-inactivity.service.ts` (parámetros `params.*`
  de otro módulo, fuera del alcance; no tocado).
- La suite de receipts exige BD con prefijo `con_b04a_` y no corre
  en el barrido por defecto; se ejecutó contra `con_b04a_receipts`
  en PostgreSQL real.
- E2E sigue fuera de `verify` (requiere servicios reales).
- Sin commits, como exigen las restricciones.
