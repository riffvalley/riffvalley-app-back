# BACK-10a — Auditoría de materialización batch de entidades

Auditoría de la arquitectura actual de creación de entidades del catálogo
para diseñar un futuro endpoint unificado de materialización batch
(`POST /api/imports/materialize-batch`) dentro del flujo de importación de
conciertos V2. No se ha modificado ningún código ni contrato: este documento
solo describe lo observado en el árbol actual (rama
`feat/imports-inspect-batch`) con rutas y referencias concretas.

Alcance confirmado durante la auditoría: **no existe ninguna entidad
independiente de festivales**. Los festivales son un valor del enum
`EventType` (`concert | festival`) en `src/catalog/events/entities/event.entity.ts:17-20`,
y el nombre de un festival vive en `events.name`. Por tanto, el futuro
endpoint solo necesita materializar **países/regiones (referencias),
localidades, artistas, venues y tours**; los eventos quedan fuera (ya los crea
`POST /api/events/import-batch`).

## 1. Inventario de servicios y endpoints

### 1.1 Países (`Country`)

- Entidad: `src/catalog/countries/entities/country.entity.ts`. Columnas
  `name` (`varchar 255`), `isoCode` (`varchar 50, nullable`). **Sin índices
  únicos ni columna normalizada**: dos países con el mismo nombre (incluso con
  distinta capitalización) pueden coexistir.
- Controlador: `src/catalog/countries/countries.controller.ts`.
  `POST /api/countries` con `@Auth(ValidRoles.riffvalley)` delega en
  `CountriesService.create`.
- DTO: `src/catalog/countries/dto/create-country.dto.ts` — solo `name`
  (`@MinLength(1)`, `@MaxLength(50)`). No acepta `isoCode` aunque la columna
  exista.
- Servicio: `src/catalog/countries/countries.service.ts:37-45` — `create` hace
  `repository.create + save` sin comprobación previa. `handleDbExceptions`
  traduce el error `23505` a `400`, pero al no haber restricción única en la
  tabla ese camino es hoy inalcanzable: **crear el mismo país dos veces no
  falla, duplica**.
- Sin resolutor batch público ni normalización de nombres.

### 1.2 Regiones administrativas (`AdministrativeRegion`)

- Entidad: `src/catalog/administrative-regions/entities/administrative-region.entity.ts`.
  `name` (`varchar 150`), `nameNormalized` (`varchar 180`), `code`
  (`varchar 32, nullable`), `countryId` (`uuid`, `onDelete: RESTRICT`).
  Índices únicos reales: `UQ_administrative_regions_country_name_normalized`
  (`country_id`, `name_normalized`) y `UQ_administrative_regions_country_code`
  (`country_id`, `code`). Migración de referencia:
  `src/migrations/1792070000000-CreateVenueCatalog.ts:8-27`.
- Controlador: `src/catalog/administrative-regions/administrative-regions.controller.ts`.
  `POST /api/administrative-regions` con `@Auth(ValidRoles.riffvalley)`;
  lectura (`GET /`, `GET /:id`) pública.
- DTO: `src/catalog/administrative-regions/dto/create-administrative-region.dto.ts` —
  `name` (1–150, no vacío), `countryId` (UUID), `code` opcional (se guarda en
  mayúsculas o `null`).
- Servicio: `src/catalog/administrative-regions/administrative-regions.service.ts:34-54`.
  Verifica que el país exista (`400` si no), normaliza con `trim + colapso de
espacios + normalizeGeography`, y traduce `23505` a `409` con mensaje
  genérico. `update` (`:99-124`) **prohíbe cambiar el país** de una región
  (`400`). `findByIdentity(countryId, nameNormalized)` (`:126-134`) es el
  punto de reutilización para resolución por nombre.
- Sin resolutor batch público.

### 1.3 Localidades (`Locality`)

- Entidad: `src/catalog/venues/entities/locality.entity.ts`.
  `name`, `nameNormalized`, `province` (nullable), `provinceNormalized`
  (defecto `''`), `administrativeRegionId` (`onDelete: RESTRICT`), coordenadas
  opcionales por pares, `osmType`/`osmId` opcionales por pares.
  Restricciones reales: `UQ_localities_geographic_identity`
  (`administrative_region_id`, `province_normalized`, `name_normalized`),
  `UQ_localities_osm_reference` (`osm_type`, `osm_id`), más checks de pares y
  rangos. Alias en `src/catalog/venues/entities/locality-alias.entity.ts`
  (`locality_aliases`, única por `locality_id + normalized_name`).
- **No hay endpoint de creación directa.** La creación es indirecta:
  - `POST /api/localities/resolve` con `@Auth(ValidRoles.riffvalley)` →
    `LocalitiesService.resolveAndGeocode`
    (`src/catalog/venues/localities/localities.service.ts:193-363`):
    _find-or-create_ con normalización (`trim`, colapso de espacios,
    `normalizeGeography`), coincidencia exacta por región+nombre+provincia,
    respaldo por alias, relleno de provincia vacía, geocodificación Nominatim
    con caché, conciliación de identidad OSM y persistencia de alias.
    Las carreras concurrentes se resuelven releyendo tras capturar `23505`
    (`:242-252`, `:328-356`).
  - `POST /api/localities/inspect-batch` **público** (sin `@Auth`) →
    `inspectBatch` (`:48-191`): solo lectura, por lotes de hasta 100
    (`src/catalog/venues/dto/inspect-localities-batch.dto.ts`). Devuelve
    `existing | new | ambiguous | invalid` con códigos
    (`LOCALITY_COUNTRY_NOT_FOUND`, `LOCALITY_REGION_NOT_FOUND`,
    `LOCALITY_REGION_COUNTRY_MISMATCH`, `LOCALITY_AMBIGUOUS`). Un `new` exige
    `administrativeRegionId` (`requiresAdministrativeRegionId: true`).
