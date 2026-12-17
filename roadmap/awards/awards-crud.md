# Riff Valley Awards — Auditoría y diseño backend

**Estado AWD-B01: COMPLETADA.**
**Estado AWD-B02: COMPLETADA.**
**Estado AWD-B03: COMPLETADA.**
**Estado AWD-B04: EN REVISIÓN.**

**Repositorio:** `riffvalley-app-back`

**Referencia auditada:** rama `docs/awd-b01-ranking-groups`, en `f9439bc` y alineada con `origin/main` al inicio de la auditoría.
**Alcance de AWD-B01:** auditoría estática y diseño documental. No se crean entidades, migraciones, servicios, endpoints, frontend ni plugin WordPress.

## 1. Estado inicial y conservación de cambios

El checkout estaba en `docs/awd-b01-ranking-groups`, cuyo HEAD era el mismo commit que `origin/main` (`f9439bc`). No se actualizaron referencias remotas. El árbol no tenía cambios rastreados; ya existían estos elementos sin seguimiento y se conservaron intactos:

- `roadmap/tops/tops-wordpress.md`
- `wordpress-plugin/riffvalley-spotify.zip`
- `wordpress-plugin/riffvalley-spotify/`
- `wordpress-plugin/riffvalley-tops.zip`
- `wordpress-plugin/riffvalley-tops/`

El estado inicial constaba de una rama documental de iniciativa y archivos locales ajenos a Awards. No se cambiaron de rama ni se modificaron esos artefactos.

## 2. Resumen del diseño

Awards es una herramienta editorial: los administradores mantienen un catálogo permanente de géneros premio, crean ediciones anuales y guardan una lista completa, ordenada y manual de hasta diez discos. La publicación se controla por edición. No hay relación con los géneros musicales, votos, puntuaciones, cálculos, snapshots ni copia de datos del catálogo.

Se propone un módulo NestJS autónomo en `src/editorial/awards/`, con tres entidades y una tabla de relación con posición. La API administrativa queda protegida con el rol mínimo existente `riffvalley`; la API pública devuelve proyecciones explícitas y solo ediciones publicadas. El guardado del array completo de discos reemplaza sus filas dentro de una transacción y serializa ediciones concurrentes bloqueando la fila de edición.

## 3. Patrones reutilizables y archivos auditados

### Tops

- `src/editorial/tops/tops.module.ts`: módulo editorial autónomo con entidades registradas mediante `TypeOrmModule.forFeature` y `AuthorizationModule`.
- `src/editorial/tops/tops.controller.ts`: rutas administrativas protegidas, `ParseUUIDPipe`, errores HTTP de Nest y rutas públicas declaradas antes de rutas con `:id`.
- `src/editorial/tops/tops.service.ts`: comprobación de referencias, acceso mediante repositorios, selección explícita de columnas y mapeo a vistas administrativas/públicas. Su ciclo de portada R2 no aplica a Awards.
- `src/editorial/tops/entities/top.entity.ts`: UUID, relaciones TypeORM no eager, claves foráneas con nombres explícitos, timestamps y nulabilidad indicada en la entidad.
- `src/editorial/tops/dto/`: `class-validator`, normalización con `class-transformer` y DTOs separados para creación, edición y consulta.
- `src/editorial/tops/__tests__/`: specs junto al módulo bajo `__tests__/`, incluidos autorización HTTP con guards/JWT reales, comportamiento, contrato público, y pruebas PostgreSQL aisladas.
- `src/migrations/1797224206234-CreateTops.ts` y `src/migrations/__tests__/`: migración SQL explícita, reversible y con FKs nombradas.
- `roadmap/tops/tops-crud.md`: referencia reciente para secuenciar auditoría, persistencia, CRUD y API pública, y registrar decisiones/contratos.

El modelo de Tops es un registro por disco y fecha, no una lista por edición; no se reutilizarán sus tablas ni sus reglas de publicación.

### Catálogo de discos y proyecciones

