# VER-B04a — Crear ítems desde reportes

**Estado:** COMPLETADA Y CERRADA por aceptación del usuario el 2026-12-05.
**Rama/PR/base:** `feat/ver-versions-management` / PR #224 hacia `main` / `main`.
**Dependencias:** VER-00 D-02/D-06, VER-B01b, VER-B02 y VER-B03 aceptadas y cerradas.

## Alcance implementado

- `POST /suggestions/:id/version-item/public` permite a `superadmin` crear un ítem público desde un reporte público y colocarlo en el Backlog o en la versión `en_desarrollo` indicada por `versionId`.
- `POST /suggestions/:id/version-item/internal` permite a `superadmin` crear un ítem interno desde un reporte interno; `versionId` es opcional y conserva las validaciones del DTO interno existente.
- Se reutilizan los DTOs y reglas de creación de ítems existentes. El DTO público derivado solo añade `versionId`; no se altera el DTO común de creación.
- La creación del ítem y el vínculo `Suggestion.versionItemId` se guardan en la misma transacción. El vínculo no cambia el estado ni el contenido original del reporte.
- La transacción bloquea el reporte para impedir dos creaciones concurrentes. Si ya tiene ítem, la operación falla con conflicto y conserva el vínculo. Las audiencias incompatibles se rechazan y no se sustituye ningún vínculo previo.
- Los ítems públicos creados desde reportes solo pueden ir al Backlog o a la versión en desarrollo. Los ítems internos pueden quedar sin versión o asociarse a una versión existente.
- VER-B04a queda cerrada; VER-B04b permanece pendiente y no iniciada.

## Verificaciones

- Jest focalizado: 3 suites, 45 tests aprobados para autorización de controller, validación de DTOs y reglas de Versions.
- Integración PostgreSQL en `ver_b04a_test`: 1 suite, 5 tests aprobados; comprueba público en Backlog y versión de desarrollo, interno con y sin versión, rechazo de audiencias incompatibles, protección del vínculo existente y rollback si falla la escritura del reporte. La base local temporal se eliminó tras la ejecución.
- `pnpm exec tsc --noEmit --incremental false`: aprobado.
- ESLint `--no-fix` sobre los archivos TypeScript modificados: aprobado.
- `git diff --check`: aprobado.
- No se ejecutaron la suite completa ni build. No se esperó al CI remoto; no se hizo merge ni despliegue.

## Archivos

- `src/product/versions/versions.service.ts` — construcción reutilizada de ítems y flujo transaccional de creación/vínculo.
- `src/product/versions/dto/create-version-item-from-suggestion.dto.ts` — DTO público que extiende el validador de creación existente con la versión opcional.
- `src/product/suggestions/suggestions.controller.ts` y `src/product/suggestions/suggestions.module.ts` — rutas administrativas y composición del servicio.
- `src/product/versions/__tests__/version-item-from-suggestion.postgres.integration.spec.ts` — persistencia, audiencias, vínculos existentes y rollback transaccional.