- Controlador: `src/catalog/venues/localities/localities.controller.ts`.
  Alias (`POST /:id/aliases`, `DELETE /:id/aliases/:aliasId`) protegidos con
  `riffvalley`; `addAlias` rechaza alias que generen ambigüedad (`:365-419`).
- Normalización: `src/catalog/geography/helpers/normalize-geography.ts`
  (NFD, sin diacríticos, minúsculas `und`, espacios colapsados). Es textual,
  no constituye identidad por sí sola.

### 1.4 Artistas (`Artist`)

- Entidad: `src/catalog/artists/entities/artist.entity.ts`. `name`
  (`varchar 100`), `nameNormalized` (`text`, vía `normalizeForSearch`),
  `searchNameNormalized` (`text, nullable, select: false`, vía
  `normalizeMusicName`), `countryId` nullable, `country` con `eager: true`,
  `needsReview` (defecto `true`). **Sin índices únicos**: el nombre no es
  único a nivel de base de datos.
- Fachada: `src/catalog/artists/artists.service.ts` (delega en sub-servicios).
  Módulo: `src/catalog/artists/artists.module.ts` — **solo exporta
  `ArtistCatalogService`** (línea 45); `ArtistWriteService` no está
  disponible para otros módulos.
- Creación individual: `POST /api/artists` con
  `@Auth(ValidRoles.riffvalley)` →
  `src/catalog/artists/write/artist-write.service.ts:38-52`. Normaliza ambas
  claves, fija `needsReview: true`, traduce `23505` a `400` (camino hoy
  inalcanzable al no haber restricción única). Sin comprobación de
  duplicados ni bloqueo asesor.
- Resolutor público: `POST /api/artists/resolve-batch` (sin `@Auth`) →
  `ArtistsService.resolveBatch` →
  `ArtistCatalogService.inspectExactNames`
  (`src/catalog/artists/catalog/artist-catalog.service.ts:142-170`).
  Búsqueda por variantes de `normalizeMusicName` más legado
  `normalizeForSearch`, comparación con `compareNormalizedMusicNames`;
  estados `existing | new | ambiguous | invalid` (`ARTIST_NAME_INVALID`,
  `ARTIST_AMBIGUOUS`).
- Creación interna reutilizable: `ImportEntityResolversService.materializeArtist`
  (`src/catalog/import/resolution/import-entity-resolvers.service.ts:154-209`) —
  valida longitud (≤100), toma `pg_advisory_xact_lock(hashtextextended($1,
731904))`, reinspecciona dentro del lock y crea o devuelve el existente.
  Es la primitiva que debería usar el futuro batch, no el `POST` individual.

### 1.5 Venues (`Venue`)

- Entidad: `src/catalog/venues/entities/venue.entity.ts`. `name`,
  `nameNormalized`, `type` (8 valores), `status`, `localityId`
  (`onDelete: RESTRICT`), `isGeneric` (defecto `false`), coordenadas opcionales
  por pares. Índices parciales reales: `UQ_venues_locality_name_normalized`
  (`locality_id`, `name_normalized` donde `is_generic = false`) y
  `UQ_venues_generic_locality` (`locality_id` donde `is_generic = true`).
- Controlador: `src/catalog/venues/venues.controller.ts`.
  - `POST /api/venues` con `@Auth(ValidRoles.riffvalley)` →
    `VenuesService.create` (`src/catalog/venues/venues.service.ts:52-60`):
    exige par de coordenadas completo o ausente, verifica que la localidad
    exista (`ensureLocality`, `400` si no), `23505` → `409`.
  - `POST /api/venues/import-batch` con `@Auth(ValidRoles.riffvalley)` →
    `importBatch` (`:145-301`): **es el único precedente de creación batch del
    catálogo**. Recibe un `localityId` común + hasta 100 filas
    (`src/catalog/venues/dto/import-venues-batch.dto.ts`), valida cada fila
    por separado (una fila inválida no aborta el lote), deduplica por nombre
    normalizado dentro del lote (`duplicate_in_batch`), precarga existentes,
    persiste uno a uno y, ante `23505`, relee y marca `existing` (carreras
    concurrentes, `:253-268`). Responde `{ summary, results }` con
    `created | existing | duplicate_in_batch | failed` y `venueId`.
  - `POST /api/venues/resolve-batch` **público** → `resolveBatch`
    (`:470-515`): coincide por `(localityId, nameNormalized)`, estados
    `existing | new | ambiguous` (`VENUE_AMBIGUOUS`).
- Primitivas internas reutilizables con `EntityManager` y
  `ON CONFLICT DO NOTHING` (seguras ante concurrencia):
  `getOrCreateGenericVenueWithStatus` (`:73-108`) y `createImportVenue`
  (`:110-143`), usadas por los resolutores de importación.