- `src/catalog/discs/entities/disc.entity.ts`: `Disc` contiene `id`, `name`, `image`, `link` y la relación `artist`; la relación a `Artist` y varias colecciones sociales están marcadas eager.
- `src/catalog/artists/entities/artist.entity.ts`: `Artist` tiene `id`, `name` y una relación opcional a un único `Country`.
- `src/catalog/countries/entities/country.entity.ts`: `Country` expone `id`, `name` e `isoCode`.
- `src/catalog/discs/discs.controller.ts`: selector autenticado existente en `GET /api/discs/list/options` (búsqueda/página del catálogo) y búsqueda `GET /api/discs/list/suggestions`; deben revisarse desde el frontend para confirmar cuál se adapta al selector remoto de Premios. `GET /api/discs/options` también es autenticado, pero es una ruta de opciones/filtros, no la selección de una edición.
- `src/catalog/discs/list/disc-list.service.ts`, `src/catalog/discs/list/dto/disc-list-contracts.dto.ts` y `src/catalog/discs/catalog/disc-catalog.service.ts`: implementación de consulta/listado y filtros del selector de catálogo.
- `src/catalog/discs/calendar/helpers/map-calendar-disc-groups.ts`: el mapa público del calendario ilustra una proyección explícita con id, nombre, portada, link, artista y país; no debe copiarse su forma agrupada por fecha.
- `src/catalog/artists/helpers/map-disc-projection.ts`: ejemplo de proyección pública tipada de atributos del disco.
- `src/catalog/discs/catalog/disc-catalog.service.ts::findOne`: el detalle actual obtiene género, artista/país y relaciones de favoritos, pendientes y comentarios; Awards no debe llamar a esta ruta/servicio para formar su payload público.

### Infraestructura, permisos y pruebas

- `src/main.ts`: prefijo global `/api` y `ValidationPipe` con `whitelist`, `forbidNonWhitelisted` y `transform`.
- `src/identity/auth/decorators/auth.decorator.ts`, `src/identity/authorization/interfaces/valid-roles.ts` y `src/identity/authorization/guards/user-role/user-role.guard.ts`: autenticación y jerarquía existentes. `@Auth(ValidRoles.riffvalley)` permite el rol `riffvalley` y los roles superiores que superan ese mínimo; colaboradores y usuarios no quedan habilitados por este mínimo.
- `src/app.module.ts`: registro de los módulos editoriales, incluido Tops; Awards se incorpora aquí en AWD-B02.
- `src/config/typeorm-options.ts`: PostgreSQL, `autoLoadEntities`, `synchronize: false` y `migrationsRun: false`.
- `scripts/db-migrations.js`, `package.json` (`migration:generate`, `migration:run`, `migration:revert`, `db:status`, `db:check`, `db:migrate`): las migraciones se revisan/aplican mediante el flujo explícito del repo; la aplicación no sincroniza ni ejecuta migraciones al arrancar.
- `src/editorial/national-releases/national-releases.service.ts` y `src/editorial/videos/videos.service.ts`: existen patrones transaccionales con `repo.manager.transaction`; para Awards basta el manager transaccional de TypeORM, sin una abstracción común nueva.
- Convención obligatoria: specs en `__tests__/` del módulo o carpeta más cercana; raíz del módulo limitada a `*.controller.ts`, `*.module.ts`, `*.service.ts`; entidades y DTOs en subcarpetas coherentes.

## 4. Modelo de datos propuesto

Nombres de tablas/campos en PostgreSQL seguirán la convención camelCase existente para columnas de dominio y tablas snake_case con nombres explícitos. Las tres entidades serán:

### `AwardGenre` — tabla `award_genres`

| Columna | Tipo PostgreSQL | Nulable | Default / uso |
|---|---|---:|---|
| `id` | `uuid` | No | PK; UUID generado por TypeORM/`uuid_generate_v4()` siguiendo Tops. |
| `title` | `text` | No | Nombre permanente del premio; DTO trim y no vacío. |
| `description` | `text` | No | `DEFAULT ''`; contrato string estable, puede estar vacío. |
| `createdAt` | `timestamptz` | No | `DEFAULT now()` / `CreateDateColumn`, siguiendo el registro editorial. |
| `updatedAt` | `timestamptz` | No | `DEFAULT now()` / `UpdateDateColumn`. |

No se declara clave ni relación a `Genre` musical.

### `AwardGenreEdition` — tabla `award_genre_editions`

| Columna | Tipo PostgreSQL | Nulable | Default / uso |
|---|---|---:|---|
| `id` | `uuid` | No | PK UUID. |
| `awardGenreId` | `uuid` | No | FK obligatoria a `award_genres.id`. |
| `year` | `integer` | No | Año de calendario editorial, con rango `1..9999`; no se deriva de fecha ni zona horaria. |
| `isPublished` | `boolean` | No | `DEFAULT false`; borrador al crear. |
| `createdAt` | `timestamptz` | No | `DEFAULT now()`. |
| `updatedAt` | `timestamptz` | No | `DEFAULT now()`. |

