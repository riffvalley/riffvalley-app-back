# events-import-v2 — Contrato del importador V2

Documento vivo del contrato del importador de catálogo V2
(`POST /api/catalog/imports`). Los informes IMP-06 a IMP-12 recogen el
historial; aquí manda el comportamiento vigente.

## 1. Entrada de filas (`POST /:id/rows`)

Cada fila acepta (todos opcionales salvo los indicados):

- `clientRowId` (UUID, obligatorio), `type`
  (`concert | festival | tour`, obligatorio), `name`, `lineup`,
  `startDate`/`endDate` (`YYYY-MM-DD`), `city` (obligatorio, no vacío,
  máx. 150), `province` (opcional, máx. 150), **`region`** (opcional,
  texto libre, máx. 150), `localityId` (UUID), `administrativeRegionId`
  (UUID), `venueId` (UUID), `venue` (texto, máx. 180), `tourId`
  (UUID), `price`, `otherInfo`, `provenance`
  (`source | url | externalId`).

El controlador copia los campos conocidos a `raw` (`jsonb`); lo no
contemplado se descarta por el `ValidationPipe` global (`whitelist`).
`PUT /:id/rows/:clientRowId` acepta el mismo juego de campos para
edición parcial y recalcula el hash.

## 2. `region`: significado, normalización y uso

- **Significado**: nombre textual de la región tal como la escribe el
  operador (`Pais Vasco`, `Cataluna`...). Es evidencia de procedencia,
  no una referencia: nunca se crea ni se modifica ninguna región,
  localidad o venue a partir de ella.
- **Normalización**: se conserva el texto original en `raw.region`;
  las comparaciones usan `normalizeGeography` (minúsculas, sin
  diacríticos, espacios colapsados) y `cleanText` (recorte).
- **Identidad**: `region` forma parte de `raw` y por tanto del
  `contentHash`. Reenviar el mismo `clientRowId` con otra región
  responde `409` (replay conflictivo), no una repetición idéntica.
- **Edición**: cambiar `region` recalcula el hash (mismo camino que
  `city`/`province`).
- **Compatibilidad**: las filas sin `region` se comportan exactamente
  como antes (misma clave geo, misma resolución).

## 3. Resolución de localidades con `region`

La región textual solo interviene cuando **no** hay `localityId` ni
`administrativeRegionId` (el UUID explícito siempre prevalece):

1. Búsqueda por `city` (+ `province`).
2. Si hay varios candidatos y `region` informa, se filtra por
   `region_name` normalizado; si queda exactamente uno, se usa.
   Con 0 o con más de 1 tras el filtro, no se adivina: la fila queda
   en `needs_review` (`LOCALITY_AMBIGUOUS` /
   `LOCALITY_CONTEXT_REQUIRED`).
3. Sin candidatos y sin `regionId`, `region` puede aportar el
   contexto de geocodificación **solo** si su nombre normalizado
   identifica exactamente una región (`name_normalized` único). Con
   cero o varias coincidencias, la fila queda en `needs_review` sin
   llamar al proveedor.
4. Un fallo de geocodificación nunca invalida la fila: produce
   `not_found`, `transient_error` o `needs_review` en caché, y las
   filas no cambian de estado por causas geográficas (IMP-06).

## 4. Claves geográficas

- `locality:{id}` para localidades y venues ya enlazados.
- `place:{ciudad}:{provincia}:{regionId}` para lugares; con `region`
  textual se añade un cuarto segmento
  (`place:{ciudad}:{provincia}:{regionId}:{region}`), así que las
  claves históricas sin región siguen intactas y reutilizables.
- Las localidades reutilizadas por coordenadas no entran en
  `run.keys` (se reportan en `reusedKeys`); `outcomes` se calcula
  sobre `run.keys`.

## 5b. Materialización batch de entidades (`POST /api/imports/materialize-batch`)

Las entidades nuevas aprobadas por el operador tras `inspect-batch` se
materializan con `POST /api/imports/materialize-batch` (protegido con
`@Auth(ValidRoles.riffvalley)`; la inspección sigue siendo pública).
Contrato: `batchId` + cuatro colecciones opcionales (`localities`, `venues`,
`artists`, `tours`, máx. 100 ítems cada una, cada ítem con `key: UUID`
estable). Orden: localidades → venues (por `localityId` existente o
`localityKey` del lote) → artistas y tours en paralelo. No crea países,
regiones ni venues genéricos. Idempotencia por recibos
(`catalog_import_row_receipts`, `operation = 'materialize-entity'`):
replay exacto devuelve el mismo UUID con `replayed: true`; distinto
contenido bajo la misma key produce `IMPORT_IDEMPOTENCY_CONFLICT`.
Detalle completo de estados, códigos y garantías en
`docs/roadmap/events-importer-v2-entity-materialization.md` (sección 10).

## 5. Estados y auditoría

Sin cambios semánticos: `pending -> processing -> created |
unchanged | updated | invalid | conflict | discarded`, con
`failed`/`partially_succeeded`/`succeeded` a nivel de importación.
Resolver un conflicto termina en `updated` con autorización
documentada (IMP-10); descartar es atómico con auditoría (IMP-11).