- Efecto secundario a tener en cuenta: `findMap` y `findAll` excluyen venues
  genéricos (`isGeneric = false`); los genéricos existen pero son invisibles
  en el catálogo público.

### 1.6 Tours (`Tour`) y sus relaciones

- Entidad: `src/catalog/tours/entities/tour.entity.ts`. `name`
  (`varchar 180`), `normalizedName` (`varchar 360`), `description` nullable.
  Índice único real `UQ_tours_normalized_name` (creado en
  `src/migrations/1792120000000-PrepareTourNamesAndImportReceipts.ts:54`).
- **Los tours no tienen relación directa con artistas.** Las relaciones viven
  en los eventos:
  - `events.tour_id` → solo conciertos (`CHK_events_tour_is_concert` en
    `src/catalog/events/entities/event.entity.ts:31-34`, `onDelete: RESTRICT`).
  - `event_artists.tour_id` → solo actuaciones de festival (`RESTRICT`,
    `src/catalog/events/entities/event-artist.entity.ts:56-61`;
    `EventsService` rechaza tours de lineup en no-festivales,
    `src/catalog/events/events.service.ts:416`).
  - Borrado protegido: `ToursService.remove`
    (`src/catalog/tours/tours.service.ts:318-344`) usa transacción con
    `pessimistic_write` y devuelve `409` si quedan eventos o actuaciones
    vinculadas.
- Controlador: `src/catalog/tours/tours.controller.ts`.
  `POST /api/tours` con `@Auth(ValidRoles.riffvalley)` →
  `ToursService.create` (`:92-106`): `trim`, `23505` con constraint
  `UQ_tours_normalized_name` → `409`.
- Resolutor público: `POST /api/tours/resolve-batch` (sin `@Auth`) →
  `resolveBatch(names)` (`:114-168`, tope 100 en
  `src/catalog/tours/dto/resolve-tours-batch.dto.ts`). `existing` llega con
  código `TOUR_CONFIRMATION_REQUIRED` y la entidad: el cliente debe confirmar
  el `tourId` antes de asociar.
- Primitiva interna: `ImportEntityResolversService.materializeTour`
  (`src/catalog/import/resolution/import-entity-resolvers.service.ts:624-681`) —
  respeta `confirmedTourId`, usa advisory lock `731907` e
  `INSERT ... ON CONFLICT (normalized_name) DO NOTHING` con relectura.

### 1.7 Eventos (contexto, fuera del alcance de creación del batch)

- `POST /api/events/import-batch` con `@Auth(ValidRoles.riffvalley)` →
  `EventsImportBatchService.importBatch`
  (`src/catalog/events/import-batch/events-import-batch.service.ts`) es el
  modelo a imitar: validación por fila, recibos idempotentes por
  (`editorId`, `batchId`, `rowId`, `operation`), resolución previa
  (artistas, localidades, tours), detección de conflictos y **una transacción
  por fila** vía `ImportRowReceiptsService.execute`. El futuro
  `materialize-batch` materializa entidades, no eventos; la creación de
  eventos sigue siendo responsabilidad de este servicio.
- Festivales: sin entidad propia (ver encabezado). Nada que materializar.

### 1.8 Resolvedores de importación ya existentes (solo lectura, públicos)

| Resolutor   | Endpoint                             | Auth    | Límite        |
| ----------- | ------------------------------------ | ------- | ------------- |
| Localidades | `POST /api/localities/inspect-batch` | ninguno | 100           |
| Artistas    | `POST /api/artists/resolve-batch`    | ninguno | 100           |
| Venues      | `POST /api/venues/resolve-batch`     | ninguno | 100           |
| Tours       | `POST /api/tours/resolve-batch`      | ninguno | 100           |
| Agregado V2 | `POST /api/imports/inspect-batch`    | ninguno | 100 por grupo |

`ImportsService.inspectBatch` (`src/imports/imports.service.ts:22-72`)
orquesta los cuatro. Detalle importante: los venues solo se resuelven cuando
la localidad de referencia ya existe (`inspectVenues`, `:74-161`); si la
localidad es `new`, el venue queda `unresolved` (`VENUE_LOCALITY_NEW`) aunque
su nombre sea nuevo y válido. El futuro batch debe resolver esa limitación
permitiendo referencias a localidades creadas en el mismo lote.

## 2. Matriz de creación por entidad