Un género puede tener cero o más ediciones; no se exige que distintos premios compartan años.

### `AwardGenreEditionDisc` — tabla `award_genre_edition_discs`

| Columna | Tipo PostgreSQL | Nulable | Default / uso |
|---|---|---:|---|
| `id` | `uuid` | No | PK UUID. |
| `editionId` | `uuid` | No | FK obligatoria a `award_genre_editions.id`. |
| `discId` | `uuid` | No | FK obligatoria a `disc.id`. |
| `position` | `integer` | No | Posición editorial, numerada desde 1 y consecutiva al persistir. |

No se duplican nombre, imagen, artista, país ni enlace del disco. No hacen falta timestamps para la fila de orden en esta fase; `updatedAt` de la edición reflejará su modificación.

## 5. Integridad referencial, restricciones e índices

- `PK_award_genres`, `PK_award_genre_editions` y `PK_award_genre_edition_discs` sobre los UUID.
- `UNIQUE ("awardGenreId", "year")` en ediciones: `UQ_award_genre_editions_genre_year`.
- `UNIQUE ("editionId", "discId")` en discos de edición: `UQ_award_genre_edition_discs_edition_disc`.
- `UNIQUE ("editionId", "position")` en discos de edición: `UQ_award_genre_edition_discs_edition_position`.
- `CHECK ("year" BETWEEN 1 AND 9999)` y `CHECK ("position" BETWEEN 1 AND 10)`. El límite de 10 también se valida en servicio al reemplazar la lista. La consecutividad no es expresable con un CHECK por fila; se garantiza escribiendo la lista completa como posiciones `1..N` en una única transacción.
- FK `award_genre_editions.awardGenreId → award_genres.id`: `ON DELETE CASCADE`, ya que la edición es contenido subordinado del premio. `ON UPDATE NO ACTION`.
- FK `award_genre_edition_discs.editionId → award_genre_editions.id`: `ON DELETE CASCADE`, ya que las filas ordenadas pertenecen a la edición. `ON UPDATE NO ACTION`.
- FK `award_genre_edition_discs.discId → disc.id`: `ON DELETE NO ACTION ON UPDATE NO ACTION`; una edición seleccionada bloquea el borrado directo del disco. El editor deberá retirar primero el disco de todas las ediciones.
- Los índices únicos cubren las búsquedas por `awardGenreId/year` y por `editionId` ordenada. No se propone índice adicional en AWD-B01; validar con consultas reales/EXPLAIN si el volumen posterior lo justifica. La posible necesidad de índice en `discId` se evaluará con el volumen y comportamiento de borrado reales.
- Los borradores pueden contener de cero a diez discos. Para publicar se requerirán exactamente diez discos y una edición publicada debe conservarlos en toda modificación posterior. Para reducir la cantidad, primero debe retirarse de publicación. Estas reglas dependen de `isPublished` y se validarán en AWD-B03 en la capa de servicio y sus operaciones transaccionales; esta migración no añade triggers ni constraints adicionales.

## 6. API administrativa propuesta

Todas las rutas administrativas requieren JWT y `@Auth(ValidRoles.riffvalley)`, siguiendo Tops. El prefijo `/api` se añade globalmente. Se recomienda `404` para recursos inexistentes, `400` para DTO inválido y `409` para duplicidad de año o referencia protegida, manteniendo las excepciones Nest usadas por el proyecto.

