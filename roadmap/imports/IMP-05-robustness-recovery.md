# IMP-05 — Robustez, recuperación y rendimiento del motor de importación

Rama: `chore/imp-01-async-jobs`. Sin commits (directriz de la tarea).
Alcance: solo robustez/recuperación/rendimiento del motor IMP-04.
Sin cambios en V1, password-reset, geocodificación, `event_sources` ni actualización confirmada.

## 1. Cambios realizados

### 1.1 Renovación del lease del job durante el procesamiento (infra genérica)

- Nuevo `AsyncJobsService.renewJobLease(jobId, workerId, leaseSeconds)`: extiende
  `locked_until` solo si el job sigue `leased` por ese worker; devuelve el nuevo
  vencimiento o `null` si el lease se perdió.
- `AsyncJobsWorker.processJob` renueva el lease tras cada lote de items y aborta
  el loop si la renovación falla (otro worker tomó el job). `finalizeJob` y el
  `heartbeatJob` posterior usan el `lockedUntil` renovado.
- Sin esto, un job de 5.000–10.000 filas supera `leaseSeconds × maxAttempts`: el
  lease expira a mitad del loop, el job se re-encola con `attempt_count + 1` en
  cada ciclo y `failExhausted` puede marcarlo `failed` con items aún abiertos.
  Como `claimItems` exige el job `leased` por el worker reclamante, esos items
  quedaban huérfanos y la importación atascada en `running` para siempre.

### 1.2 Encolado por lotes con idempotencia idéntica (infra genérica)

- `insertItems` ahora agrupa en multi-row `INSERT` de 500 filas por sentencia
  (grupos separados con/sin `idempotency_key`), manteniendo
  `ON CONFLICT (idempotency_key) DO NOTHING` y el orden vía `input_index`.
- 10.000 filas pasan de ~10.000 round-trips a ~20 sentencias dentro de la misma
  transacción de `registerJob`.

### 1.3 Reconciliación segura import/job + endpoint

- Nuevo `CatalogImportExecutionService.reconcileImport(importId, ownerId)`:
  1. `reconcileCounters` (repara deriva, idempotente).
  2. `requeueExpiredLeases` + `failExhausted` acotados (lote 100; suple al reaper
     cuando ningún worker está vivo).
  3. `finalizeIfQuiet` si no quedan filas abiertas.
  4. Si la importación sigue en `queued`/`running` con job `failed`,
     `cancelled` o `missing` y filas abiertas → transición a `failed` con
     `last_error` diagnóstico, **sin tocar ninguna fila**.
  5. `queued` sin job → `incomplete-start` (re-ejecutar `start` sigue siendo
     seguro); `validating` → `stuck-validating` (solo informe, no existe
     transición segura hacia atrás).
- Devuelve `ReconcileReport` (estados antes/después, `jobStatus`, filas
  abiertas, actividad de reaper, acciones aplicadas).
- Nuevo `POST /api/catalog/imports/:id/reconcile` → `202 { data: report }`,
  con el mismo `@Auth` que el resto de la V2. Idempotente: repetirlo converge
  sin efectos nuevos.

### 1.4 Diagnóstico de duplicados

- El slot `venue+fecha+tipo+nombre` ahora distingue:
  - `DUPLICATE_CONCERT` (conflicto): la firma del cartel coincide
    (`artistId` o nombre normalizado `trim+lowercase`, ordenados).
  - `VENUE_DATE_CONFLICT` (conflicto): mismo hueco, cartel distinto.
- Ambos siguen siendo `conflict` sin auto-merge ni auto-update; solo mejora el
  diagnóstico para la futura resolución manual (IMP-08).

## 2. Decisiones técnicas

- La reconciliación **no re-encola** trabajo: muta como máximo contadores,
  leases/items expirados (infra convergente) y dos transiciones seguras
  (finalizar en quietud, fallar lo atascado). Reanudar queda para IMP-08.
- El conjunto abierto (`pending`+`processing`) es monótono decreciente durante
  la ejecución (ningún código lo reabre salvo APIs futuras), así que
  `finalizeIfQuiet` es una decisión estable y la doble finalización concurrente
  se absorbe con `TransitionError`.
- `renewJobLease` condiciona por `locked_by`, no por el `lockedUntil` previo:
  si el job fue re-encolado y reclamado por otro worker, la renovación falla y
  el worker viejo se retira sin interferir (las filas siguen protegidas por
  receipts + guards de estado).
- `completeItemAs` no comprueba expiración del lease: aceptado como benigno
  (idempotencia por receipts); documentado, no modificado.
- El worker procesa un job hasta agotarlo antes de tomar otro: con 10k filas un
  job puede monopolizar un worker. Aceptado para cargas iniciales puntuales;
  mitigable con más réplicas del worker.

## 3. Escenarios de fallo cubiertos (con prueba)

| Escenario | Cobertura |
|---|---|
| Muerte del worker a mitad del job | Leases expiran → `requeueExpiredLeases` (worker vivo o `reconcile`) → reprocesado; receipts evitan duplicados (heredado IMP-04 + test PG existente) |
| Job terminal (`failed`/`missing`) con filas abiertas | `reconcile` → import `failed`, filas intactas (unit + PG) |
| Lease del job expira durante importaciones largas | Renovación por lote; pérdida → retirada limpia (unit) |
| Contadores derivados | `reconcileCounters` dentro de `reconcile` (unit) |
| Encolado de 1.050 filas | 3 sentencias, índices 0–1049 (unit chunking + PG) |
| Duplicado exacto vs hueco compartido | `DUPLICATE_CONCERT` / `VENUE_DATE_CONFLICT` (unit + PG) |

## 4. Pruebas y verificaciones

- Unitarias: suites `src/async-jobs` y `src/catalog/import/v2` en verde
  (8 suites, 83 tests; 3 suites PG omitidas por guarda de entorno).
- `tsc --noEmit --incremental false`: limpio.
- Gates: structural 0 nuevos; type-safety 0 nuevos; ESLint 0 nuevos (se
  corrigieron 5 `prettier` + 1 `no-unused-vars` introducidos por este cambio).
- Integración PG (`CATALOG_IMPORT_PG_INTEGRATION=1`): **pendiente, no ejecutada**.
  No hay servidor PostgreSQL en esta máquina (solo cliente `psql`, sin
  binarios `postgres`/`initdb`). Los 3 tests nuevos están escritos y listados
  en el §3: bulk-enqueue, reconcile-tras-fallo y split de duplicados.
  Deben correr en CI o en una máquina con PostgreSQL de loopback antes de
  declarar garantías de recuperación.

## 5. Riesgos y limitaciones pendientes (para IMP-06+)

- Sin medición real de throughput: bulk-insert y renovación están probados por
  contrato, no por `EXPLAIN`/tiempos. Falta benchmark de 5k–10k filas.
- `validating` interrumpido no tiene recuperación automática (sin transición
  segura definida); `reconcile` solo lo informa.
- Items individuales sin heartbeat: un handler futuro con llamadas externas
  lentas (> `leaseSeconds` por item) reintroduciría reprocesados; hoy el handler
  es local y rápido.
- Sin pausa/reanudación/cancelación ni confirmación de updates (alcance
  IMP-08/planeado): `reconcile` falla lo atascado pero no lo reanuda.
- El reaper vive en los ticks del worker: sin workers, solo `reconcile`
  manual/externo recupera leases.