| Entidad               | Creación individual                               | Creación batch                                                        | Creación indirecta                                                        | Guards       | Restricción única real                                                        | Normalización                                                          | Detección de duplicados                                            |
| --------------------- | ------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------ | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------ |
| País                  | `POST /api/countries` (`riffvalley`)              | no existe                                                             | ninguna                                                                   | `riffvalley` | **ninguna**                                                                   | ninguna                                                                | ninguna (duplica)                                                  |
| Región administrativa | `POST /api/administrative-regions` (`riffvalley`) | no existe                                                             | ninguna                                                                   | `riffvalley` | `(country_id, name_normalized)`, `(country_id, code)`                         | `trim`, colapso de espacios, `normalizeGeography`; `code` a mayúsculas | `409` por `23505`                                                  |
| Localidad             | **no existe endpoint**                            | no existe                                                             | `POST /localities/resolve` (`riffvalley`, con geocodificación)            | `riffvalley` | `(region, province_normalized, name_normalized)`, `(osm_type, osm_id)`        | `trim`, colapso de espacios, `normalizeGeography`; alias               | relectura tras `23505`; conciliación OSM                           |
| Artista               | `POST /api/artists` (`riffvalley`)                | no existe                                                             | `materializeArtist` (importador, con advisory lock)                       | `riffvalley` | **ninguna**                                                                   | `normalizeForSearch` + `normalizeMusicName` (dos claves)               | ninguna en individual; reinspección en lock en `materializeArtist` |
| Venue                 | `POST /api/venues` (`riffvalley`)                 | `POST /api/venues/import-batch` (`riffvalley`, un `localityId` común) | `getOrCreateGenericVenue`, `createImportVenue` (`ON CONFLICT DO NOTHING`) | `riffvalley` | parciales: `(locality, name_normalized)` no genéricos; `(locality)` genéricos | `trim`, colapso de espacios, `normalizeGeography`                      | `409` / relectura y `existing` en import-batch                     |
| Tour                  | `POST /api/tours` (`riffvalley`)                  | no existe                                                             | `materializeTour` (importador, con advisory lock)                         | `riffvalley` | `(normalized_name)`                                                           | `trim`, `normalizeGeography`                                           | `409` por `23505` (constraint comprobado)                          |
| Festival              | n/a (es `events.type = 'festival'`)               | n/a                                                                   | n/a                                                                       | n/a          | n/a                                                                           | n/a                                                                    | la deduplicación de eventos vive en `ImportConflictsService`       |

Lecturas públicas sin guards: `GET /api/countries(/all)`, `GET /api/venues`,
`GET /api/venues/map`, `GET /api/tours`, `GET /api/artists` y los cinco
resolvedores de la tabla 1.8.

## 3. Orden y dependencias de materialización

Cadena de claves foráneas (`onDelete: RESTRICT` salvo indicación):

```text
Country ──< AdministrativeRegion ──< Locality ──< Venue ──< Event
   (sin UNIQUE)    (UQ country+nombre)   (UQ identidad      (UQ parciales)
                                             geográfica)
Artist ──< EventArtist >── Event        Artist: sin UNIQUE, countryId opcional
Tour ──< Event (solo concert)           Tour: UQ normalized_name, sin FK a Artist
Tour ──< EventArtist (solo festival)
```

Orden obligatorio de materialización dentro de un lote:

1. **Países y regiones: no se crean en el lote.** `inspect-batch` ya exige
   `countryId` (UUID existente) y opcionalmente `administrativeRegionId`
   (`src/imports/dto/inspect-batch.dto.ts:21-38`), y `prepareLocalities`
   devuelve `invalid` sin `administrativeRegionId` cuando la localidad no
   existe
   (`src/catalog/import/resolution/import-entity-resolvers.service.ts:261-272`).
   El batch asume catálogo geográfico curado; crear países/regiones desde el
   importador multiplicaría el riesgo (la tabla `country` ni siquiera impide
   duplicados) y queda como **decisión D1**.
2. **Localidades** (necesitan `administrativeRegionId` previo + `countryId`
   coherente; la geocodificación Nominatim es efecto secundario externo con
   rate-limit singleton en `locality_geocoding_rate_limit`).
3. **Venues** (necesitan `localityId` definitivo, que puede venir del mismo
   lote: el `localityIndex → localityId` de `inspect-batch` anticipa este
   patrón). Los venues genéricos (`getOrCreateGenericVenue`) se crean bajo
   demanda y son invisibles en listados.
4. **Artistas** (independientes; `countryId` opcional; pueden ir en paralelo
   con 2–3).
5. **Tours** (independientes como fila; su _asociación_ a eventos/artistas
   ocurre después, en la creación del evento, con confirmación de `tourId`).

Nada impide crear parcialmente: cada nivel solo necesita los UUID del nivel
anterior, y esos UUID pueden mezclarse (existentes + recién creados en el
mismo lote) siempre que el lote resuelva referencias por índice antes de
persistir.

## 4. Estrategia de idempotencia y concurrencia

Principio verificado en código: **una búsqueda previa no garantiza unicidad**;
solo la restricción PostgreSQL + captura de `23505` + relectura la garantiza.
Estado real por entidad:

- Garantía fuerte (única + `ON CONFLICT DO NOTHING` o catch + relectura):
  regiones, localidades, venues (incluidos genéricos), tours. Las primitivas
  `materializeLocality` (`731905`), `materializeVenue` (`731906`),
  `materializeTour` (`731907`) y `materializeArtist` (`731904`) combinan
  `pg_advisory_xact_lock(hashtextextended(...))` con inserción tolerante a
  conflictos y relectura
  (`src/catalog/import/resolution/import-entity-resolvers.service.ts:341-431,
448-492, 624-681`). El lock serializa dentro de la transacción; el
  `ON CONFLICT DO NOTHING` cubre lo que el lock no ve (transacciones
  concurrentes ya confirmadas).
