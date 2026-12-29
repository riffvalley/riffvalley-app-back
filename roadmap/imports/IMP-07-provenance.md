# IMP-07 — Procedencia e identificación de fuentes externas

Rama: `chore/imp-01-async-jobs`. Sin commits (directriz de la tarea).
Alcance: solo procedencia del importador V2. Sin cambios en V1,
password-reset, geocodificación, updates automáticos ni frontend.

## 1. Modelo de procedencia (`event_sources`)

Entidad `src/catalog/events/entities/event-source.entity.ts` + migración
`1798500000000-CreateEventSources`:

- `event_id` FK → `events(id)` `ON DELETE CASCADE`; múltiples fuentes por
  evento permitidas; la tabla `events` no se modifica.
- `source` (`varchar(60)`, normalizado `trim().toLowerCase()` en escritura),
  `external_id` (`varchar(200)`, normalizado solo con `trim`), `url` (`text`),
  `metadata jsonb` (`{importId, clientRowId}` del vínculo original),
  `created_at`/`updated_at`.
- Unicidad parcial: `UNIQUE (source, external_id)`
  `WHERE external_id IS NOT NULL`. Solo se registra procedencia con
  `externalId`: sin identidad estable no hay forma de reconocer la fila en
  importaciones posteriores, y registrar `source` sin id generaría duplicados.
- Índice por `event_id`.

Trazabilidad sin redundancia: qué fuente/id/url (columnas), cuándo se vinculó
(`created_at`), cuándo se volvió a ver (`updated_at`, tocado en cada
reconocimiento), en qué importación se originó (`metadata`); el resto del
historial vive en receipts e importaciones.

## 2. Integración con V2

La procedencia viaja intacta `DTO → raw.provenance → materializeRow` (validada
en longitud/forma en ambos extremos; `PROVENANCE_INVALID` si excede 60/200/2000).
Todo ocurre dentro de la transacción del receipt `create-event`: atómico con la
creación del concierto e idempotente en reintentos (el replay no re-ejecuta).

Orden de reconocimiento en `materializeRow` (la identidad externa manda):

1. Identidad conocida + mismo hueco (`venue/fecha/tipo/nombre`) → `unchanged`
   con `eventId`, `touch` de procedencia (rellena `url` solo si estaba vacía,
   actualiza `updated_at`). Sin escrituras editoriales.
2. Identidad conocida + hueco distinto → `conflict`
   `EXTERNAL_IDENTITY_CONFLICT` con `details {existingEventId, source}` y
   `eventId` referenciando el evento existente. Sin crear nada.
3. Identidad nueva → detección de duplicados actual; si el hueco contiene un
   duplicado exacto (misma firma de cartel) la identidad queda confirmada:
   attach + `unchanged`; si el hueco tiene otro contenido
   (`VENUE_DATE_CONFLICT`) no se adjunta nada.
4. Tras crear el evento, attach con `ON CONFLICT DO NOTHING`; si pierde una
   carrera, re-lookup y conflicto explícito en vez de duplicar.

Discrepancias entre fuentes: se conservan los datos editoriales y quedan
registradas en `details` de la fila (`existingEventId`, `source`); no hay
last-write-wins ni auto-update. La URL de procedencia es first-wins
(metadato, no dato editorial).

## 3. Pruebas realizadas

- Unitarias (11 nuevas en el spec del handler): registro al crear,
  normalización de fuente, sin `externalId` no registra, reconocimiento
  `unchanged` + `touch`, conflicto con detalles, attach en duplicado exacto,
  no-attach en `VENUE_DATE_CONFLICT`, carrera perdida, formas inválidas.
- `tsc` limpio; suites V2 en verde (80 tests; 3 suites PG omitidas por guarda);
  gates structural/type-safety/ESLint con 0 hallazgos nuevos.
- Integración PG (`CATALOG_IMPORT_PG_INTEGRATION=1`): **pendiente, no
  ejecutada**. No hay servidor PostgreSQL en esta máquina (solo cliente `psql`,
  sin binarios de servidor). Quedan escritos 4 tests (registro + reencuentro
  `unchanged`, segunda fuente sobre el mismo evento, conflicto de identidad,
  unicidad a nivel de BD con la migración real). Deben correr en CI o con
  PostgreSQL de loopback.

## 4. Riesgos y validaciones pendientes

- La comparación de huecos usa igualdad exacta de `venue/fecha/tipo/nombre`;
  cambios editoriales posteriores en el evento (p. ej. renombre) convierten un
  reencuentro en `EXTERNAL_IDENTITY_CONFLICT` — comportamiento conservador
  deliberado, a resolver con confirmación explícita (futuro).
- `externalId` sensible a mayúsculas (solo `trim`): dos capitalizaciones
  distintas son identidades distintas; documentado, no validado en datos
  reales.
- `updated_at` como "última vista" depende de que las filas traigan
  procedencia; importaciones sin procedencia no refrescan la señal.
- Sin endpoint de consulta de procedencia: el frontend solo ve
  `reasonCode/details/eventId` de filas en conflicto; una vista de fuentes por
  evento queda para más adelante.
