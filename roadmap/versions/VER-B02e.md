# VER-B02e — Auditoría integral del modelo de audiencia

**Estado:** COMPLETADA Y CERRADA por aceptación explícita del usuario el 2026-12-01.
**Checkout persistente:** `/home/tottibero/workspaces/riffvalley/riffvalley-app-back-ver-b01a`.
**Rama:** `feat/ver-versions-management`, basada en `main` (`cbe200a82c35a9b0c844360ff005c0842ce08f7a`).
**B02d aceptada:** commit `0221f4ecaa57a0035fce54a083846a9de9836a2c`, publicado en `origin/feat/ver-versions-management`; CI `Backend quality` completado con éxito.
**Aceptación B02e/B02:** usuario acepta el cierre el 2026-12-01.
**Fuente funcional:** VER-00, decisiones D-01–D-20.

## Alcance y conclusión

Se auditaron conjuntamente el modelo, la migración y los contratos implementados en B02a–B02d. No se añadieron funcionalidades ni endpoints. Se encontró y corrigió un defecto reproducible de validación en una actualización interna; la regresión quedó cubierta. Con esta aceptación, VER-B02a–B02e y el bloque VER-B02 quedan completados y cerrados.

## Modelo y persistencia

| Comprobación | Resultado y evidencia |
| --- | --- |
| Definición de audiencia | Una única enum `Audience` en `src/product/audience/audience.ts`: `public` e `internal`. Las entidades TypeORM reutilizan esa enum y el nombre persistido `audience_enum`. |
| Catálogos | `InternalArea` y sus ocho IDs estables están centralizados en `src/product/audience/internal-area.ts`. El catálogo público conserva sus nueve IDs existentes en `SuggestionCategory`; no se mezclan ni se infieren desde `scope`. |
| Ausencias históricas | No hay `resolveAudience`, fallback ni default temporal en runtime. `isAudience(null/undefined)` falla; la única conversión histórica es el backfill de una vez en B02c. |
| Requisito persistido | `Suggestion.audience` y `VersionItem.audience` son enums no nulos, sin default. La migración añade columnas inicialmente nullable, asigna `public` a todas las filas anteriores y termina con `NOT NULL`, sin defaults. |
| Restricciones | PostgreSQL limita los enums y las áreas; los CHECK impiden categoría pública en Suggestions internos y área interna en filas públicas. TypeORM y la migración coinciden en enums, nombres, nulabilidad y checks. |
| Relaciones históricas | Se conserva `Suggestion.versionItem` como `ManyToOne` nullable y `VersionItem.version` como `ManyToOne` nullable; la migración no altera IDs ni FKs. PostgreSQL confirmó backfill y conservación de `versionItemId`. Dos reportes públicos asociados al mismo ítem se leyeron correctamente. |
| Operaciones disponibles | La creación pública/interna selecciona audience en servidor. DTOs genéricos no aceptan audience ni internalArea; updates aplican allowlist de campos. No hay conversión de audience ni ruta alternativa para VersionItems internos. El DTO interno de VersionItem está documentado para B03 y no se conecta a ninguna ruta. |

## Matriz de privacidad e integridad

