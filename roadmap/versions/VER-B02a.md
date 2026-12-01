# VER-B02a — Modelo de audiencia pública e interna

**Estado:** COMPLETADA Y CERRADA el 2026-12-01, con aceptación explícita del usuario. B02b está cerrada y B02c está en revisión; B02c retiró la compatibilidad runtime de clasificación ausente al introducir el esquema definitivo.
**Nota de estado:** las descripciones de persistencia y dependencias que siguen son el plan de B02a tal como existía al cerrarse; B02c las reemplaza por el modelo definitivo documentado en su propio registro.
**Base:** rama backend `feat/ver-versions-management`, con B01a (`80449af13150ca3c853c9a9f71444c8b162aced7`) y su cierre documental (`4a5dc49437480bea674e545e0ae64ee106735141`).
**Fuente funcional canónica:** [VER-00 canónica](https://github.com/riffvalley/riffvalley-app-front/blob/beta/roadmap/versions/VER-00.md), decisiones D-01–D-20. Este registro cubre solo la implementación de B02a y no duplica esas reglas.
**Dependencia:** VER-B01a completada. B01b continúa bloqueada hasta VER-B02 completa.

## Inspección

Se revisaron `Suggestion`, `VersionItem` y `Version`, sus enumeraciones, DTOs, relaciones, módulos, servicios, migraciones de creación y de categoría, además de las proyecciones públicas añadidas por B01a.

- `Suggestion.versionItemId` es nullable y tiene FK `ON DELETE SET NULL`; su relación `ManyToOne` permite cero o un ítem por aporte y varios aportes por ítem. No se requiere una tabla intermedia ni otra entidad.
- `VersionItem.version` es nullable y `ManyToOne`; `Version` conserva su colección `OneToMany`. No se altera esta relación.
- `scope` es texto opcional de `VersionItem`; se conserva sin cambios y no participa en clasificación ni autorización.
- Las categorías de `Suggestion`, el tipo, prioridad y estado existentes conservan sus significados. El catálogo interno acordado en D-05 es B02b.
- Los DTOs actuales no incluyen audiencia. Agregar columnas TypeORM antes de la migración dejaría metadata incompatible con el esquema; agregar contratos de creación/edición ahora también adelantaría B02d.
- Las rutas públicas de versiones usan la proyección allowlist `PublicVersion`/`PublicVersionItem` con `id`, `type` y `description` de cada ítem. La prueba existente cubre la exclusión de campos operativos; se amplía para comprobar que tampoco serializa una clasificación interna no declarada en la allowlist.

No se consultaron bases de datos ni entornos desplegados. No se encontró evidencia técnica o documental de que filas históricas deban considerarse internas: VER-00 establece que el sistema previo no diferenciaba ámbitos. El uso de texto libre en `scope` y fixtures con etiquetas como `editorial-internal-label` no es evidencia de audiencia y no se usa para inferirla.

## Puntos de impacto identificados

La audiencia afectará estos puntos al completar el bloque B02, sin cambiarlos en B02a:

- Persistencia: propiedades de `Suggestion` y `VersionItem`, columnas/defaults/backfill/restricciones de las migraciones existentes; el vínculo actual debe exigir audiencias iguales.
- Suggestions: DTOs de alta/edición/consulta; `SuggestionsService` al crear, filtrar listas propias/globales, calcular conteos, leer relaciones y validar asociación de item. Los filtros propios deben seguir derivando al titular de sesión.
- Versions: DTOs y operaciones de crear/actualizar/consultar ítems, incluyendo backlog, versión, ítems actuales y los flujos administrativos; las relaciones opcionales actuales se conservan.
- Contratos públicos: antes de ejecutar la allowlist `toPublicVersion`, filtrar ítems por audiencia pública en `/versions/public` y `/versions/production/paginated`; los contratos de versión/latest deben seguir omitiendo tareas internas y metadatos de audiencia.
- Publicación: validación, notas y cualquier contador debe considerar solo ítems públicos; internos abiertos no bloquean la publicación (D-07).
- Autorización: el enum no autoriza acceso. Las consultas internas propias y globales se implementan con D-01 en B01b, que espera B02 completa.

## Modelo implementado y límites de persistencia

Se introdujo `Audience` con los valores exactos `public` e `internal`, junto con validación de valores de ejecución, una resolución transitoria de ausencias históricas y comparación segura de audiencias para un vínculo.

`resolveAudience(null | undefined)` interpreta únicamente una clasificación ausente como `public`, para representar compatibilidad histórica. Un valor desconocido devuelve `null`; nunca se transforma silenciosamente en público. Las asociaciones solo son compatibles si ambos valores pertenecen al enum y coinciden.

La resolución temporal de audiencia ausente a pública se eliminó en B02c. El único tratamiento histórico fue el backfill de una vez en la migración; cada fila persistida debe tener ahora un valor no nulo válido. Los valores ausentes/desconocidos fallan cerrados en runtime y nunca se convierten automáticamente en públicos.

En B02a la clasificación era un modelo de dominio puro compartido por los dos dominios; se difirieron las propiedades TypeORM para mantener el estado de ese commit compatible con el esquema. B02c las incorporó con la migración definitiva, sin defaults ni compatibilidad legacy en runtime. B02a por sí sola no podía crear ni consultar filas internas persistidas.

La definición compartida vive en `src/product/audience/` como responsabilidad transversal acotada; no crea un módulo Nest, providers ni infraestructura. B02d podrá reutilizar la misma enum en DTOs y B02c en la definición de columnas. La regla de asociación se entrega como función pura para validación de dominio; su aplicación en los servicios/contratos se completa en B02d.

## Privacidad y compatibilidad

- La audiencia complementa la autorización; no concede acceso por sí misma. D-01 sigue reservando consulta propia interna a `riffvalley`/`superadmin` y gestión global a `superadmin`.
- Las consultas públicas futuras deben seleccionar solo audiencia explícitamente `public`; valores ausentes/desconocidos no deben incluirse como fallback de consulta. La resolución a público de filas legacy corresponde al backfill controlado de B02c.
- Las asociaciones deben comparar audiencia de aporte e ítem en backend; el cliente no puede imponer esa compatibilidad.
- Los contratos públicos deben seguir usando proyecciones explícitas y además filtrar ítems internos antes de proyectar. B02a conserva la allowlist de B01a y no usa spread de entidades.
- B02c debe incorporar columnas aditivas no nulas con default/backfill `public`, validar conteos e invariantes y dejar un esquema compatible con el código que se despliegue. La migración no se genera ni ejecuta en B02a.
- No se activó `synchronize`, no se modificó esquema y no se ejecutaron migraciones.

## Dependencias de B02b–B02e

- **B02b — Categorías internas:** catálogo cerrado de D-05, con IDs estables e independiente de las categorías públicas. No cambia `Audience` ni redefine `scope`.
- **B02c — Compatibilidad y migraciones:** añadir columnas persistentes a `Suggestion` y `VersionItem`, backfill/default público para históricos y documentar preflight/verificación; no ejecutar en entornos.
- **B02d — Contratos y validaciones:** exponer audience donde corresponda, validar valores, aplicar consultas y permisos por audiencia, rechazar vínculos incompatibles y mantener filtros/allowlists públicos.
- **B02e — Pruebas:** cubrir contratos completos, aislamiento propio/global, datos históricos/backfill, categorías, asociaciones, filtros y ausencia de filtraciones.

La división B02a–B02e se conserva con una precisión: B02a implementa el vocabulario y las reglas puras sin metadatos de persistencia; B02c incorpora entidades TypeORM y migración de manera coordinada. Esta secuencia evita dejar el estado intermedio inconsistente descrito en VER-00.

## Archivos

- `src/product/audience/audience.ts` — enum y reglas puras compartidas.
- `src/product/audience/__tests__/audience.spec.ts` — valores válidos/desconocidos, compatibilidad legacy y regla de vínculo.
- `src/product/versions/__tests__/versions.service.spec.ts` — regresión de la proyección pública explícita ante un valor interno no listado.
- `roadmap.md` — índice de la subtarea.
- `roadmap/versions/VER-B02a.md` — este registro.

## Verificaciones

- Node `24.22.1`.
- Suites focalizadas de audiencia y proyección pública: 2 suites, 20 tests aprobados.
- Suites unitarias completas: 287 suites aprobadas, 33 suites excluidas, 2.815 tests aprobados y 182 omitidos. Se ejecutaron con permiso para listeners HTTP locales; no se usó PostgreSQL ni servicios externos.
- Pruebas de los quality gates de integración, estructura, tipos, ESLint, typecheck, build, runtime dependencies y Jest: aprobadas.
- Gate estructural: 48 módulos, 9 hallazgos del baseline, 0 nuevos y 0 obsoletos.
- Gate de tipado seguro: 5 hallazgos del baseline, 0 nuevos, 0 obsoletos y 0 duplicados.
- ESLint: 832 diagnósticos del baseline, 0 nuevos, 0 obsoletos y 0 duplicados. No se corrigió deuda preexistente.
- Typecheck: 0 errores, 0 nuevos, 0 obsoletos y 0 duplicados.
- `nest build`: aprobado; control de dependencias runtime: 588 archivos compilados y 27 módulos externos declarados/cargables.
- `git diff --check`: aprobado.
- `pnpm run verify` no pudo iniciar: pnpm reportó `unable to open database file`. Para completar los mismos gates se ejecutaron directamente sus scripts con Node 24, y la suite Jest en serie. La primera llamada a pnpm materializó las dependencias desde el store local; no cambió archivos versionados.

## Riesgos y límites

La base de dominio no separa todavía resultados internos persistidos ni introduce filtros de audiencia en consultas; no debe interpretarse como autorización para habilitar entradas internas. B02c debe preceder a cualquier código que dependa de columnas nuevas; B02d/e deben verificar que las consultas excluyen datos internos antes de habilitar creación o consumo interno. La evidencia histórica disponible es documental/estática y no sustituye una inspección autorizada de datos, que pertenece al preflight de B02c.