| Método y ruta | Propósito |
|---|---|
| `GET /api/award-genres` | Listar géneros premio para Gestión; opción sencilla de devolver cada género con el resumen `editions: [{id, year, isPublished}]`, ordenado por año descendente. |
| `POST /api/award-genres` | Crear género premio (`title`, `description`). |
| `GET /api/award-genres/:id` | Consultar un género premio con resumen de ediciones. |
| `PATCH /api/award-genres/:id` | Editar título y descripción compartidos. |
| `DELETE /api/award-genres/:id` | Eliminar género y sus ediciones/selecciones subordinadas mediante las cascadas declaradas. Rechazar/bloquear en frontend si el premio se está usando; no hay snapshots. |
| `GET /api/award-genres/:id/editions` | Consultar ediciones de un género, incluyendo borradores, por año descendente. |
| `POST /api/award-genres/:id/editions` | Crear edición con `year`; crear siempre con `isPublished: false`. |
| `GET /api/award-genres/:id/editions/:editionId` | Leer edición y su selección ordenada para Gestión. Validar que la edición pertenece al género de la ruta. |
| `PATCH /api/award-genres/:id/editions/:editionId` | Editar datos de edición permitidos; publicar/retirar puede expresarse también como `isPublished` booleano validado. |
| `PUT /api/award-genres/:id/editions/:editionId/discs` | Reemplazar selección completa con `{ "discIds": ["uuid-1", "uuid-2"] }`; orden del array es la posición. Array vacío permite limpiar; hasta 10 IDs, todos UUID y sin duplicados. |
| `DELETE /api/award-genres/:id/editions/:editionId` | Eliminar una edición y sus filas ordenadas. |

`PATCH` de edición con `{ "isPublished": true/false }` cubre publicar y retirar sin endpoints gemelos. Validar pertenencia premio-edición en todos los recursos anidados para evitar operaciones cruzadas. Para `PUT discs`, comprobar existencia de cada disco y devolver error de validación si hay ID inexistente; no filtrar silenciosamente IDs no encontrados. No permitir edición de discos desde Awards.

La respuesta administrativa de la lista debe ser una proyección acotada del disco —por ejemplo `id`, `name`, `image`, `link`, `artist: {id, name, country: {id, name, isoCode} | null}`, `position`— sin `favorites`, `comments`, `pendings`, votos, usuarios ni entidades TypeORM completas.

## 7. API pública propuesta

Las dos rutas solicitadas encajan con la convención de Tops de colocar `public` como ruta estática bajo el recurso. Declararlas antes de rutas dinámicas `:id`. No poner `@Auth()` en estas lecturas.

### `GET /api/award-genres/public`

Devuelve solo géneros con al menos una edición publicada. Contrato sugerido:

```json
[
  {
    "id": "uuid",
    "title": "Riff Valley Award",
    "description": "Descripción",
    "years": [2026, 2024]
  }
]
```

Cada año aparece una vez, descendente. No devolver borradores ni géneros vacíos. Ordenar premios por `title ASC, id ASC` para estabilidad (orden no especificado por producto).

### `GET /api/award-genres/public/:id?year=2026`

Se recomienda que `year` sea obligatorio y validado como entero calendario `1..9999`; el endpoint de listado ya anuncia años disponibles y el cliente WordPress elegirá uno. Un `year` inválido produce 400. Un género inexistente, edición inexistente o edición no publicada debe producir el mismo `404` genérico para no revelar borradores.

Contrato sugerido:

```json
{
  "id": "uuid",
  "title": "Riff Valley Award",
  "description": "Descripción",
  "year": 2026,
  "discs": [
    {
      "id": "disc-uuid",
      "position": 1,
      "name": "Disco",
      "image": "https://…",
      "link": "https://…",
      "artist": {
        "id": "artist-uuid",
        "name": "Artista",
        "country": { "id": "country-uuid", "name": "País", "isoCode": "ES" }
      }
    }
  ]
}
```

El país es una relación única y opcional en el modelo actual de `Artist`, no una lista. Puede ser `null`; `isoCode` también puede ser `null`. `image` puede ser `null`; la proyección no inventará una portada alternativa. `Disc.link` es el enlace existente del catálogo (puede ser externo). `id` de disco es identificador estable, pero no se identificó un contrato backend confirmado de URL canónica de ficha web para el disco; no derivar ni fabricar una ruta interna. Para evitar relaciones eager no deseadas, ejecutar una consulta/proyección explícita que seleccione disco, artista y país con posición, y mapear a DTO público.

## 8. Guardado y reordenación transaccional

`PUT .../discs` representa la lista completa y hace una sola petición desde el panel, evitando una petición por cada movimiento:

1. Validar DTO: array presente, como máximo 10, UUIDs válidos y sin IDs repetidos. Permitir `[]` para quitar todos.
2. Abrir `Repository.manager.transaction` y usar exclusivamente el `EntityManager` recibido dentro del callback.
3. Buscar/validar la edición y bloquear su fila con `pessimistic_write` (`SELECT … FOR UPDATE`). Así, dos reemplazos simultáneos de la misma edición se serializan; el último que obtiene el lock persiste su array completo.
4. Verificar que todos los `discIds` existen dentro del mismo contexto transaccional; comparar cantidad de encontrados y solicitados.
5. Eliminar las filas actuales para esa edición e insertar las nuevas con `position = index + 1`; completar la transacción solo tras guardar todas.
6. Ante cualquier fallo, rollback restaura íntegramente la selección anterior; lectores públicos solo verán el estado antes o después del commit.

