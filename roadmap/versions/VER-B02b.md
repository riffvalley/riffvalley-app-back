# VER-B02b — Catálogo de categorías internas

**Estado:** COMPLETADA Y CERRADA el 2026-12-01, con aceptación explícita del usuario. La propuesta de B02c queda supersedida por la decisión posterior de migración definitiva, registrada en VER-B02c.
**Base:** rama `feat/ver-versions-management`; VER-B02a cerrada en `c5b708a9cb2d5c637cc45d4120700b84e5157dc2`.
**Fuente funcional canónica:** [VER-00](https://github.com/riffvalley/riffvalley-app-front/blob/beta/roadmap/versions/VER-00.md), D-05. Este registro documenta la implementación backend de B02b, sin duplicar la especificación.
**Dependencias:** VER-B02a completada; B02c pendiente. No se habilita la creación de reportes internos.

## Inspección y decisión

El catálogo público existente es `SuggestionCategory` en `Suggestion`, con nueve valores y categorías históricas `null`. No se encontró una definición compartida de catálogo que pudiera reutilizarse. El mismo campo público no debe representar las áreas internas: VER-00 define `Suggestion.category` para el flujo público y un campo opcional separado `internalArea` tanto en `Suggestion` como en `VersionItem` para el flujo interno.

Se añade `InternalArea` en `src/product/audience/internal-area.ts`, junto a las reglas de audiencia ya compartidas, porque sus validadores se deben poder reutilizar desde contratos futuros de ambos dominios. La definición es un enum fijo con etiquetas de presentación separadas. No se crea un registro editable, módulo Nest ni abstracción genérica.

| Identificador estable | Etiqueta |
|---|---|
| `editorial` | Editorial |
| `wiki` | Wiki |
| `editorial_calendar` | Calendario editorial |
| `importers` | Importadores |
| `administration` | Administración |
| `catalog` | Catálogo |
| `infrastructure` | Infraestructura |
| `other` | Otros |

## Validación y compatibilidad

- `isInternalArea` acepta únicamente los ocho IDs internos.
- `isPublicSuggestionCategory` reutiliza, sin copiar, los nueve valores actuales de `SuggestionCategory`.
- `isCategoryCompatibleWithAudience` elige el catálogo por `Audience`: no permite un área interna bajo audiencia pública ni una categoría pública bajo audiencia interna. Audiencia desconocida o categoría desconocida se rechazan.
- El identificador `other` existe en los dos catálogos; el `Audience` determina qué catálogo se valida. En persistencia seguirá separado por columna: `category` pública frente a `internalArea` interna.
- `null`/ausencia es compatible con audiencia válida: conserva reportes públicos históricos sin categoría y no decide unilateralmente la obligatoriedad futura de `internalArea`. Los contratos deberán imponer requerido/optional según la operación y la decisión posterior.
- Valores libres como `scope` o `editorial-internal-label` no son IDs y no se infieren ni convierten.
- B02b solo prepara validadores puros. No incorpora los campos a entidades/DTOs ni cambia la posibilidad de crear reportes internos.

## Persistencia y propuesta concreta para B02c

No se modificaron entidades, migraciones, datos ni `synchronize`; no se ejecutó una migración. Propuesta de esquema para la siguiente fase:

1. Añadir a `suggestion` y `version_item` una columna `audience varchar(8)` inicialmente nullable; backfill explícito de todas las filas existentes a `public` (sin inferir por `scope`, texto, categoría o estado); usar `DEFAULT 'public'` temporal y `NOT NULL` para mantener los escritores legacy durante el rollout.
2. Añadir un `CHECK` por tabla que limite `audience` a `public`/`internal`.
3. Añadir `internalArea varchar(30) NULL` a ambas tablas. Un `CHECK` admite únicamente los ocho IDs cuando no es nulo y requiere `audience='internal'` para cualquier valor no nulo. No exigir `internalArea` para filas internas en esta migración. En `suggestion`, otro `CHECK` impide combinar audiencia interna con `category` pública; la columna `category` y sus nueve valores/`NULL` históricos quedan intactos.
4. Mantener sin cambios la FK `suggestion.versionItemId → version_item.id` con `ON DELETE SET NULL` y la relación opcional `version_item → version`. La igualdad de audiencias entre un reporte y su ítem destino se valida en servicio/transacción en B02d; no usar `scope`, una tabla nueva ni triggers.
5. Sin índices nuevos por intuición. No ampliar ni alterar el catálogo público ni reescribir sus filas.

Para respetar el despliegue con `synchronize=false` y `migrationsRun=false`, B02c debe separar el rollout: primero una entrega compatible que añada solo el archivo de migración, sin propiedades de entidad usadas en consultas; desplegarla y aplicar la migración manualmente en cada DB tras preflight, backup y autorización específica; luego otra entrega que registre las columnas en TypeORM y asigne `public` explícitamente en todos los escritores existentes. Cuando ya no quede ninguna instancia legacy y cada escritura envíe audiencia explícita, una migración posterior elimina el default temporal; esto hace fallar de forma cerrada las escrituras nuevas que omitan audiencia. Los endpoints internos y filtros que consuman esos campos permanecen deshabilitados hasta B02d/B01b. Ninguna migración se ejecuta en B02b. Una reversión que ya haya almacenado `internalArea` perdería esos datos; no revertir automáticamente y preparar recuperación explícita antes de aplicar.

El preflight de B02c deberá revisar los conteos de filas, dominios actuales de `Suggestion.category`, compatibilidad de datos, release/base exacta, ledger y backup recuperable. La migración se probará en base PostgreSQL aislada y sus invariantes se verificarán después de ejecutarla; ese trabajo no forma parte de este cambio.

## Archivos

- `src/product/audience/internal-area.ts` — catálogo, etiquetas, type guards y validador audiencia/categoría reutilizable.
- `src/product/audience/__tests__/internal-area.spec.ts` — valores, unicidad, compatibilidad, nulos históricos e independencia de `scope`.
- `roadmap.md` — índice de VER-B02b.
- `roadmap/versions/VER-B02b.md` — este registro y propuesta de B02c.

## Verificaciones

- Node `24.22.1`.
- Pruebas focalizadas de audiencia, catálogo y proyección pública: 3 suites, 52 tests aprobados.
- Typecheck: 0 errores, 0 nuevos, 0 obsoletos y 0 duplicados.
- ESLint: 832 diagnósticos del baseline, 0 nuevos, 0 obsoletos y 0 duplicados.
- Tipado seguro: 5 hallazgos del baseline, 0 nuevos, 0 obsoletos y 0 duplicados.
- Estructura: 48 módulos, 9 hallazgos del baseline, 0 nuevos y 0 obsoletos.
- `nest build`: aprobado; control runtime: 589 archivos compilados y 27 módulos externos declarados/cargables.
- Pasaron las pruebas de los controles de integración, estructura, tipos, ESLint, typecheck, build, Jest y runtime dependencies.
- `git diff --check`: aprobado.
- `pnpm run verify` volvió a fallar antes de iniciar por `unable to open database file`; se ejecutaron directamente con Node 24 los gates, sus pruebas de control, el build y las suites focalizadas. No se conectó PostgreSQL ni servicios externos.

## Riesgos y límites

La validez de categoría es una regla de dominio disponible para futuros DTOs; B02b no la conecta a endpoints ni autoriza acceso. La aceptación de `null` para audiencia válida preserva historial/optionalidad, pero no define requiredness final. El `other` común exige conservar la selección de catálogo por audiencia y columnas separadas en el esquema.