| Ruta/operación existente | Acceso actual | Verificación conjunta | Resultado |
| --- | --- | --- | --- |
| `GET /versions/public` | Anónimo | PostgreSQL con relación eager y filas mezcladas; query con join por `audience=public`, proyección explícita y serialización del resultado. | Solo sale el ítem público y los campos de Patch Notes permitidos. |
| `GET /versions/production/paginated` | Anónimo | PostgreSQL con ítems públicos e internos, `total`, página y proyección real. | No aparecen contenido ni campos internos; `total` cuenta versiones, no filas de ítems. |
| `GET /versions/production/latest` | Anónimo | Revisión de ruta y query; retorna únicamente `{ version }`. | No serializa entidades ni contenido de ítems. |
| `GET /versions/:id`, `GET /versions`, `GET /versions/dev`, `GET /versions/draft/latest`, endpoints de backlog/ítems y mutaciones | `superadmin` | Revisados todos los handlers del controller y el guard real. Las consultas operativas pueden incluir datos internos para administración. | No son rutas públicas. Los accesos de roles inferiores reciben 403. |
| `POST /suggestions` | Cualquier usuario autenticado | Servicio real de creación y proyección pública; DTO conserva el cuerpo vigente y no acepta audience/internalArea. | Audience pública fijada por el servidor; respuesta con allowlist, sin secretos ni campos internos. |
| `GET /suggestions/my` | Cualquier usuario autenticado | Integración PostgreSQL con reportes propios públicos/internos, un reporte de otro usuario, conteos y relaciones cargadas. Se serializó el payload real del servicio. | Devuelve solo reportes públicos del autor de sesión y cuenta solo los públicos. No filtra reportes internos, autor ajeno ni contenido interno cargado como relación incompatible. |
| `POST /suggestions/internal` | Mínimo `riffvalley` | `UserRoleGuard` real contra roles persistidos; DTO/servicio fijan audience interna, `category=null` y autor desde sesión. Respuesta mínima. | `user`/`collaborator`: 403; `riffvalley`/`superadmin`: permitido. No hay lecturas internas nuevas. |
| `GET /suggestions`, `GET /suggestions/:id` y gestión de reportes | `superadmin` | Revisados handlers, queries y guard. Las respuestas administrativas pueden contener información interna. | Acceso global reservado a `superadmin`; no existe consulta pública de Suggestions por identificador. |
| Asociación Suggestion↔VersionItem | Mutación administrativa existente | Unit tests: public↔public e internal↔internal permitidos; asociaciones cruzadas rechazadas antes de guardar. PostgreSQL: múltiples reportes por ítem y relación pública correcta. | La FK histórica y la multiplicidad se conservan. La defensa de privacidad omite también una relación cruzada malformada en la proyección pública. |
| Publicación a producción (D-07) | `superadmin` | Unit tests cubren públicos completados con internos pendientes, solo internos/sin públicos y públicos pendientes. | Los internos pendientes no bloquean; se exige al menos un público y todos los públicos completados. No se implementa todavía la transacción completa de B05. |
| Errores | Según guard/operación | Revisión de errores de audience/categoría y asociación; la respuesta de asociación no incluye contenido del reporte/ítem. | Rechazo genérico antes de persistir; sin filtración de payload interno. |

Las lecturas propias internas de `riffvalley`/`superadmin`, el aislamiento por autor y las consultas globales específicas de B01b siguen pendientes. Las rutas administrativas existentes de Versions y Suggestions siguen reservadas a `superadmin`. No se añadieron smoke tests desplegados ni cambios frontend; los smoke tests integrales quedan para cuando terminen backend y frontend.

## Autorización existente

- **Anónimo:** las tres lecturas de Versions de producción son públicas. Los endpoints de creación/propios de Suggestions llevan `Auth()` y las operaciones administrativas llevan `Auth(superadmin)`; `POST /suggestions/internal` combina autenticación y mínimo `riffvalley`. La prueba existente del guard cubre la jerarquía y el handler interno; no se ejecutó una petición HTTP anónima contra un backend desplegado.
- **`user`:** puede crear Suggestions públicas y consultar su historial público; `POST /suggestions/internal` y toda gestión administrativa se deniegan. Los DTOs rechazan audience en creación/actualización genéricas.
- **`collaborator`:** mismo alcance público de usuario; se deniega creación interna y gestión administrativa.
- **`riffvalley`:** puede usar rutas públicas y crear reporte interno; se deniega gestión administrativa `superadmin`. El acceso a su historial interno requiere B01b.
- **`superadmin`:** puede crear reportes internos y usar las rutas administrativas existentes. La lectura interna propia/global con contratos dedicados sigue pendiente de B01b.
- **Audiencia:** no es seleccionable ni modificable mediante DTOs/rutas disponibles. `UpdateSuggestionDto` admite únicamente el catálogo público o null; VersionItem no tiene mutación de audience.

La cobertura de autorización ejecuta el `UserRoleGuard` contra la identidad persistida y el metadata de los controllers; la comprobación de payloads, además, ejercita servicios y TypeORM con PostgreSQL real.

## Integridad de asociaciones entre audiencias

La única operación existente que crea o cambia `Suggestion.versionItem` es `PATCH /api/suggestions/:id/done`. El controller la reserva a `superadmin` y delega en `SuggestionsService.markDone`, que llama a `haveCompatibleAudiences` antes de asignar el ítem y guardar. La misma función permite quitar el vínculo sin asociar otra audiencia. No se encontraron escrituras alternativas de esa relación; editar VersionItem tampoco modifica la audiencia ni la asociación del reporte. La FK conserva `ON DELETE SET NULL`.