El borrado+inserción evita conflictos transitorios al permutar valores sujetos a `UNIQUE(editionId, position)`, incluso con índices únicos no diferibles. No intentar actualizar posiciones una a una: un swap puede chocar con la unicidad antes de terminar. La eliminación/reinserción es sencilla y está acotada a diez filas. Las filas de relación no tienen consumidores externos documentados que necesiten conservar su `id`.

El `UNIQUE(editionId, discId)` sigue siendo protección de base ante duplicados concurrentes o escrituras fuera del servicio. No usar `ON CONFLICT DO NOTHING`, pues se perdería la señal de entrada inválida.

## 9. Hallazgos de contrato y riesgos

### Proyección de discos y carga eager

**Current behavior:** `Disc` marca como eager artista, género y colecciones como favoritos, pendientes y comentarios. El detalle `GET /api/discs/:id` carga además artista/país, género y relaciones con usuarios. El calendario público ya tiene una proyección limitada de disco/artista/país.

**Problem:** devolver una entidad Disc directamente desde una relación de Awards podría filtrar datos sociales/personales, inflar el payload y cargar colecciones que WordPress no necesita.

**Impact:** backend-only.

**Options:** exponer entidades completas; reutilizar el mapa público del calendario; definir una consulta/proyección propia mínima para Awards.

**Recommendation:** consulta y DTO propios de Awards para seleccionar `Disc.id/name/image/link`, artista y país e incluir posición; no reutilizar `findOne` ni devolver la entidad TypeORM.

**Blocks the current task:** No; es una decisión de diseño para AWD-B02.

### URL de ficha pública

**Current behavior:** existe `Disc.link`, que representa el enlace almacenado en el catálogo, y `GET /api/discs/:id` es un endpoint de detalle que devuelve la entidad amplia. No se confirmó una propiedad/ruta canónica de ficha pública apta para WordPress.

**Problem:** `link` puede ser externo y no equivale necesariamente a la página de Riff Valley.

**Impact:** backend + WordPress solo si el plugin necesita enlazar a una ficha propia.

**Options:** usar solo `id` y `link` existentes; acordar URL canónica con el propietario del frontend; coordinar en otro alcance la creación de una ruta/campo.

**Recommendation:** exponer el `id` y el `link` existente claramente documentado, sin inventar URL ni ampliar este contrato hasta confirmar un consumidor que la necesite.

**Blocks the current task:** No.

### Selector de discos

**Current behavior:** existe búsqueda/paginación autenticada en `GET /api/discs/list/options` y `GET /api/discs/list/suggestions`; Tops demuestra que un módulo editorial puede validar `discId` en backend.

**Problem:** la auditoría backend no determina cuál endpoint utiliza hoy el selector remoto del panel de Gestión.

**Impact:** backend + frontend para elegir integración; no cambia el modelo Awards.

**Options:** reutilizar el selector y su endpoint después de confirmar el contrato frontend; crear una ruta nueva solo si falta una capacidad concreta.

**Recommendation:** validar el cliente en AWD-F01 y reutilizar el selector existente; ninguna nueva búsqueda de discos en AWD-B02.

**Blocks the current task:** No.

### Decisiones aprobadas para AWD-B02

1. Los borradores admiten entre cero y diez discos. Una edición publicada debe contener exactamente diez y conservarlos en cualquier modificación posterior; para reducir la cantidad primero debe retirarse de publicación. Sustitución y reordenación son válidas si se mantienen diez. Estas validaciones se implementan en AWD-B03 mediante lógica de negocio y operaciones transaccionales, sin triggers ni constraints de estado.
2. `description` será `text NOT NULL DEFAULT ''`.
3. El año será obligatorio en el endpoint público de detalle; si falta o no es válido, se devolverá 400.
4. Se acepta el borrado en cascada de géneros premio y ediciones. No habrá archivado ni históricos adicionales.
5. Se reutilizará el país único existente en la relación de `Artist`.
6. La caché se gestionará posteriormente desde WordPress; no se añade caché backend.