- Garantía débil (sin restricción única): **países y artistas**. En artistas,
  dos peticiones simultáneas con nombres equivalentes pueden crear dos filas
  si ambas pasan la inspección antes de que cualquiera confirme; el advisory
  lock reduce la ventana pero no es una barrera de unicidad global fuera de
  transacciones solapadas. No debe prometerse idempotencia exacta para
  artistas sin una decisión previa (**decisión D3**: aceptar duplicados
  residuales con conciliación posterior, o añadir restricción única).
- Reintento tras fallo parcial: el patrón probado es el recibo por fila de
  `ImportRowReceiptsService`
  (`src/catalog/import/receipts/import-row-receipts.service.ts:77-142`):
  `INSERT ... ON CONFLICT DO NOTHING` sobre
  `UQ_catalog_import_row_receipts_identity` (`editor_id`, `batch_id`,
  `row_id`, `operation`), hash canónico `sha256` del contenido y estados
  `processing → completed`. Reintentar con el mismo contenido devuelve el
  resultado almacenado (`replayed: true`); cambiar el contenido con el mismo
  `rowId` devuelve `409` (`IMPORT_OPERATION_ID_REUSED`,
  `IMPORT_OPERATION_IN_PROGRESS`). El futuro endpoint debe reutilizar este
  servicio con una `operation` nueva (p. ej. `materialize-entity`) en lugar de
  inventar otro mecanismo.
- Concurrencia entre usuarios: si otra persona crea la entidad entre la
  inspección y la materialización, el camino correcto es **devolver `existing`
  con el UUID real**, nunca fallar (ya lo hacen `importBatch` de venues y los
  `materialize*` del importador). El contrato debe tratar `existing` como
  éxito.

## 5. Estrategia de recuperación ante fallos parciales

No debe ser una única transacción: el precedente (`EventsImportBatchService`,
`src/catalog/events/import-batch/events-import-batch.service.ts:548-618`)
ejecuta **una transacción por fila** mediante `receipts.execute` y acumula
resultados, marcando el resto como `failed` solo ante fallos de
infraestructura (`isInfrastructureFailure`, `:119-137`: errores `08*`,
`53*`, `57P*`, `57014`, red). Trasladado a materialización:

- Granularidad: **una transacción por entidad** (o por cadena
  localidad→venue cuando el venue referencia una localidad del mismo lote).
  Agrupar por dependencias evita dejar venues huérfanos de una localidad que
  falló; agrupar todo el lote en una transacción convertiría un error
  puntual en pérdida total y es explícitamente lo que no se quiere.
- Reintentos seguros: con recibos por entidad (`batchId + entityKey +
contenido hasheado`), reintentar el lote es idempotente: lo ya creado se
  devuelve como `existing`/`replayed`, lo pendiente se intenta de nuevo.
- UUID ya creados: se recuperan de dos formas complementarias — recibo
  almacenado (`result.entity.id`) y relectura por identidad normalizada
  (los `materialize*` ya devuelven `existing` con el UUID definitivo).
- Resultados individuales: cada ítem responde
  `{ key/index, status: created | existing | invalid | conflict | failed,
entity: { id, name } | null, code?, message?, candidates? }`, siguiendo el
  vocabulario de `importBatch` de venues y de `ImportRowResult`.
- Errores de dependencias: si la localidad de un venue falla o queda
  `ambiguous`, el venue no se intenta y responde `failed`/`conflict` con
  código de dependencia (`VENUE_LOCALITY_*`, mismo vocabulario que
  `inspectVenues`). Las referencias por índice a entidades del mismo lote
  deben validarse antes de persistir nada (índice fuera de rango, tipo
  incompatible).
- Operación y recibos: reutilizar `catalog_import_row_receipts` con
  `operation = 'materialize-entity'` (requiere ampliar el enum/CHECK
  `ImportReceiptOperation`, único cambio de esquema contemplado y pendiente de
  **decisión D4**). Sin recibos persistidos, un reintento tras caída no puede
  distinguirse de una petición nueva.

## 6. Requisitos de seguridad

- Hoy crean con `@Auth(ValidRoles.riffvalley)` (nivel 2 de 4):
  `countries`, `administrative-regions`, `venues` (+ `import-batch`),
  `localities/resolve` (+ alias), `artists`, `tours`, `events/import-batch`.
  Lecturas y resolvedores batch son públicos (sin `@Auth`).
  `Auth` = `AuthGuard()` (JWT de sesión, expiración `8h` en
  `src/identity/auth/auth.module.ts:41`) + `UserRoleGuard` con mínimo
  jerárquico (`roleMeetsMinimum` en
  `src/identity/authorization/interfaces/valid-roles.ts`).
- **El futuro `POST /api/imports/materialize-batch` debe exigir
  `@Auth(ValidRoles.riffvalley)` como mínimo**, igual que `POST
/api/events/import-batch` y `POST /api/venues/import-batch`. Heredar el
  carácter público de `inspect-batch` sería una escalada: convertiría
  información de solo lectura en escritura masiva anónima (spam de catálogo,
  geocodificación Nominatim inducida con coste de rate-limit, y creación de
  artistas sin `needsReview` efectivo).
- Además del guard: respetar el `ValidationPipe` global (`whitelist`,
  `forbidNonWhitelisted`, `transform`, prefijo `/api` en
  `src/main.ts:29-40`), tope de 100 ítems por grupo (coherente con todos los
  batch actuales), y no aceptar `countryId`/`administrativeRegionId`
  arbitrarios sin verificar existencia y coherencia mutua (como ya hace
  `inspectBatch` de localidades).
