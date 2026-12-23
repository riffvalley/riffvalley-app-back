# VER-B02d — Contratos y validaciones de audiencia

**Estado:** COMPLETADA Y CERRADA; aceptada por el usuario el 2026-12-01.
**Checkout persistente:** `/home/tottibero/workspaces/riffvalley/riffvalley-app-back-ver-b01a`.
**Base:** rama backend `feat/ver-versions-management`, con B02b en `2e029dc6162b7d8101c1d951e42ac4286d4962be` y B02c completada y cerrada.
**Fuente funcional canónica:** [VER-00, D-01–D-20](https://github.com/riffvalley/riffvalley-app-front/blob/beta/roadmap/versions/VER-00.md).
**Dependencias:** B02a–B02c cerradas. B01b y B03–B05 siguen pendientes.

## Contratos implementados

- `POST /suggestions` conserva el cuerpo y el flujo frontend actuales. El servicio asigna `audience=public`; ni `audience` ni `internalArea` forman parte de su DTO. La respuesta usa allowlist y no expone los campos internos.
- `POST /suggestions/internal` crea reportes internos y deriva el autor de la sesión. Su guard mínimo `riffvalley` admite `riffvalley` y `superadmin`, y rechaza `user`/`collaborator`. El servidor fija `audience=internal` y `category=null`; el DTO acepta únicamente las áreas aprobadas, y la respuesta incluye solo los campos necesarios del reporte recién creado.
- Los DTOs de creación y actualización genéricos de VersionItem y Suggestion no aceptan audience. Las rutas administrativas de ítems/versiones siguen reservadas a `superadmin`. Una actualización de Suggestion aplica una lista explícita de campos y nunca muta audience; tampoco existe una operación de conversión.
- `CreateInternalSuggestionDto` y `CreateInternalVersionItemDto` describen payloads internos sin campo audience ni categoría pública. El DTO interno de VersionItem aún no está conectado a una ruta: su uso funcional queda para B03, que definirá el flujo de Backlog/ítems y su autorización. No hay ruta interna pendiente de autorización expuesta.
- Los valores desconocidos, campos no permitidos, áreas inválidas y catálogos incompatibles se rechazan con validación de DTO/dominio. `Suggestion.category` puede permanecer null o limpiarse a null para conservar el histórico público; no se admite una categoría pública al actualizar un reporte interno.
- `scope` sigue describiendo el alcance textual del ítem; no participa en clasificación o autorización.

## Asociación, lecturas y privacidad

- `SuggestionsService.markDone` reutiliza `haveCompatibleAudiences`: solo vincula public↔public o internal↔internal. Rechaza combinaciones cruzadas antes de guardar. La FK nullable, `ManyToOne` y su comportamiento histórico se conservan; no se añaden rutas de vinculación o desvinculación de B04.
- La lectura pública de aportes fija usuario desde sesión y audiencia public, limita los conteos a esa audiencia y serializa con allowlist. Si la relación cargada fuese interna, el ID y el objeto del ítem se omiten defensivamente.
- Las lecturas `/versions/public` y `/versions/production/paginated` filtran ítems públicos en el join y vuelven a proyectarlos explícitamente. Ninguna entidad se serializa con spread. Los endpoints administrativos que devuelven entidades con relaciones se mantienen bajo `superadmin`.
- El único endpoint interno nuevo es la creación con guard verificado. La lista propia de reportes internos, lectura propia de `riffvalley`, acceso global administrativo y gestión interna de ítems quedan para B01b/B03. `GET /suggestions/my` conserva su semántica pública y no se amplía con un `userId` seleccionable por cliente.

## Publicación según D-07

`PATCH /versions/:id` al pasar de desarrollo a producción exige al menos un ítem público y que todos los públicos estén en `done`. Los ítems internos, incluso pendientes, no participan en el bloqueo. Se conserva el comportamiento actual de versionado: esta fase no implementa publicación transaccional, derivación de notas, activación conjunta, locks ni protección del histórico de B05. Las proyecciones públicas ya excluyen los ítems internos y sus campos; no se calculan contadores públicos a partir de filas internas.

## Compatibilidad frontend y alcance

El frontend sigue enviando su payload existente a `POST /suggestions`, sin audience. La allowlist de respuesta conserva los campos usados por `FeedbackEntry`, y las rutas públicas de Patch Notes mantienen sus campos. No se modificó el frontend. La inspección frontend confirma que `/versions/production/paginated` es el contrato activo de Patch Notes; las rutas administrativas existentes siguen protegidas.

No se añaden migraciones, no se implementa Kanban/transiciones, gestión completa de reportes, resolución múltiple, ciclo transaccional de publicación, rutas de lectura interna, nuevas interfaces frontend o infraestructura. No se ejecutó migración, despliegue, push ni merge.

## Pruebas focalizadas añadidas

- DTOs públicos e internos: audience/categoría no permitidos, áreas y categorías desconocidas, y audiencia inmutable en updates.
- Creación interna: audiencia y categoría fijadas por servidor, titular tomado de sesión y respuesta de campos mínimos; metadata del guard para todos los roles.
- Actualización: rechaza categorías incompatibles sin guardar y conserva audience.
- Asociación: rechaza ámbitos cruzados y conserva asociaciones internas válidas.
- Privacidad: ignora una relación cargada con un ítem interno en la respuesta pública de Suggestions.
- Publicación: permite públicos completados con internos pendientes; rechaza solo internos o ausencia de ítems públicos; rechaza públicos pendientes.
- Versiones públicas mezcladas: conserva join SQL por audience y allowlist de Patch Notes para versión y sus ítems.
- PostgreSQL 17 desechable: la suite `versions-public-audience.postgres.integration.spec.ts` ejercita las dos consultas públicas con una relación eager y filas mezcladas; solo devuelve el ítem público.

## Verificaciones de cierre B02d

- Auditoría de los 8 archivos modificados y 6 nuevos: todos pertenecen a los contratos, validaciones, privacidad y reglas D-07 descritos en esta tarea. `CreateInternalVersionItemDto` queda preparado para B03 y no está conectado a ninguna ruta.
- Pruebas focalizadas: 4 suites y 28 tests aprobados. Las 2 suites PostgreSQL inicialmente omitidas por falta de URL se repitieron con PostgreSQL 17 temporal y ambas aprobaron (migración B02c y consultas públicas B02d; 2 tests).
- `git diff --check` aprobado. No se conectó a bases desplegadas ni se aplicó una migración mediante el runner.

## Verificaciones ejecutadas

- Node `24.22.1`; `pnpm run verify` completado con éxito en el checkout actualizado.
- Suite unitaria completa: 289 suites aprobadas, 35 omitidas; 2.864 tests aprobados, 184 omitidos. La integración PostgreSQL se ejecuta por separado y queda omitida en el gate general si no hay URL dedicada.
- Typecheck: 0 errores. Gate estructural: 48 módulos, 9 hallazgos del baseline, 0 nuevos/obsoletos. Gate de tipado seguro: 5 históricos, 0 nuevos/obsoletos/duplicados.
- ESLint: 832 diagnósticos preexistentes, 0 nuevos, 0 obsoletos y 0 duplicados. No se modificó deuda ajena.
- Build de NestJS y control runtime aprobados: 595 archivos compilados; 27 módulos externos de producción declarados y cargables.
- Pruebas focalizadas de Suggestions/Versions y contratos: 37 tests aprobados. Integración PostgreSQL de migración B02c: 1 test aprobado; integración PostgreSQL real de queries públicas B02d: 1 test aprobado. Ambos contenedores temporales se eliminaron.
- `git diff --check` aprobado. No se ejecutó migración en entorno desplegado.

## Dependencias restantes

- **B01b:** añadir lectura propia interna para `riffvalley`/`superadmin` y gestión global solo `superadmin`, con aislamiento por autor y errores sin filtración. Reutilizar `audience` persistida y evitar duplicar el guard de creación ya verificado.
- **B03:** conectar `CreateInternalVersionItemDto` al flujo de ítems, aplicar sus transiciones/branch/Backlog y mantener restricciones públicas de publicación.
- **B04:** operaciones completas de asociación/desvinculación y estado de reportes, reutilizando la validación de audiencia.
- **B05:** publicación atómica, notas/contadores públicos, activación, concurrencia y protección del histórico.
- **B02e:** completar la matriz de integración de privacidad/aislamiento que requiera base real desechable y cubrir los casos de acceso propio/global y filas backfilleadas. No duplicar las validaciones focalizadas documentadas aquí ni la prueba de esquema de B02c.
