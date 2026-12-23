# VER-B02c — Migración definitiva del modelo de audiencia

**Estado:** COMPLETADA Y CERRADA el 2026-12-01, con aceptación explícita del usuario. Commit focalizado creado en `feat/ver-versions-management`.
**Base:** rama backend `feat/ver-versions-management`; B02b quedó cerrada en `2e029dc6162b7d8101c1d951e42ac4286d4962be`.
**Fuente funcional canónica:** [VER-00, D-01–D-20](https://github.com/riffvalley/riffvalley-app-front/blob/beta/roadmap/versions/VER-00.md). Este registro recoge decisiones de implementación y evidencia, sin duplicar la especificación.
**Decisión de rollout:** migración definitiva, sin audiencia ausente en runtime, default temporal, doble escritura, código legacy ni fase posterior de limpieza.

## Inspección

Se revisaron las entidades y DTOs de Suggestions/Versions, sus servicios, relaciones, migraciones y pruebas, además de los usos de sus repositorios dentro de `src/`. Los escritores activos encontrados son `SuggestionsService.create`, los ítems anidados de `VersionsService.create` y `VersionsService.createItem`; actualización y transición cargan y conservan la audiencia existente. No se encontraron otros escritores de estas entidades en seeds o factories de aplicación.

- `Suggestion.versionItemId` continúa nullable y `ManyToOne`, con FK `ON DELETE SET NULL`; conserva cero o un ítem por aporte y múltiples aportes por ítem.
- `VersionItem.version` continúa nullable y `ManyToOne`; no se alteran las relaciones ni sus acciones de borrado.
- `scope` conserva su tipo, nulabilidad y semántica. No se usa para inferir audiencia ni área.
- Las nueve categorías públicas actuales permanecen en `SuggestionCategory`; `Suggestion.category` conserva null histórico.
- TypeORM ya soporta `enumName`; se usa un tipo PostgreSQL compartido para cada catálogo.
- El frontend existente no envía audience. La audiencia de las escrituras públicas se decide en el servicio.
- Los lectores públicos de notas cargaban `Version.items` eager. Las dos consultas públicas se cambiaron a QueryBuilder con condición de audiencia en el join y mantienen una comprobación defensiva antes de proyectar.
- `POST /suggestions` y `GET /suggestions/my` serializaban la entidad completa. Ahora devuelven un allowlist que conserva los campos usados por Feedback y no serializa audience, internalArea ni propiedades de usuario/ítem fuera del contrato público.

El sistema anterior no almacenaba audiencia. VER-00 establece un flujo previo público, un catálogo público MGT-2 y un flujo interno nuevo; no hay evidencia documental o técnica que justifique marcar registros anteriores como internos. No se consultaron datos desplegados. El backfill asigna `public` a todas las filas existentes, sin heurísticas sobre categorías, scope o texto.

## Modelo persistente final

| Tabla | Columna | Tipo PostgreSQL | Nulabilidad | Default |
|---|---|---|---|---|
| `suggestion` | `audience` | `audience_enum ('public','internal')` | NOT NULL | Ninguno |
| `version_item` | `audience` | `audience_enum ('public','internal')` | NOT NULL | Ninguno |
| ambas | `internalArea` | `internal_area_enum` con los ocho IDs D-05 | NULL permitido | Ninguno |

`Suggestion.category` se conserva como varchar nullable. Un CHECK conserva sus nueve valores públicos o null, y prohíbe categoría pública en reportes internos. Los CHECK de ambas tablas prohíben `internalArea` en filas públicas; el enum interno limita los valores a los ocho IDs. `internalArea` sigue siendo opcional también para una fila interna. No se añade ni modifica ningún índice. Los enums PostgreSQL hacen inválidos valores de audiencia y área desconocidos.

La migración `1796154011858-AddDefinitiveAudienceToSuggestionsAndVersionItems` crea ambos enums, añade las columnas sin defaults, hace el backfill completo a `public`, fija audience como NOT NULL y añade restricciones en una migración. No cambia IDs, vínculos, categorías, estados, prioridades, branches, responsables, fechas, scope o contenido. No activa `synchronize` ni `migrationsRun`.

El rollback solo se permite cuando no existan filas internas ni áreas internas. Si las hay, falla antes de modificar el esquema, en vez de borrar esos datos. Las audiencias públicas backfilleadas son reconstruibles conforme a la decisión histórica; el contenido de categoría y demás columnas no se toca.

## Escrituras, consultas y privacidad

- `POST /suggestions` fija `audience=public` en servidor y construye el payload desde campos DTO explícitos. El DTO no acepta audience ni internalArea.
- La creación de ítems desde una versión o backlog fija `audience=public`. Los DTOs de ítem tampoco aceptan esos campos.
- Al completar una aportación con un ítem existente, el servicio exige audiencia válida e igual. Los identificadores no válidos o audiencias distintas fallan sin guardar.
- `GET /suggestions/my` y sus conteos incluyen solo audience public; su titular sigue derivándose de la sesión. La lectura global permanece protegida por superadmin.
- El resumen de IDs públicos en progreso excluye registros internos.
- `/versions/public` y `/versions/production/paginated` filtran audience en SQL y proyectan únicamente los campos públicos. Un objeto recibido con una audiencia distinta también queda fuera del allowlist.
- Las consultas administrativas no se estrechan en esta fase y siguen bajo las protecciones existentes. Aún no se crean reportes internos por API ni se habilita su lectura propia.

La audiencia es clasificación, no autorización. B01b conserva la responsabilidad de permitir lectura propia interna a los roles aprobados y gestión global solo a superadmin. No existe constraint SQL entre tablas para comparar audiencias de un FK; la operación existente de asociación valida ambas en backend. B02d debe reutilizar esta regla en cada contrato nuevo.

### Contract finding

**Current behavior:** `POST /suggestions` y `GET /suggestions/my` serializaban la entidad Suggestion y relaciones completas; el frontend usa los campos declarados en `FeedbackEntry`, el perfil `id/username/image` y la descripción del ítem vinculado.

**Problem:** una entidad persistente con nuevos campos de audiencia/área podría ampliar respuestas públicas, y la entidad User incluye datos que el contrato frontend no consume.

**Impact:** backend + frontend.

**Options:** conservar serialización de entidades; proyectar internamente los campos que consume el frontend; coordinar un contrato frontend/backend nuevo.

**Recommendation:** allowlist runtime que conserva los campos usados por el frontend y omite audience, internalArea y datos operativos; la inspección estática del único consumidor API confirmó que no usa los campos excluidos.

**Blocks the current task:** No; las proyecciones explícitas son parte de la protección solicitada y el contrato declarado por el frontend se conserva.

## Compatibilidad histórica y despliegue

La ausencia histórica se resuelve una sola vez en la migración. Se eliminó `resolveAudience`: las filas persistidas son obligatoriamente explícitas y una ausencia o valor desconocido no se interpreta como público durante consultas o escrituras.

El esquema es deliberadamente incompatible con escritores backend antiguos. Procedimiento para cada base destino, aún no ejecutado:

1. Identificar release, aplicación, `DB_NAME`, attachment y ledger exactos. Seguir `.agents/skills/database-migrations`: preflight, conteos/dominio de `Suggestion.category`, backup reciente comprobado y autorización para esa DB y migración.
2. Detener todas las instancias y workers backend que puedan escribir Suggestions o VersionItems. No dejar procesos antiguos activos durante la migración.
3. Aplicar manualmente esta migración desde el artefacto/release correspondiente mientras la API permanece detenida. No desplegar antes código que consulte las columnas nuevas.
4. Verificar ledger, enums, columnas, NOT NULL, ausencia de defaults, constraints, cero nulls y conteos/backfill; comprobar las relaciones y categorías.
5. Desplegar y arrancar exclusivamente el backend nuevo. Validar health, escrituras públicas y endpoints públicos; inspeccionar que las proyecciones no contienen ítems/atributos internos.

No ejecutar esto contra producción desde B02c. Si el up falla dentro del runner transaccional, mantener escritores detenidos, revisar el error y confirmar el esquema/ledger antes de decidir una recuperación; no repetir ni revertir automáticamente. Si la migración quedó aplicada pero falla el nuevo código, no arrancar el backend viejo: omite audience y sus inserts fallarían. Priorizar reparar/desplegar el código nuevo; cualquier restauración o downgrade requiere backup verificado, evaluación de escrituras posteriores y autorización específica. El down incorporado rechaza pérdida de filas internas.

## Dependencias

- **B02d** añade contratos y validación por audiencia, protege la clasificación y la asociación, y aplica D-07 a la preparación de publicación. Sus nuevas operaciones internas se limitan a crear reportes con autorización `riffvalley`/`superadmin`; no abre lecturas internas ni gestión de VersionItem.
- **B02e** completa la matriz de pruebas de integración/aislamiento que queda después de las pruebas focalizadas de B02d: acceso propio/global, intentos de acceso ajeno, fixtures históricos, relaciones cargadas y respuestas públicas. No debe duplicar las validaciones unitarias ya introducidas por B02d ni la prueba PostgreSQL de migración de B02c.
- **B01b** depende del bloque B02 completo y conserva sus permisos editoriales; B02c no los implementa.

## Archivos

- `src/product/audience/audience.ts` — quita el fallback histórico de runtime.
- `src/product/audience/internal-area.ts`, `category-validation.ts` — separa el catálogo reusable de su dependencia en Suggestion y evita un ciclo de imports entre entidades.
- `src/product/suggestions/entities/suggestion.entity.ts`, `src/product/versions/entities/version-item.entity.ts` — columnas enum finales y checks TypeORM, sin defaults.
- `src/migrations/1796154011858-AddDefinitiveAudienceToSuggestionsAndVersionItems.ts` — backfill y constraints finales.
- `src/product/suggestions/suggestions.service.ts`, `src/product/versions/versions.service.ts` — escritores explícitos, compatibilidad del vínculo, filtros y proyecciones.
- `src/product/suggestions/dto/public-suggestion.dto.ts`, DTOs públicos existentes — allowlist de runtime para la respuesta pública de Suggestions.
- `src/**/__tests__/` y `src/migrations/__tests__/add-definitive-audience-to-suggestions-and-version-items.postgres.integration.spec.ts` — invariantes, contratos existentes y prueba PostgreSQL aislada.
- `roadmap.md`, `VER-B02a.md` y este registro — estado y decisión de no mantener fallback.

## Auditoría final y cierre

La revisión focalizada del diff de B02c confirmó:

- `Suggestion.audience` y `VersionItem.audience` son obligatorias, con solo `public`/`internal`; las entidades y la migración no definen defaults.
- `resolveAudience` y todo fallback histórico de audiencia se eliminaron. Los históricos se clasifican una vez mediante backfill a `public`.
- Los escritores activos cubiertos fijan audience en servidor; las actualizaciones cargan la fila y conservan la clasificación. No se hallaron escritores adicionales en código de aplicación, seeds ni rutas alternas.
- El backfill solo añade campos y no altera filas, IDs, contenido, categorías nulas, relaciones Suggestion–VersionItem ni VersionItem–Version. La migración no cambia FKs, cardinalidad o `scope`.
- Los enums y CHECKs de TypeORM coinciden con la migración: categorías públicas o null; categoría pública prohibida en Suggestions internas; áreas de catálogo fijo solo en filas internas. No hay índices nuevos.
- `/versions/public` y `/versions/production/paginated` limitan los joins a ítems públicos en SQL y usan proyección explícita con una defensa adicional en runtime. `/suggestions/my` filtra reportes públicos y su allowlist anula una relación cargada si el ítem asociado fuese interno. Los IDs del resumen también se filtran por audiencia.
- La asociación activa de un reporte con VersionItem compara audiencias; la FK nullable y su `ON DELETE SET NULL` se conservan. No se encontró una segunda ruta de escritura del vínculo.
- El rollback comprueba antes de alterar el esquema que no hay áreas ni filas internas; si existen, se detiene sin borrar esos datos. Los históricos públicos son reconstruibles conforme a la decisión aceptada.
- No se detectaron duplicidades ni fallbacks obsoletos. B02d añadió por separado reglas de contrato/publicación y no altera la migración.

El usuario aceptó el resultado de B02c y autorizó su cierre. No se ejecutó migración en producción ni en otro entorno desplegado.

## Verificaciones

Se ejecutaron con Node 24.22.1 directamente desde binarios/script, porque pnpm falla antes de arrancar con `unable to open database file`.

- Suites focalizadas de audiencia, catálogo, Suggestions y Versions: 6 suites, 67 tests aprobados.
- PostgreSQL 17 desechable local: 1 suite, 1 test de integración aprobado. Cubrió esquema previo, backfill, preservación de IDs/contenido/categoría/scope/FK a versión, NOT NULL, ausencia de defaults, rechazo de audiencia/categoría/área inválidas, áreas indebidas en audiencia pública y rollback seguro/abortado con datos internos.
- Suite unitaria completa: 288 suites y 2.849 tests aprobados; 34 suites y 183 tests omitidos conforme a la configuración existente.
- Typecheck independiente y gate: 0 errores.
- Build de NestJS y control runtime: aprobados; 592 archivos compilados y 27 módulos externos declarados/cargables.
- Gates de integración, estructura, tipado seguro, ESLint, typecheck, build fixture, runtime dependencies y Jest: aprobados. ESLint conserva sus 832 diagnósticos preexistentes; 0 nuevos.
- `git diff --check`: aprobado.
- `pnpm run verify` no pudo iniciar por `unable to open database file`; se ejecutaron directamente con Node 24 los scripts y binarios de todos sus pasos. El primer intento de la suite completa en sandbox falló al abrir listeners HTTP (`listen EPERM`); la repetición fuera del sandbox pasó.
- No se ejecutó ninguna migración en un entorno desplegado.

## Riesgos y límites

La migración bloquea las escrituras de cualquier proceso backend antiguo que siga activo. La coordinación debe detener escritores antes de migrar y arrancar solo el backend nuevo después de verificar esquema. El CHECK de categorías puede detectar valores históricos ajenos al catálogo público; el preflight debe medirlos y cualquier valor inesperado requiere decisión antes de aplicar, no conversión automática. La prueba usa una base local desechable y no sustituye el preflight del esquema/datos de cada destino.

El `verify` general omite la suite PostgreSQL cuando `VER_B02C_POSTGRES_TEST_URL` no está configurada. Para el cierre se repitió después en un contenedor PostgreSQL 17 local, temporal y sin volumen persistente: 1 suite/1 test aprobados. No se conectó a ninguna base desplegada. La validación de publicación con ámbitos mezclados se implementa y prueba en B02d, sin modificar la migración.