- CORS (`src/identity/auth/session-http/session-http-cors.ts`) permite
  `X-Custom-Lang` pero el backend no resuelve idioma; sin impacto en el
  contrato.

## 7. Propuesta de contrato para `POST /api/imports/materialize-batch`

Principio: **solo materializa lo aprobado explícitamente**; todo lo omitido
se ignora y todo lo referenciado debe existir o venir aprobado en el mismo
lote. Sin aprobación no hay creación.

```http
POST /api/imports/materialize-batch
Authorization: Bearer <jwt de riffvalley o superior>
Content-Type: application/json
```

Cuerpo (todos los grupos opcionales, máximo 100 ítems cada uno;
`batchId` UUID generado por el frontend para idempotencia):

```json
{
  "batchId": "uuid-v4",
  "localities": [
    {
      "key": "loc-0",
      "name": "Gernika-Lumo",
      "countryId": "uuid-pais-existente",
      "administrativeRegionId": "uuid-region-existente",
      "province": "Bizkaia"
    }
  ],
  "venues": [
    { "key": "ven-0", "name": "Astra Gernika", "localityId": "uuid-existente" },
    { "key": "ven-1", "name": "Sala Nueva", "localityKey": "loc-0" }
  ],
  "artists": [
    { "key": "art-0", "name": "Belako", "countryId": "uuid-opcional" }
  ],
  "tours": [
    {
      "key": "tur-0",
      "name": "Gira 2026",
      "confirmedTourId": "uuid-si-existente"
    }
  ]
}
```

Reglas de asociación: cada venue referencia **o bien** `localityId`
existente **o bien** `localityKey` del mismo lote (nunca ambos); cada tour
con nombre ya existente exige `confirmedTourId` (mismo protocolo que
`TOUR_CONFIRMATION_REQUIRED`); `province`/`countryId` siguen la validación de
`inspectBatch` de localidades.

Respuesta `200` (siempre `200` con resultados por ítem, salvo `400` de forma
del lote o `401/403`):

```json
{
  "batchId": "uuid-v4",
  "summary": {
    "total": 5,
    "created": 3,
    "existing": 1,
    "invalid": 1,
    "conflict": 0,
    "failed": 0
  },
  "localities": [
    {
      "key": "loc-0",
      "status": "created",
      "entity": { "id": "uuid", "name": "Gernika-Lumo" }
    }
  ],
  "venues": [
    {
      "key": "ven-0",
      "status": "existing",
      "entity": { "id": "uuid", "name": "Astra Gernika" }
    },
    {
      "key": "ven-1",
      "status": "created",
      "entity": { "id": "uuid", "name": "Sala Nueva" }
    }
  ],
  "artists": [
    {
      "key": "art-0",
      "status": "invalid",
      "entity": null,
      "code": "ARTIST_NAME_INVALID",
      "message": "..."
    }
  ],
  "tours": []
}
```

Códigos reutilizados del vocabulario vigente (sin inventar nuevos salvo
necesidad): `LOCALITY_*`, `VENUE_LOCALITY_*`, `ARTIST_AMBIGUOUS`,
`TOUR_CONFIRMATION_REQUIRED`, `TOUR_CONFIRMATION_STALE`,
`IMPORT_IDEMPOTENCY_CONFLICT`, `IMPORT_OPERATION_IN_PROGRESS`. `existing` y
`created` devuelven siempre el UUID definitivo utilizable por el importador de
eventos; `invalid`/`conflict` pueden incluir `candidates: [{id, name}]` para
asociación manual.

## 8. Secuencia de tareas backend y frontend

### Backend

1. **B1 — DTOs y validación**: `MaterializeBatchDto` con los cuatro grupos,
   `key` única por grupo, tope 100, `ValidateIf` para `localityId XOR
localityKey`, reutilizando las constraints de longitud de
   `inspect-batch.dto.ts`. Tests de validación puros (sin DB).
2. **B2 — Recibos**: ampliar `ImportReceiptOperation` con
   `'materialize-entity'` (+ CHECK/migración, **decisión D4**) y exponer un
   helper de lookup/replay por `batchId`. Reutilizar
   `ImportRowReceiptsService` sin duplicarlo.
3. **B3 — Orquestador**: nuevo `MaterializeBatchService` en `src/imports/`
   (o `src/catalog/import/`) que: valida referencias cruzadas por `key`,
   ordena por dependencias (localidades → venues → artistas/tours en
   paralelo), ejecuta una transacción por entidad vía `receipts.execute`,
   delega en `materializeLocality / materializeVenue / materializeArtist /
materializeTour` de `ImportEntityResolversService`, y acumula resultados
   por ítem. Exportar `ArtistWriteService` no es necesario si se usan los
   resolutores (vía `DataSource`), pero hay que dar acceso al módulo que
   aloje el servicio a `ImportEntityResolversService` + `VenuesService`.
4. **B4 — Endpoint**: `POST /api/imports/materialize-batch` con
   `@Auth(ValidRoles.riffvalley)` en `ImportsController`; añadir el caso al
   spec del controlador.