PostgreSQL no tiene una restricción entre tablas que compare ambas audiencias, por lo que escritura SQL directa podría saltarse la regla de servicio. Todas las escrituras disponibles por API pasan por la validación central; no se justifica añadir triggers o constraints complejos en este bloque. Cualquier futuro punto de escritura de asociación en B03/B04 debe reutilizar `haveCompatibleAudiences` y añadir cobertura para ambos sentidos y unlink.

## Compatibilidad histórica y PostgreSQL

Las integraciones se ejecutaron contra PostgreSQL 17 en un contenedor local temporal sin volumen persistente, con bases `ver_b02c_test`, `ver_b02d_test` y `ver_b02e_test`. La prueba de B02c crea el esquema previo, ejecuta `migration.up()` sobre un schema aislado, verifica el backfill público, restricciones, nulabilidad, ausencia de defaults, categorías y vínculos; también caracteriza el rollback ante datos internos. Las pruebas B02d/B02e ejecutan las consultas y serializaciones con audiencias mezcladas y relaciones cargadas. No se ejecutó `migration:run` ni se conectó a bases desplegadas. El contenedor se detuvo con `--rm` y se confirmó que no permanece.

## Defecto encontrado y corregido

`SuggestionCategory.OTHER` y `InternalArea.OTHER` comparten el ID `other`. La validación genérica permitía pasar ese valor al campo público `category` al actualizar un reporte interno; el servicio intentaba guardarlo aunque el CHECK de PostgreSQL exige `category IS NULL` para audiencia interna. La regresión reprodujo que el servicio aceptaba y guardaba el valor antes del cambio. Ahora cualquier update interno de `category` solo acepta `null`, y los públicos siguen usando su catálogo. El test confirma `BadRequestException` y que no se llama a `save`.

No se encontraron fallbacks, defaults temporales, helpers duplicados, rutas de lectura internas no autorizadas ni proyecciones públicas alternativas que requieran otra corrección. DTO y servicio repiten la comprobación de valores de catálogo en límites distintos: el primero rechaza payloads HTTP inválidos; el servicio protege invariantes antes de persistir, incluso si se invoca sin pasar por el pipe. La separación de catálogos se conserva; el ID compartido `other` es compatible con los contratos existentes cuando cada campo conserva su dominio.

## Verificaciones

- Node `24.22.1`; `pnpm run verify` completado con éxito con URLs dirigidas solo a las bases temporales.
- Unitarias: 292 suites aprobadas; 2.873 tests aprobados; 2 snapshots aprobados. 33 suites/182 tests quedaron omitidos por skips/condiciones existentes. E2E no forma parte de `verify` y no se ejecutó.
- Typecheck: 0 errores. Build: 595 archivos compilados; 27 dependencias externas de producción declaradas y cargables.
- Quality gates: estructural, 48 módulos, 9 hallazgos de baseline y 0 nuevos; tipado seguro, 5 históricos y 0 nuevos; ESLint, 832 históricos y 0 nuevos; tests de controles aprobados.
- Focalizadas de autorización, contracts, publicación y privacidad: 9 suites/88 tests aprobados. Integración PostgreSQL B02c–B02e: 3 suites/4 tests aprobados.
- `git diff --check` aprobado. No se aplicaron migraciones desplegadas.

## Estado y dependencias

- **B02d:** completada, aceptada, commit `0221f4ecaa57a0035fce54a083846a9de9836a2c`, publicada; CI `Backend quality` exitoso.
- **B02e/B02:** completadas y cerradas por aceptación del usuario el 2026-12-01; commit de cierre indicado en el historial Git.
- **Preparación para B01b:** el modelo y la persistencia ya son obligatorios; la capa que falta es autorización/consulta. B01b debe añadir historial interno propio por autor para `riffvalley` y `superadmin`, lectura global solo `superadmin`, filtros y contadores aislados por audience, y errores que no revelen IDs/contenido ajenos. Debe conservar `/suggestions/my` como consulta pública existente y no aceptar un `userId` seleccionable por cliente.
- B03 sigue siendo responsable del flujo autorizado de creación de VersionItems internos. B04 conserva cambios completos de asociación/resolución; B05 conserva publicación transaccional, concurrencia e histórico.
