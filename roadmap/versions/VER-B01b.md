# VER-B01b — Permisos del flujo interno

**Estado:** COMPLETADA Y CERRADA por aceptación explícita del usuario el 2026-12-01.
**Checkout backend:** `/home/tottibero/workspaces/riffvalley/riffvalley-app-back-ver-b01a`.
**Rama/base/upstream:** `feat/ver-versions-management` / `main` / `origin/feat/ver-versions-management`.
**Fuente funcional:** VER-00 D-01–D-20 del repositorio frontend. VER-B02a–e y el bloque B02 quedaron aceptados y cerrados en `300ffdfc0c11fb1f494e77603447c61928a29209`; CI `Backend quality` pasó.
**Commit/push:** `caf032399e1a8066d6136a802149d35b73ff02b5` — `fix(suggestions): secure internal report reads`; publicado en `origin/feat/ver-versions-management` el 2026-12-01.
**CI remoto:** `Backend quality` pasó en el run [46764409688](https://github.com/riffvalley/riffvalley-app-back/actions/runs/46764409688). PR de seguimiento: [#224](https://github.com/riffvalley/riffvalley-app-back/pull/224), abierto hacia `main`, sin merge.

## Resultado

Se añadieron dos lecturas internas de Suggestions que fijan la audiencia en el servidor. La consulta propia toma el autor únicamente de `@GetUser()` y el servicio combina siempre `userId` de sesión con `audience=internal`; la gestión global filtra siempre `audience=internal`. Los contadores se consultan con los mismos límites de autor/audiencia y con filtros de tipo/área. El filtro de estado afecta a las filas, no al conteo por estado, siguiendo el contrato existente de `/suggestions` y `/suggestions/my`.

Las respuestas internas usan una proyección allowlist: `id`, `title`, `description`, `type`, `internalArea`, `status`, `priority`, `userId`, `createdAt` y `updatedAt`. No cargan relaciones eager, ni devuelven usuario, reportes vinculados, VersionItem, ramas, responsables o motivo de rechazo. El DTO de query admite solo `type`, `status` e `internalArea`; `userId`, `audience` y `category` enviados por el cliente se rechazan con el ValidationPipe global.

No se añadió consulta interna por ID. La consulta administrativa ya existente `GET /api/suggestions/:id` permanece protegida por superadmin y satisface la búsqueda por identificador; tampoco se duplicaron servicios públicos. `GET /api/suggestions/my` mantiene su contrato y proyección pública.

## Contratos definitivos

Los endpoints llevan el prefijo global `/api`.

| Método y ruta                      | Permiso                                             | Parámetros                                                                         | Respuesta y alcance                                                                                                       |
| ---------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/suggestions/internal/my` | sesión y mínimo `riffvalley` (también `superadmin`) | opcionales `type`, `status`, `internalArea`; sin paginación ni autor seleccionable | `{ data: InternalSuggestion[], counts: { in_progress, done, rejected } }`; solo reportes internos del usuario autenticado |
| `GET /api/suggestions/internal`    | sesión y mínimo `superadmin`                        | opcionales `type`, `status`, `internalArea`; sin paginación ni autor seleccionable | mismo shape; todos los reportes internos, sin reportes públicos                                                           |
| `GET /api/suggestions/:id`         | sesión y mínimo `superadmin`                        | `id` UUID                                                                          | contrato de administración existente; consulta por ID sin endpoint paralelo                                               |

`type` acepta `suggestion`/`bug`; `status`, `in_progress`/`done`/`rejected`; `internalArea`, valores del catálogo cerrado `InternalArea`. Un filtro no permitido o enum inválido produce `400`. Petición anónima produce `401` por `AuthGuard`; rol autenticado insuficiente produce `403`. Las respuestas de guards no incluyen IDs ni contenido de reportes. La búsqueda por ID conserva el `404` existente del servicio para superadmin.

No hay paginación en las listas existentes de Suggestions; se preservó ese contrato, no se incorporó un patrón nuevo. El listado global legible previo `GET /api/suggestions` permanece solo para superadmin y no sustituye la ruta de audiencia explícita.

## Matriz de autorización

| Rol            |  Crear público | Crear interno | Consultar público propio | Consultar interno propio | Consultar internos globales / por ID |
| -------------- | -------------: | ------------: | -----------------------: | -----------------------: | -----------------------------------: |
| Anónimo        |             No |            No |                       No |                       No |                                   No |
| `user`         | Sí, con sesión |            No |                       Sí |                       No |                                   No |
| `collaborator` | Sí, con sesión |            No |                       Sí |                       No |                                   No |
| `riffvalley`   | Sí, con sesión |            Sí |                       Sí |      Sí, autor de sesión |                                   No |
| `superadmin`   | Sí, con sesión |            Sí |                       Sí |      Sí, autor de sesión |                                   Sí |

La aplicación de `UserRoleGuard` se verificó contra los handlers reales. La jerarquía permite que superadmin satisfaga el mínimo riffvalley; user/collaborator son rechazados. El método propio no recibe un parámetro de identidad. La validación global del DTO rechaza `userId` manipulado.

## Evidencia de privacidad, aislamiento e integridad

- Unitarias de servicio verifican que filas y counts incorporan conjuntamente `userId` autenticado y `audience=internal`; la lectura global no acepta autor y fija la audiencia interna.
- Casos de runtime construyen una relación privada cargada artificialmente y confirman que la allowlist no serializa branch/responsable ni relación.
- PostgreSQL local temporal ejercita dos autores, filas públicas e internas, filtros de área, estados mixtos y contadores: lectura propia devuelve una sola fila propia; lectura global devuelve solo las filas internas; ningún payload interno incluye `user`, `versionItem` o `rejectionReason`.
- Query DTO con `whitelist` y `forbidNonWhitelisted` acepta filtros internos válidos y rechaza `userId`, `audience` y `category`.
- Los tests de handlers confirman delegación con el usuario de sesión; `UserRoleGuard` real rechaza `user`/`collaborator` en creación/consulta propia, rechaza `riffvalley` en consultas globales y permite los roles aprobados.
- Las pruebas públicas existentes cubren la regresión del historial público, su conteo y el saneamiento de relaciones cargadas.
- Integridad de asociación entre audiencias sigue centralizada en el servicio por `haveCompatibleAudiences`; las rutas de B01b son de solo lectura y no crean asociaciones.

## Archivos de implementación

- `src/product/suggestions/suggestions.controller.ts`
- `src/product/suggestions/suggestions.service.ts`
- `src/product/suggestions/dto/internal-suggestion-query.dto.ts`
- `src/product/suggestions/__tests__/suggestions.controller.spec.ts`
- `src/product/suggestions/__tests__/suggestions.category.spec.ts`
- `src/product/suggestions/__tests__/suggestions-audience-contracts.spec.ts`
- `src/product/suggestions/__tests__/suggestions-public-audience.postgres.integration.spec.ts`
- `src/identity/authorization/guards/user-role/__tests__/user-role.guard.spec.ts`

Documentación de seguimiento: `roadmap.md` y este registro.

## Verificaciones

- Suites focalizadas de autorización, handlers, contratos y servicios: 4 suites / 79 tests aprobados.
- Integración PostgreSQL B01b y regresión pública: 1 suite / 3 tests aprobados, PostgreSQL 17 local temporal, sin conexión desplegada; contenedor eliminado al terminar.
- `pnpm run verify`: aprobado con Node `24.22.1`; 290 suites aprobadas, 2.878 tests aprobados, 35 suites/184 tests omitidos por skips existentes y 2 snapshots aprobados. En el conteo completo se ejecutó también la suite de integración PostgreSQL con URL local desechable.
- Typecheck: 0 errores. Build: 596 archivos compilados; 27 dependencias externas de producción declaradas y cargables.
- Quality gates: estructural, 48 módulos, 9 violaciones históricas y 0 nuevas; tipado seguro, 5 históricas y 0 nuevas; ESLint, 832 diagnósticos históricos y 0 nuevos; controles internos del gate aprobados.
- `git diff --check`: aprobado después de la documentación y el formateo limitado a los archivos B01b.
- La primera ejecución de `verify` detectó siete diagnósticos Prettier en líneas añadidas por B01b; se corrigieron esos archivos y la repetición pasó con cero diagnósticos nuevos.
- E2E general no forma parte de `verify` y no se ejecutó. No se hicieron smoke tests de producción, merge, despliegue o migración.

## Pendiente y dependencias

- **VER-B01b y VER-B01:** la auditoría del diff no encontró defectos bloqueantes. La creación interna existente se limita al mínimo `riffvalley` (incluye `superadmin`); las lecturas propias derivan identidad de sesión y fijan autor/audiencia en filas y contadores; gestión global y por ID permanecen exclusivas de `superadmin`. La audiencia es obligatoria en servidor, los parámetros no permitidos se rechazan, las listas usan proyección allowlist y las consultas públicas existentes conservan sus filtros y proyecciones. No se halló código innecesario o duplicado. La falta de paginación no bloquea el cierre; revisarla si el volumen o rendimiento reales lo justifican.
- **Aceptación:** el usuario acepta VER-B01b y autoriza cerrar VER-B01 el 2026-12-01. El commit focalizado, push y CI remoto están registrados arriba.
- **B04d:** los reportes internos propios deberán incluir el motivo de rechazo cuando corresponda y el estado derivado del ítem vinculado, mediante proyección segura con campos explícitos. No devolver entidades completas para resolverlo.
- B03–B05 conservan CRUD de ítems, Kanban, asociación/estados derivados y publicación transaccional. B01b no los implementa.
- Superadmin conserva el `findOne` existente, cuya entidad administrativa puede incluir su relación asociada; el endpoint no es accesible para roles inferiores. Las proyecciones nuevas de listas internas no cargan ni exponen esas relaciones.
- Cualquier futura escritura de asociaciones debe reutilizar `haveCompatibleAudiences`; hoy no existe una constraint cross-table y todas las escrituras HTTP disponibles validan en servicio.

## Propuesta de división verificable de VER-B03 (sin iniciar implementación)

1. **B03a — Contrato de backlog e ítem interno:** branch opcional para backlog, DTO/ruta interna de creación y lectura operativa con superadmin; comprobar audiencia/área, ausencia de datos internos en consultas públicas y migración compatible si la nulabilidad actual de branch lo requiere.
2. **B03b — Transiciones y reglas por audiencia:** matriz de transiciones incluyendo saltos; branch obligatoria para estados públicos activos y nunca requerida para internos; autorización editorial sin ampliar permisos indirectos.
3. **B03c — Protección de publicados y prioridad histórica:** impedir editar/mover/borrar contenido público de versiones publicadas, permitir evolución interna vinculada según D-10; conservar prioridad histórica `suggestion` y proyectarla visualmente como baja sin reescritura.
4. **B03d — Borrado y desvinculación consistente:** servicio transaccional y pruebas PostgreSQL de borrado/reasignación de ítems y todas las Suggestions asociadas, incluidos estados done/rejected/in_progress, conforme a D-11; confirmar rollback sin parciales.

Cada subtarea debe conservar contratos públicos, tener una matriz de casos aprobados y ejecutar pruebas de servicio/DTO y PostgreSQL aislado cuando toque persistencia. B03a queda EN REVISIÓN por separado; B03b–B03d no se iniciaron.

## VER-99 — Limpieza de checkouts auxiliares

Al terminar e integrar toda la iniciativa VER, eliminar únicamente checkouts, clones y worktrees auxiliares creados específicamente para VER, después de comprobar que están limpios y que todos los commits y documentos necesarios quedaron integrados y respaldados. Conservar los repositorios originales. Este criterio queda pendiente hasta el cierre global; no se eliminaron checkouts en B01b.