5. **B5 — Tests**: specs por servicio con dobles + al menos un
   `.postgres.integration.spec.ts` que demuestre concurrencia (doble inserción
   simultánea del mismo tour/venue → un `created` + un `existing`, cero
   duplicados) y replay (mismo `batchId` → `replayed`).
6. **B6 — Límites y observabilidad**: throttling/tiempo de Nominatim
   (reutilizar `prepareLocalities`: geocodifica antes de persistir para no
   crear localidades no geocodificables), log por ítem fallido como en
   `EventsImportBatchService`.

### Frontend

1. **F1 — Selección de aprobados**: tras `inspect-batch`, permitir marcar por
   ítem `new` cuáles se crean y cuáles se asocian a un `id` existente
   (candidatos de `ambiguous`, confirmación de `tourId`, `localityId`).
2. **F2 — Construcción del payload**: generar `batchId` (UUID por intento de
   materialización), mapear índices de inspección a `key` estables y
   `localityIndex → localityKey`, enviar **solo** los aprobados.
3. **F3 — Resultados**: pintar `created/existing` con UUID definitivo y
   enlace al catálogo; `invalid/conflict` con mensaje + candidatos para
   reasociar; `failed` con botón de reintento con el **mismo** `batchId`.
4. **F4 — Cierre del flujo**: con los UUID definitivos, continuar hacia la
   creación de eventos (`import-batch` de eventos) sin pedir de nuevo los
   datos.

## 9. Riesgos y decisiones que requieren confirmación

- **R1 — Países y regiones fuera del lote.** `inspect-batch` los trata como
  referencias cerradas. Riesgo: si el importador necesita una región nueva,
  el flujo se bloquea en `requiresAdministrativeRegionId`. Alternativa:
  permitir crear regiones (con `409` por duplicado ya garantizado) pero nunca
  países.
- **R2 — Artistas sin unicidad real.** Sin restricción única, el batch no
  puede prometer cero duplicados ante carreras exactas. Los `materialize*`
  minimizan la ventana pero la tabla `artist` admite gemelos.
- **R3 — Geocodificación como efecto secundario.** Crear localidades llama a
  Nominatim (red externa, rate-limit singleton, alias persistidos). Un lote
  de 100 localidades nuevas = hasta 100 llamadas externas dentro del flujo;
  `prepareLocalities` ya geocodifica en preflight, así que el coste existe
  hagas o no el batch. Conviene cachear/reutilizar el `prepared` del
  `inspect` si ambos viajan juntos.
- **R4 — Venues genéricos invisibles.** Si el importador crea el venue
  genérico de una localidad, ese venue no aparece en listados (`isGeneric =
false` en `findAll`/`findMap`) pero sí existe y puede confundir al
  operador. Decidir si el batch crea genéricos o solo venues con nombre.
- **R5 — Divergencia entre endpoints individuales y batch.** `POST /artists`
  (sin dedup, sin lock) vs `materializeArtist` (con lock + reinspección);
  `POST /venues` (requiere `type`, coordenadas) vs `createImportVenue`
  (fija `concert_hall/active`). Si ambos caminos siguen vivos, documentar
  cuál es canónico para el importador y no "armonizarlos" por la vía rápida:
  cambiar los individuales alteraría contratos de gestión.
- **R6 — Ambigüedad artista/tour.** `ambiguous` exige intervención humana
  (elegir candidato o confirmar `tourId`); el batch nunca debe desempatar
  solo. El contrato lo refleja, pero el frontend debe impedir aprobar un
  `ambiguous` sin candidato elegido.

### Decisiones necesarias antes de implementar

- **D1**: ¿El batch crea también regiones administrativas (sí/no)? ¿Países
  (recomendado: no)?
- **D2**: ¿`@Auth(ValidRoles.riffvalley)` es suficiente, o se exige
  `superadmin` para materialización masiva? (Recomendado: `riffvalley`,
  coherente con todos los endpoints de creación.)
- **D3**: ¿Se aceptan duplicados residuales de artistas (conciliación
  posterior) o se añade una restricción única (migración con limpieza de
  gemelos previa)? (Recomendado: aceptar + conciliar; la migración con
  limpieza es proyecto propio.)
- **D4**: ¿Se reutiliza `catalog_import_row_receipts` con
  `operation = 'materialize-entity'` (requiere migración del CHECK) o recibo
  en memoria/cliente? (Recomendado: reutilizar tabla; es el único mecanismo
  probado de replay.)
- **D5**: ¿El batch crea venues genéricos bajo demanda o solo venues con
  nombre explícito? (Recomendado: solo con nombre; el genérico lo crea el
  flujo de eventos al persistir.)
- **D6**: ¿Lote máximo 100/grupo como el resto de batches, o menor por el
  coste de geocodificación? (Recomendado: 100/grupo, con preflight de
  geocodificación reutilizado del `inspect`.)

## 10. Implementación BACK-10b (2026-12-30)

Endpoint implementado sin modificar endpoints, DTOs ni entidades existentes;
solo se amplió la unión `ImportReceiptOperation` con `'materialize-entity'`
(sin migración: la columna `operation` no tiene CHECK de valores,
`src/migrations/1792130000000-ScopeImportReceiptsByOperation.ts`).

### 10.1 Archivos