## 10. AWD-B03 — Gestión editorial administrativa

AWD-B03 implementa el CRUD administrativo sobre las entidades y la migración creadas en AWD-B02. Todas las rutas de esta sección requieren JWT y `@Auth(ValidRoles.riffvalley)`; la jerarquía existente también autoriza `superadmin`, y rechaza `user` y `collaborator`. El prefijo `/api` procede de la configuración global.

### Contratos definitivos

| Método y ruta | Entrada | Respuesta |
|---|---|---|
| `GET /api/award-genres` | — | Array de `{ id, title, description, editions }`; cada edición contiene `{ id, year, isPublished, discCount }`. |
| `POST /api/award-genres` | `{ title, description }` | Género creado con la misma proyección de detalle que GET. |
| `GET /api/award-genres/:id` | UUID de género | Género con sus ediciones resumidas. |
| `PATCH /api/award-genres/:id` | `{ title?, description? }` | Género actualizado. Los cambios de título y descripción se comparten entre todas sus ediciones. |
| `DELETE /api/award-genres/:id` | UUID de género | `204`; elimina en cascada ediciones y selecciones, sin eliminar discos. |
| `GET /api/award-genres/:id/editions` | UUID de género | Array de resúmenes de edición, año descendente. |
| `POST /api/award-genres/:id/editions` | `{ year }` | Edición borrador con selección vacía. |
| `GET /api/award-genres/:id/editions/:editionId` | UUID de género y edición | `{ id, awardGenreId, year, isPublished, createdAt, updatedAt, discs }`. |
| `PATCH /api/award-genres/:id/editions/:editionId` | `{ year?, isPublished? }` | Edición actualizada con su selección. Publicar y retirar se realizan con `isPublished`. |
| `PUT /api/award-genres/:id/editions/:editionId/discs` | `{ discIds: string[] }` | Edición con la selección completa persistida en el orden recibido. `[]` limpia un borrador. |
| `DELETE /api/award-genres/:id/editions/:editionId` | UUID de género y edición | `204`; elimina edición y filas de selección, sin eliminar discos. |

Cada elemento de `discs` es una proyección acotada `{ id, name, image, link, position, artist }`. `artist` contiene `{ id, name, country }` o es `null`; `country` contiene `{ id, name, isoCode }` o es `null`. `image`, `link` e `isoCode` respetan la nulabilidad del catálogo. No se devuelven entidades `Disc`, género musical, votos ni relaciones sociales.

`title` se recorta y debe quedar no vacío. `description` es obligatoria al crear, siempre string y admite `""`; en PATCH es opcional. El año es entero entre 1 y 9999. Se permiten hasta diez UUIDs de disco, sin duplicados; todos deben existir. Un año repetido en el mismo género devuelve `409`; identificadores inexistentes o edición ajena a la ruta devuelven `404`; entradas inválidas y reglas de publicación incumplidas devuelven `400`. Los errores de unicidad conocidos se traducen sin exponer mensajes de PostgreSQL.

### Consistencia de selección y publicación

`PUT .../discs` y `PATCH .../editions/:editionId` usan una transacción y bloquean la fila de edición con `pessimistic_write`. Las consultas y escrituras de reemplazo usan el `EntityManager` transaccional: valida la pertenencia, comprueba los discos, elimina la selección previa, inserta el array completo con posiciones `1..N` y actualiza `updatedAt`. Si algo falla, PostgreSQL revierte toda la operación. La publicación toma el mismo bloqueo y requiere exactamente diez discos; una edición publicada solo admite reemplazos con diez discos. Para reducir la selección hay que retirarla de publicación primero. No se modifican posiciones fila por fila.

Los listados resumen se obtienen mediante consultas agrupadas, sin N+1. El detalle carga solo las columnas de disco, artista y país necesarias, evitando las relaciones eager sociales de `Disc`.

### Verificación de AWD-B03

