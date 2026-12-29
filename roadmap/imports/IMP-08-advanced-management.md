# IMP-08 — Gestión avanzada de importaciones

Rama: `chore/imp-01-async-jobs`. Sin commits (directriz de la tarea).
Alcance: solo gestión operativa del importador V2. Sin cambios en V1,
password-reset, geocodificación, procedencia, auto-merge, frontend ni
sincronización periódica.

## 1. Operaciones disponibles

`CatalogImportExecutionService` (ciclo de vida) y
`CatalogImportManagementService` (resolución y auditoría):

- `POST /:id/pause` → `paused`; `POST /:id/resume` → `running`;
  `POST /:id/cancel` → `cancelling`/`cancelled`.
- `POST /:id/rows/retry` → re-encola filas recuperables en un nuevo round.
- `POST /:id/rows/:clientRowId/discard` → `discarded` con auditoría.
- `POST /:id/rows/:clientRowId/resolve` → asocia un conflicto a un evento
  existente con decisión autorizada.
- `GET /:id/rows/:clientRowId` (detalle + diagnósticos),
  `GET /:id/rows?status=&reasonCode=` (paginado y filtrado),
  `GET /:id/actions` (auditoría).

## 2. Transiciones de estado

Importación: se añade `queued → paused` y reapertura terminal
`succeeded|partially_succeeded|failed → queued` (solo para reintentos;
`running` nunca se alcanza desde un terminal). Fila: se añade `discarded`
como terminal alcanzable desde `pending|processing|conflict|invalid|failed`,
con columna `discarded_rows`, CHECKs actualizados y matemática de
`finalizeIfQuiet`: sin fallos ni descartes → `succeeded`; sin éxitos →
`failed`; resto → `partially_succeeded`.

## 3. Semántica de pausa y cancelación

- La pausa mueve la importación y (best-effort) el job a `paused`; `claimJobs`
  ya ignoraba estados no reclamables, así que no hay nuevas reclamaciones. El
  worker en vuelo detecta el lease perdido vía `renewJobLease` (IMP-05) y se
  retira; los items activos concluyen dentro de su transacción (la pausa nunca
  interrumpe persistencia). Reanudar: `paused → running` + job `paused → queued`
  (o job fresco si el anterior desapareció y quedan filas abiertas; si no
  queda nada abierto, se finaliza).
- Cancelar: `cancelling` + job a `cancelled`; cuando `processing == 0`, la
  importación pasa a `cancelled`. Nunca hay rollback: eventos ya creados,
  filas resueltas y procedencias permanecen. Las filas `pending` que quedan
  no se ejecutan jamás (el job cancelado no es reclamable).

## 4. Resolución de conflictos

- Descarte: requiere hash de contenido coincidente (`409` si cambió),
  registra motivo `DISCARDED_BY_OPERATOR`, usuario y nota en la fila.
- Asociación: solo desde `conflict`, con hash coincidente, evento existente y
  nota de autorización obligatoria; si la fila trae identidad externa ya
  vinculada a otro evento, se rechaza (`mover` vínculos queda documentado
  como no soportado). La decisión queda en `details.resolution` + columnas
  `authorized_*` de la fila. Sin auto-merge: nada se resuelve por similitud.
- Confirmar cambios editoriales sobre eventos no tiene contrato seguro
  (`applyAuthorizedUpdate` solo re-enlaza filas) y no se expone.

## 5. Política de reintentos

Solo desde importaciones terminales y con el job anterior inactivo (`409` en
caso contrario). Elegibles: `pending|conflict|invalid|failed` (selección por
ids o barrido total, con informe `{retried, skipped}`). Cada ronda usa
`retry_count + 1` y clave de job `catalog-import:{id}:retry:{round}`, re-enlaza
la ejecución (permitiendo re-link) y re-vincula items; la importación vuelve a
`queued`. La idempotencia la sostienen receipts + guards de fila; los
contadores se reconcilian con las filas reales.

## 6. Auditoría

Filas: `authorized_by/at/note` en cada descarte, resolución y (vía transición)
reintento. Importación: tabla `catalog_import_actions`
(`pause|resume|cancel|retry|resolve|discard`, actor, nota, fecha) con FK
cascade; nada duplica receipts, jobs ni el historial de importaciones.

## 7. Pruebas realizadas

- Unitarias: pausa/reanuda/cancela (incl. cancelación directa en quietud y
  cierre diferido), reintentos (guardas, rondas, skips, vacíos), finalize con
  `cancelling`/`discarded`, reconcile en `paused`/`cancelling`, descarte y
  resolución (guardas de hash, eventos, identidades, auditoría), aggregados
  de jobs, endpoints, máquinas de transición actualizadas. `tsc` limpio; gates
  structural/type-safety/ESLint con 0 hallazgos nuevos.
- Integración PG (`CATALOG_IMPORT_PG_INTEGRATION=1`): **pendiente, no
  ejecutada**. No hay servidor PostgreSQL en esta máquina (solo cliente
  `psql`, sin binarios de servidor). Quedan escritos 5 tests (pausa/reanuda
  real con worker, cancela sin reclamar, cancela tras persistencia parcial,
  reintento con venue añadido entre rondas, resolve/discard con auditoría y
  filtros). Deben correr en CI o con PostgreSQL de loopback; la migración
  IMP-08 (nuevos estados, columnas, CHECKs, tabla de acciones) solo quedará
  validada entonces.

## 8. Riesgos y validaciones pendientes

- La pausa/cancelación entre `claimItems` y la primera escritura deja una
  ventana mínima donde un item reclamado completa tras la orden: aceptado por
  diseño (concluir > interrumpir); la fila queda registrada con normalidad.
- Reintentar dos veces seguidas sin esperar crea un job huérfano anterior;
  receipts y guards preservan la corrección, pero conviene no encadenarlos.
- El reintento exige terminal: para reintentar a mitad de ejecución hay que
  cancelar primero (documentado en el error).
- `GET /:id/actions` pagina 200; `GET /:id/rows` mantiene el límite de 200 por
  página existente.