- `src/imports/dto/materialize-batch.dto.ts` — `MaterializeBatchDto`
  (`batchId` + cuatro colecciones opcionales de hasta 100 ítems, cada ítem con
  `key: UUID` estable). Sin `countryId` en artistas (la primitiva reutilizada
  no lo persiste) y sin `venueId`/`localityId` explícitos de asociación: la
  asociación a existentes se resuelve por coincidencia normalizada.
- `src/imports/dto/materialize-batch-result.ts` — `MaterializeEntityResult`
  (`key`, `status`, `entity {id,name} | null`, `code?`, `message?`,
  `candidates?`, `replayed?`) y `MaterializeBatchResponse` con `summary`.
- `src/imports/materialize-batch.service.ts` — `MaterializeBatchService`,
  orquestador. Reutiliza `prepareLocalities` + `materializeLocality /
materializeVenue / materializeArtist / materializeTour` y
  `ImportRowReceiptsService.execute` con `operation = 'materialize-entity'`.
- `src/imports/imports.controller.ts` — `POST /api/imports/materialize-batch`
  con `@Auth(ValidRoles.riffvalley)` y `editorId = user.id`.
- `src/imports/imports.module.ts` — suma `CatalogImportModule` (resolutores)
  e `ImportRowReceiptsModule` (recibos); `ArtistsModule` sigue sin exportar el
  servicio de escritura y no hizo falta: la creación de artistas usa
  `materializeArtist` vía `DataSource`.
- Tests: `src/imports/__tests__/materialize-batch.dto.spec.ts`,
  `materialize-batch.service.spec.ts`,
  `materialize-batch.postgres.integration.spec.ts` (gateado por
  `BACK10B_PG_INTEGRATION=1`, patrón de esquema aislado); `imports.controller.spec.ts`
  ampliado (metadata de ruta + delegación con `user.id`).

### 10.2 Decisiones cerradas aplicadas

- D1: no se crean países ni regiones (ni siquiera se aceptan en el DTO salvo
  como referencias `countryId`/`administrativeRegionId` de localidades).
- D2: `@Auth(ValidRoles.riffvalley)`; `inspect-batch` y resolutores intactos.
- D3: sin restricción única de artistas; ante varios candidatos se devuelve
  `ambiguous` con `candidates` y no se crea nada.
- D4: recibos reutilizados con `operation = 'materialize-entity'`; sin
  migración y sin cambios en `ImportRowReceiptsService`.
- D5: nunca se crean venues genéricos (nombre vacío → `invalid`
  `VENUE_NAME_INVALID` antes de tocar recibos o resolutores).
- D6: tope 100/grupo, coherente con todos los batches vigentes.
- Aparte: artistas sin `countryId` en el contrato (se documenta como
  limitación); replay exacto conserva `status` original y añade
  `replayed: true` (distingue "ya materializada en un reintento" sin
  falsificar el resultado).

### 10.3 Estados y códigos reales

Estados por ítem: `created | existing | ambiguous | invalid | conflict |
failed`, más bandera `replayed: true` cuando el resultado viene del recibo.
Códigos: `MATERIALIZE_KEY_DUPLICATE_IN_BATCH` (invalid),
`MATERIALIZE_PREFLIGHT_FAILED` (failed),
`MATERIALIZE_PERSISTENCE_FAILED` (failed, recuperable),
`MATERIALIZE_RECEIPT_INVALID` (failed),
`VENUE_LOCALITY_REFERENCE_INVALID` / `VENUE_LOCALITY_KEY_NOT_FOUND`
(invalid), `VENUE_LOCALITY_DEPENDENCY_FAILED` (failed, dependencia),
`VENUE_NAME_INVALID` (invalid), `IMPORT_IDEMPOTENCY_CONFLICT` (conflict,
misma key con distinto contenido), `IMPORT_OPERATION_IN_PROGRESS`
(conflict, reintentar igual), más los códigos propios de cada resolutor
(`LOCALITY_*`, `ARTIST_AMBIGUOUS`, `TOUR_CONFIRMATION_REQUIRED/STALE`,
etc.). `summary` cuenta `total/created/existing/replayed/ambiguous/invalid/
conflict/failed` (`replayed` no duplica el estado original).

### 10.4 Garantías verificadas y pendientes

- Verificado con unitarios (38 tests en `src/imports/__tests__/`, todos en
  verde): orden localidades → venues, dependencias por `localityKey`,
  ambigüedad sin autocreación, confirmación de tours, claves duplicadas,
  replay con mismo UUID, conflicto por contenido distinto, fallos parciales
  con supervivencia de éxitos, concurrencia lógica y límites del DTO.
- El spec PG (`materialize-batch.postgres.integration.spec.ts`, 8 casos:
  creación real por transacción, asociación existente, replay, conflicto,
  concurrencia real con advisory locks, fallo parcial con FK, ambigüedad sin
  inserción, ausencia de países/regiones/genéricos) queda en `skip` en este
  entorno: no hay PostgreSQL accesible (sin Docker, sin binarios de servidor)
  y la infraestructura de integración no está levantada. Pendiente de
  ejecución con `BACK10B_PG_INTEGRATION=1` contra el target Docker.
- Limitación conocida: sin restricción única en `artist`, dos transacciones
  simultáneas con el mismo nombre nuevo pueden crear dos filas (ventana
  mínima por advisory lock, sin garantía global). El contrato lo reconoce:
  nunca promete unicidad de artistas.
