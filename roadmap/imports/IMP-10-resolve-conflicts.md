# IMP-10 — Corrección y pruebas de resolución de conflictos V2

## 1. Causa raíz

`CatalogImportManagementService.resolveRow` intentaba `transitionRow(...,
'unchanged')` desde `conflict`, pero `CATALOG_IMPORT_ROW_TRANSITIONS`
solo permite `conflict -> pending | discarded` y `transitionRow`
rechaza además cualquier destino `updated`. El endpoint respondía
siempre `409 Conflict` (`Catalog import row transition not allowed:
conflict -> unchanged`) sin aplicar ningún cambio. La matriz de
transiciones era correcta; el error estaba en el servicio.

A ello se sumaban tres defectos de diseño:

- La resolución repartía su trabajo en transacciones separadas
  (lectura de fila, comprobación de evento, inserción en
  `event_sources`, transición de fila, inserción de auditoría). Un
  fallo tardío dejaba procedencia huérfana y dos resoluciones
  concurrentes superaban a la vez las comprobaciones previas.
- `applyAuthorizedUpdate` (única vía hacia `updated`, con
  `authorized_by/at/note` obligatorios por CHECK) no tenía llamadores
  y no persistía `details`, por lo que `details.resolution` no tenía
  dónde vivir en una fila resuelta.
- Los mocks unitarios devolvían arrays planos para `UPDATE...RETURNING`,
  pero TypeORM devuelve `[filas, afectadas]` en `UPDATE`/`DELETE`;
  ningún test contra PostgreSQL real lo había detectado (IMP-08 dejó
  la integración PG pendiente).

## 2. Decisión semántica (`unchanged` frente a `updated`)

- `unchanged`: resultado **automático**. Lo escribe el worker de
  ejecución (`processing -> unchanged`) cuando la carga coincide con
  un evento ya conocido (misma identidad externa enlazada al mismo
  evento). Sin intervención humana, sin columnas de autorización.
- `updated`: asociación o confirmación **autorizada por un operador**
  de una fila a un evento. Exige `authorized_by`, `authorized_at` y
  `authorization_note` (doble garantía: servicio + CHECK de
  `CHK_catalog_import_rows_authorization`). Solo se alcanza por la vía
  explícita de actualización autorizada. Resolver un conflicto es
  exactamente eso: asociar con autorización documentada la
  información importada a un evento existente.
- `updated` **no** es un alias de `unchanged` y resolver **nunca**
  modifica datos editoriales del evento (ningún `UPDATE` sobre
  `events`): solo fija `event_id` en la fila, añade la procedencia
  cuando es nueva y registra la autorización.

La matriz de transiciones no cambia: `updated` sigue siendo
inalcanzable por la transición genérica y `conflict` sigue saliendo
hacia `pending` (reintento), `discarded` o `updated` (resolución).

## 3. Implementación

- Nuevo `CatalogImportsService.resolveConflictedRow`: una sola
  transacción que bloquea la fila (`FOR UPDATE`), exige estado
  `conflict`, valida `expectedContentHash`, comprueba que el evento
  existe, enlaza la identidad externa (rechaza sin mover si ya
  pertenece a otro evento, con `ON CONFLICT DO NOTHING` + relectura
  para carreras), actualiza la fila a `updated` con
  `details.resolution = { by, note, eventId }` y autorización,
  ajusta contadores (`conflict - 1`, `updated + 1`) e inserta la
  acción `resolve` en `catalog_import_actions`. El `UPDATE...RETURNING`
  desenvuelve la tupla `[filas, afectadas]` de TypeORM.
- `CatalogImportManagementService.resolveRow` delega en esa
  operación atómica y devuelve `{ clientRowId, status, eventId }`;
  la nota del operador (`note`) viaja a la auditoría y la
  `authorizationNote` queda en la fila.
- `AuthorizedRowUpdateOptions` acepta `details` opcional (fusión
  `COALESCE(details, '{}') || detalles`), manteniendo compatible a
  `applyAuthorizedUpdate`.

## 4. Contrato para FRONT-03

`POST /api/catalog/imports/:id/rows/:clientRowId/resolve`
(cuerpo: `expectedContentHash`, `eventId`, `authorizationNote`
obligatoria, `note` opcional; requiere rol `riffvalley` y propiedad
de la importación):

- `200`: `{ data: { clientRowId, status: 'updated', eventId } }`.
  La fila queda en `updated` con `eventId`, `authorizedBy/At`,
  `authorizationNote` y `details.resolution`; `event_sources` gana
  una fila solo si la procedencia era nueva; la acción `resolve`
  queda en `GET /:id/actions`. El evento no se modifica.
- `400`: validación del cuerpo (hash con formato, `eventId` UUID,
  notas con longitud).
- `404`: importación o fila inexistente, o de otro propietario.
- `409`: fila que ya no está en `conflict` (incluida segunda
  resolución concurrente o repetida), `expectedContentHash`
  obsoleto, evento inexistente o identidad externa ya vinculada a
  otro evento. Ninguno de estos casos aplica cambios parciales.

## 5. Pruebas

- Nueva suite PostgreSQL real
  (`catalog-import-resolve.postgres.integration.spec.ts`, 11 tests):
  resolución correcta, estado final y `eventId`, notas y actor,
  vínculo de `event_sources` (nuevo y preexistente), rechazo por
  estado/Hash/evento/identidad ajena, doble resolución concurrente
  (una gana, la otra `409`), identidad compartida entre filas
  concurrentes (un solo vínculo), rollback total ante fallo de
  auditoría, contadores y `reconcileCounters` limpios en cada caso.
- Suites existentes actualizadas a `status: 'updated'`
  (controlador y gestión avanzada).
- Las suites PG preexistentes (`management`, `persistence`) siguen
  con 7 fallos anteriores a IMP-10, verificados sobre el árbol
  limpio: `prepareRetryRound` y los retornos de
  `transitionRow`/`transitionImport` asumen arrays planos de
  `UPDATE...RETURNING` (TypeORM devuelve tupla); el test de
  contadores usa `applyAuthorizedUpdate` desde `processing`
  (fuente no permitida por diseño) y el de reconciliación no migra
  `discarded_rows`. Propuesta: desenvolver las tuplas en esos
  métodos, alinear el test con las fuentes explícitas permitidas y
  migrar `AdvancedManagement` en el arranque de la suite.

## 6. Infraestructura de pruebas

No hay servidor PostgreSQL en la máquina (solo cliente `psql`).
Las suites se ejecutaron contra PostgreSQL 16.16 temporal obtenido
de los paquetes del sistema (extraído en `/tmp/pg-imp10`, sin
instalación con root), con sockets Unix desactivados por el
sandbox y TCP en `127.0.0.1:5433`; cada ejecución levanta el
servidor en su propio comando porque el sandbox aísla la red por
lanzamiento. Variables: `DB_HOST=127.0.0.1`,
`DB_PORT=5433`, `DB_NAME=i1_11b_imp10` (prefijo exigido por el
guardián de aislamiento), `DB_USERNAME=imp10`,
`DB_PASSWORD=trust-local` (autenticación `trust` en una instancia
efímera de loopback) y `CATALOG_IMPORT_PG_INTEGRATION=1`.
