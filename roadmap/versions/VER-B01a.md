# VER-B01a — Seguridad de endpoints existentes de Versions y Feedback

**Estado:** COMPLETADA Y CERRADA el 2026-12-01, con aceptación explícita del usuario. VER-B01 (B01a–B01b) queda COMPLETADA Y CERRADA por aceptación de B01b el 2026-12-01.
**Base:** backend `origin/main` `cbe200a82c35`; rama `feat/ver-versions-management`.
**Fuente canónica:** [`VER-00`](https://github.com/riffvalley/riffvalley-app-front/blob/beta/roadmap/versions/VER-00.md), cerrado documentalmente el 2026-12-01. Este registro documenta únicamente la implementación backend de B01a.
**Commit de implementación:** `80449af13150ca3c853c9a9f71444c8b162aced7` — `fix(versions): secure existing endpoints` (commit local, sin push).
**Consumidores externos:** el usuario confirma que `riffvalley-app-front` es el único consumidor de esta API. No hay integraciones ni consumidores de terceros que preservar.

## Alcance ejecutado

- Se protegieron las lecturas operativas de Versions con `superadmin`, manteniendo las mutaciones ya restringidas.
- Se mantuvieron sin autenticación las tres lecturas de versiones de producción consideradas públicas.
- Las dos lecturas que devuelven versiones aplican allowlist de versión e ítem; `/versions/public` consulta solo versiones activas en producción.
- Se mantuvo la autenticación existente de Suggestions: creación y consulta propia para cualquier rol autenticado; listado global, detalle por ID y mutaciones solo para `superadmin`.
- No se implementaron los nuevos permisos/audiencias de reportes internos de VER-B01/B02.

## Inventario y matriz de rutas

El prefijo global de la API es `/api`; las rutas de la tabla son paths del controlador. “Antes” describe el código en la base indicada. `Auth()` significa sesión autenticada sin mínimo superior a `user`; `Auth(superadmin)` exige ese rol. La detección de sesión anónima depende del guard Passport añadido por `@Auth`.

### Versions

| Método y ruta | Datos/respuesta observada | Antes | Después / clasificación | Consumidor identificado |
|---|---|---|---|---|
| `POST /versions` | Crea y devuelve una versión | `superadmin` | `superadmin`, administrativa | Gestión de versiones |
| `GET /versions/items` | Ítems de backlog | Público | `superadmin`, operativa | Kanban |
| `GET /versions/current/items` | Ítems de la versión en desarrollo | Público | `superadmin`, operativa | Feedback Management para elegir/vincular ítems |
| `POST /versions/items` | Crea ítem de backlog | `superadmin` | `superadmin`, administrativa | Kanban |
| `PATCH /versions/items/:itemId` | Actualiza ítem de backlog | `superadmin` | `superadmin`, administrativa | Servicio Versions; consumidor activo no confirmado para la ruta directa |
| `DELETE /versions/items/:itemId` | Elimina ítem de backlog | `superadmin` | `superadmin`, administrativa | Servicio Versions; consumidor activo no confirmado para la ruta directa |
| `GET /versions/public` | Versiones activas con ítems | Público | Público; solo versiones activas en producción y campos públicos permitidos | Sin caller activo del frontend hallado; endpoint conservado |
| `GET /versions/dev` | Versión en desarrollo e ítems; backlog; incluye asignaciones de usuarios | Público | `superadmin`, operativa | Kanban y gestión de versiones |
| `GET /versions/draft/latest` | Último borrador y sus ítems | Público | `superadmin`, operativa | Ningún caller frontend localizado |
| `GET /versions/production/paginated` | Sobre `{data,total,page,limit,totalPages}` y versiones de producción | Público | Público; misma ruta/sobre/paginación y metadatos de versión, ítems limitados a `id`, `type`, `description` | Patch Notes (`beta`) |
| `GET /versions/production/latest` | `{version}` o `null` | Público | Público, respuesta mínima sin cambio | Ningún caller activo localizado; endpoint conservado |
| `GET /versions` | Versiones ordenadas, con relación eager de ítems | Público | `superadmin`, operativa | `ManageVersions.vue` |
| `GET /versions/:id` | Una versión con relación eager de ítems | Público | `superadmin`, operativa | Gestión; la vista usa `GET /versions` y carga ítems en ruta anidada |
| `PATCH /versions/:id` | Actualiza y devuelve versión | `superadmin` | `superadmin`, administrativa | Gestión |
| `DELETE /versions/:id` | Elimina versión | `superadmin` | `superadmin`, administrativa | Gestión |
| `GET /versions/:versionId/items` | Ítems de una versión | Público | `superadmin`, operativa | Kanban y gestión |
| `POST /versions/:versionId/items` | Crea ítem en versión | `superadmin` | `superadmin`, administrativa | Kanban y gestión |
| `PATCH /versions/:versionId/items/:itemId` | Actualiza ítem de versión | `superadmin` | `superadmin`, administrativa | Kanban y gestión |
| `DELETE /versions/:versionId/items/:itemId` | Elimina ítem de versión | `superadmin` | `superadmin`, administrativa | Kanban y gestión |
| `PATCH /versions/:id/active` | Activa/desactiva versión | `superadmin` | `superadmin`, administrativa | Gestión |

`GET /versions/public`, `GET /versions/production/paginated` y `GET /versions/production/latest` son las únicas lecturas de Versions que quedan públicas. Las rutas administrativas operativas no heredan protección global: cada handler lleva el mecanismo `@Auth(ValidRoles.superadmin)` del proyecto.

### Suggestions / Feedback

| Método y ruta | Datos/respuesta observada | Antes | Después / clasificación | Consumidor identificado |
|---|---|---|---|---|
| `POST /suggestions` | Crea sugerencia/bug con autor tomado de sesión; devuelve entidad | `Auth()` | `Auth()`, autenticada | Feedback público |
| `GET /suggestions` | `{data,counts}` global, relaciones de ítem y usuario eager | `superadmin` | `superadmin`, administrativa | Feedback Management y Sidebar administrativo |
| `GET /suggestions/my` | `{data,counts}` de `userId` autenticado | `Auth()` | `Auth()`, propia; no usa `userId` enviado por cliente | Feedback público/historial propio |
| `GET /suggestions/:id` | Una sugerencia con usuario y relación de ítem | `superadmin` | `superadmin`, administrativa | Feedback Management |
| `PATCH /suggestions/:id` | Actualiza sugerencia y devuelve entidad | `superadmin` | `superadmin`, administrativa | Feedback Management |
| `PATCH /suggestions/:id/progress` | Cambia estado a `in_progress` | `superadmin` | `superadmin`, administrativa | Feedback Management |
| `PATCH /suggestions/:id/reject` | Rechaza y guarda motivo | `superadmin` | `superadmin`, administrativa | Feedback Management |
| `PATCH /suggestions/:id/done` | Resuelve y opcionalmente vincula ítem | `superadmin` | `superadmin`, administrativa | Feedback Management |
| `PATCH /suggestions/:id/read` | Marca sugerencia leída | `superadmin` | `superadmin`, administrativa | Contrato backend; UI actual gestiona parte del estado leído localmente |
| `DELETE /suggestions/:id` | Elimina sugerencia | `superadmin` | `superadmin`, administrativa | Feedback Management |

La identidad de `GET /suggestions/my` viene de `@GetUser()` y el servicio filtra filas y conteos por `user.id`. El rol `collaborator` no recibe permisos globales. La creación autenticada existente se conserva para el feedback público; el nuevo reporte interno propio de `riffvalley`/`superadmin` queda para la fase posterior que fije su audiencia.

## Consumidores, helpers y contratos

Inspección estática de `riffvalley-app-front` en `beta` (`origin/beta`, `d1da3eb`) y producción (`origin/main`, `47140b0`):

- Patch Notes en `main` (referencia de producción, `47140b0`) y `beta` (`d1da3eb`) usa `GET /versions/production/paginated`. Ambas vistas leen `id`, `version`, `notes`, `link`, `publishedAt`/`createdAt` y `items[{id,type,description}]`; esos campos y el sobre paginado se conservan. Se compararon las ramas disponibles; no se verificó el SHA exacto de los bundles desplegados.
- `ManageVersions.vue` y `VersionKanban.vue` son consumidores operativos de `GET /versions`, `/versions/dev`, `/versions/items` y las rutas anidadas de ítems. Feedback Management lee `/versions/current/items`. Las rutas se protegen en backend; los guards frontend por sí solos no autorizan la API.
- `GET /versions/public` no tiene caller activo hallado en beta ni producción. `/versions/production/latest` no tiene caller activo en beta; producción conserva wrappers sin callers activos. Se conservan ambas rutas públicas y se exponen solo campos permitidos, sin compatibilidad externa que mantener.
- El helper `getPublicVersionsInfinite()` llama a `/versions/public/infinite`; no tiene caller frontend localizado y no existe handler backend. No se creó una ruta nueva.
- El helper frontend `getItem()` hace `GET /versions/items/:itemId`; no tiene caller localizado y no existe handler GET con ese path. Los handlers `PATCH` y `DELETE` con ese prefijo sí existen y se preservan; los helpers correspondientes no se eliminaron ni cambiaron.
- El usuario confirma que el frontend es el único consumidor y que no existen consumidores externos ni integraciones de terceros. No hace falta investigar esos sistemas.

### Contract finding

**Current behavior:** las rutas públicas de producción devolvían objetos de `VersionItem` cargados por la relación eager; ello incluía campos operativos como `branch`, `state`, `priority` y `scope`. `/versions/public` filtraba por `isActive`, sin exigir estado de producción.

**Problem:** una proyección pública basada en entidades completas podía exponer detalles operativos o tareas de desarrollo por una activación inconsistente.

**Impact:** backend + frontend. El usuario confirma que no hay clientes externos.

**Options:** conservar las rutas y los campos requeridos por el frontend desplegado; exigir estado de producción en el listado público; retirar todos los campos operativos que el frontend no consume.

**Recommendation:** opción aplicada. Patch Notes requiere `id`, `version`, `notes`, `link`, `publishedAt`, `createdAt` y `items[{id,type,description}]`; esos campos y el sobre paginado se conservan para `main` (producción) y `beta`. Ambas referencias consumen la misma forma. `GET /versions/public` conserva ruta y lista, pero usa la misma allowlist; `releaseDate` se conserva como metadato público. `status`, `isActive`, `updatedAt`, ramas, asignaciones y otros campos operativos se omiten. El listado público exige versión activa y de producción. `GET /versions/production/latest` conserva `{version}|null`.

**Blocks the current task:** No. No queda incertidumbre sobre consumidores externos. No se verificó el SHA exacto de los artefactos actualmente desplegados; la compatibilidad se contrastó con `origin/main` y `origin/beta` disponibles.

## Pruebas y verificaciones

- Jest focalizado, Node `24.22.1`: 5 suites, 63 tests aprobados. Incluye autorización efectiva del `UserRoleGuard` contra handlers reales de Versions/Suggestions (user/collaborator/riffvalley denegados; superadmin autorizado), proyección pública y paginación, filtro propio por `user.id`, los cuatro roles e identidad ausente.
- `scripts/typecheck-quality-gate.js`: correcto; 0 errores, 0 nuevos, 0 obsoletos.
- `scripts/type-safety-quality-gate.js`: correcto; 5 hallazgos del baseline, 0 nuevos, 0 obsoletos.
- `scripts/structural-quality-gate.js`: correcto; 48 módulos, 9 infracciones del baseline, 0 nuevas y 0 entradas obsoletas.
- `scripts/eslint-quality-gate.js`: correcto; 832 diagnósticos preexistentes en baseline, 0 nuevos, 0 obsoletos y 0 duplicados.
- `nest build`: correcto.
- `git diff --check`: correcto.
- `pnpm run` no pudo iniciar en el clon temporal: el gestor reportó primero un lock de su store de solo lectura y después `unable to open database file`. Para evitar cambiar configuración o permisos del gestor, se ejecutaron los scripts Jest, typecheck, ESLint y Nest CLI directamente desde las dependencias instaladas, todos con Node `24.22.1`. No hubo cambios rastreados por la instalación local de dependencias.

## Dependencias y propuesta de división de VER-B02

La audiencia explícita `public/internal` es requisito para autorizar el nuevo flujo interno; no se implementarán permisos internos sobre entidades o contratos que todavía no la expresen. Secuencia propuesta: VER-B01a completada → VER-B02a–e completadas → VER-B01b. Así B02 depende de B01a, y B01b depende de B01a + B02 completa, evitando el ciclo anterior con el padre B01.

- **VER-B02a — Modelo de audiencia y privacidad:** campos aditivos public/internal para Suggestion y VersionItem; allowlists públicas y reglas de no exposición.
- **VER-B02b — Categorías internas:** catálogo fijo con IDs estables; mantener separado el catálogo público existente y no usar `scope` como autorización.
- **VER-B02c — Compatibilidad de datos y migración:** definir filas históricas como públicas, backfill/default seguro, plan de migración aditiva, preflight y verificación; no ejecutar en entornos.
- **VER-B02d — Contratos y validaciones:** DTOs de lectura/escritura por audiencia, categorías válidas y rechazo de vínculos entre audiencias distintas.
- **VER-B02e — Pruebas:** fixtures de datos históricos, contratos, privacidad, categorías y vínculos; regresión pública sin servicios reales.

La propuesta no inicia ni implementa VER-B02. Los identificadores D-01–D-20 y VER-B01–B06/VER-F01–F09/VER-99 se mantienen.

## Limitaciones y alcance pendiente de VER-B01b

- Las pruebas unitarias no demuestran el comportamiento de un despliegue vivo ni el contenido/datos de producción. Los artefactos desplegados no se inspeccionaron; `main` y `beta` son las referencias de compatibilidad disponibles.
- B01a no añade audiencia `public/internal`, áreas internas ni endpoints internos nuevos. VER-B01b/dependencias posteriores deben definir sus contratos y permisos; aplicar D-01: acceso propio interno para `riffvalley`/`superadmin` y gestión global solo `superadmin`.
- También quedan para VER-B01b o subtarea acordada los errores sin filtración sobre datos ajenos de los nuevos flujos, pruebas de identidad entre distintos propietarios y sus contratos futuros.
- No se modifica código frontend, no se crean migraciones y no se cierra VER-B01.