- Las dos suites PostgreSQL pendientes pasaron: 9 tests en total entre `awards.postgres.integration.spec.ts` y `create-award-genres.postgres.integration.spec.ts`. Se comprobaron rollback con selección anterior intacta, orden y posiciones consecutivas, reemplazo de diez elementos, unicidad por género/año, cascada sin borrar discos, restricciones referenciales y publicación con selección completa.
- Las pruebas de carreras usan transacciones del servicio concurrentes mientras una tercera transacción mantiene bloqueada la edición. Consultan `pg_stat_activity` y verifican dos PIDs de PostgreSQL distintos esperando el mismo lock antes de liberarlo; luego comprueban en la base que quedó persistida una lista completa, válida y consecutiva. Esto se aplica tanto a dos reemplazos simultáneos como a publicación concurrente con reemplazo. El resultado publicado conserva exactamente diez discos; si la publicación obtiene primero el lock con nueve, responde `400` y el reemplazo deja el borrador con diez.
- Antes de DDL, migración y truncados, ambas suites consultan `current_database()`, `current_user` y `pg_is_in_recovery()`. La ejecución usó PostgreSQL 17 efímero en `127.0.0.1:55432`, con `awards_b02_test` y `awards_b03_test`, usuario exclusivo de pruebas y sin volumen persistente. Se confirmó la identidad de ambas bases en un primario antes de ejecutar Jest.
- Al finalizar se comprobó que no quedaran esquemas `awards_b02_*` ni `awards_b03_*`, y se detuvo el contenedor `--rm`; el contenedor y sus bases temporales se eliminaron.
- Las suites focalizadas de servicio, HTTP, entidades, composición del módulo y migración previamente ejecutadas también pasaron (11 tests). El HTTP cubre todas las rutas con la matriz de roles y valida entradas inválidas, propiedades adicionales, UUID, duplicados y títulos vacíos.
- El test HTTP comprueba todas las rutas con la matriz de roles y valida entradas inválidas, propiedades adicionales, UUID, duplicados y títulos vacíos.
- Typecheck independiente, ESLint focalizado, structural gate, type-safety gate y `git diff --check` ejecutados. Los gates informaron cero infracciones nuevas; el structural gate conservó 9 hallazgos preexistentes y el type-safety gate 5 del baseline.
- El checkout dispone de Node `26.13.0` y pnpm `12.19.0`; el shim de pnpm no puede abrir su lock de store de solo lectura y avisa que no coincide con la versión fijada. Para estas comprobaciones se usaron `./node_modules/.bin/jest`, `./node_modules/.bin/tsc`, `./node_modules/.bin/eslint`, `./node_modules/.bin/prettier` y `node scripts/{structural-quality-gate,type-safety-quality-gate}.js`, sin modificar dependencias, lockfiles ni configuración global.

### Conservación del checkout

AWD-B03 se trabajó en `feat/awards-management`, basada en `origin/main` en `f9439bc`. La implementación local de AWD-B02 se conservó. Los cinco artefactos ajenos a Awards identificados en AWD-B01 (`roadmap/tops/tops-wordpress.md` y los cuatro archivos/directorios del plugin Spotify/Tops) permanecen sin cambios. No se modificaron plugins WordPress ni se creó una migración nueva.

**AWD-B03 continúa EN REVISIÓN hasta que se acepten estos resultados. AWD-B04 permanece PENDIENTE y no se inició.**

## 10. Roadmap actualizado

### AWD-B01 — Auditoría y diseño

- **Estado: COMPLETADA (aprobada el 2026-12-17).**
- **Alcance:** auditoría estática de Tops, catálogo, permisos, DTOs, proyecciones, migraciones, transacciones y pruebas; definir modelo, contratos y dependencias.
- **Entregable:** este documento.
- **Decisiones de cierre:** exactamente diez discos en edición publicada, 0–10 en borrador, descripción no nula vacía por defecto, año obligatorio, cascadas, país único y caché en WordPress.

### AWD-B02 — Persistencia y módulo

- **Estado: COMPLETADA.**
- **Alcance aprobado:** tres entidades, módulo `src/editorial/awards/`, registro en `AppModule`, una migración reversible y restricciones/FKs descritas aquí. Sin CRUD ni API pública.
- **Pruebas previstas:** metadatos de entidades y relaciones, restricciones únicas/check, módulo/inyección y migración reversible; integración PostgreSQL aislada para inserción, defaults, años, FK, cascadas, protección de discos, rollback y reaplicación. No ejecutar migración en base compartida.

### AWD-B03 — Gestión editorial

- **Estado: COMPLETADA.**
- **Alcance:** endpoints protegidos de género/edición, DTOs y reemplazo transaccional de lista completa; autorización real con matriz de roles y pruebas de HTTP/servicio.
- **Dependencia:** AWD-B02 aprobada y completada; confirmar decisiones abiertas pertinentes.

### AWD-B04 — Lectura pública para WordPress

- **Estado: EN REVISIÓN.**
- **Alcance implementado:** `GET /api/award-genres/public` y `GET /api/award-genres/public/:id?year=2026`, sin autenticación. No añade otros endpoints, caché ni paginación.
- **Listado definitivo:** array ordenado por `title ASC, id ASC`; cada elemento contiene únicamente `{ id, title, description, years }`. Solo incluye géneros con ediciones publicadas y agrega años distintos en orden descendente. Si no hay ediciones publicadas, devuelve `[]`.
- **Detalle definitivo:** `{ id, title, description, year, discs }`; cada disco contiene `{ id, position, name, image, link, artist }`, con `artist: { id, name, country } | null` y `country: { id, name, isoCode } | null`. Imagen, enlace y código ISO preservan nulabilidad. No se inventa una URL de ficha pública.
- **Validación y errores:** `id` usa `ParseUUIDPipe`; `year` es obligatorio y solo acepta dígitos que formen un entero entre 1 y 9999. UUID/año inválidos responden `400`. Género inexistente, edición inexistente o borrador responden el mismo `404` genérico.
- **Consulta y seguridad:** el listado agrega años publicados con una única consulta y proyección explícita. El detalle obtiene género, edición publicada, discos ordenados, artista y país mediante una única sentencia SQL con columnas seleccionadas explícitamente. No carga entidades ni relaciones sociales/eager; no devuelve IDs de edición, filas de relación, timestamps ni metadatos administrativos. La lectura no adquiere bloqueos.
- **Consistencia:** publicación y selección se evalúan en la misma sentencia PostgreSQL, por lo que la lectura ve un snapshot consistente frente a una sustitución concurrente. Se exigen diez filas con posiciones y discos válidos; si una edición publicada presenta una inconsistencia persistida, responde `500` visible en vez de devolver una selección parcial o repararla.
- **Verificación:** suites focalizadas de Awards y migración: 26/26 pruebas en 7 suites aprobadas. Integraciones PostgreSQL B02/B03/B04: 13/13 pruebas aprobadas en las bases temporales verificadas. Typecheck: 0 errores. ESLint focalizado: 0 diagnósticos tras corregir formato. Structural gate: 0 nuevos (9 hallazgos preexistentes del baseline). Type-safety gate: 0 nuevos (5 hallazgos preexistentes del baseline). `git diff --check`: limpio.
- **Entorno y limpieza:** PostgreSQL 17 temporal enlazado solo a `127.0.0.1:55432`, con `awards_b02_test` y `awards_b03_test`, usuario exclusivo y comprobación de base/usuario/primario antes de la ejecución. Las suites eliminaron sus esquemas aleatorios. Contenedor eliminado al completar las verificaciones. Se usaron binarios locales porque el entorno dispone de Node 26.13.0 y no incluye pnpm ejecutable en `node_modules/.bin`; no se cambiaron dependencias, lockfiles ni configuración global.

### AWD-F01 — Gestión frontend

- **Estado: CONTEXTO FUTURO; fuera de este repositorio/alcance de AWD-B01.**
- **Flujo:** Gestión → Premios → Género premio → Ediciones → selección y orden manual.
- **Dependencia:** contratos administrativos implementados y selector remoto existente confirmado.

### AWD-W01 — Plugin WordPress

- **Estado: CONTEXTO FUTURO; fuera de este repositorio/alcance de AWD-B01.**
- **Alcance previsto:** consumir solo los dos GET públicos, descubrir premios/años, elegir inicialmente un premio aleatorio, cambios AJAX, caché transients y carteles originales.
- **Dependencia:** AWD-B04 y diseño visual del plugin.

## 11. Recomendación concreta de AWD-B02

AWD-B02 implementa únicamente el esquema y el esqueleto NestJS persistente: las tres entidades, sus relaciones explícitas no eager, checks/uniqueness/FKs, módulo editorial y registro en `AppModule`, más una migración `up/down`. Mantener la regla de estructura de carpetas. Probar PostgreSQL en un esquema/base aislada. No incluir endpoints administrativos/públicos, elección de permisos adicionales, selector nuevo, caché, cobertura, frontend ni plugin en B02.

**AWD-B01, AWD-B02 y AWD-B03 están COMPLETADAS. AWD-B04 queda EN REVISIÓN hasta la aceptación de sus contratos y verificaciones.**
