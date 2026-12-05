# VER-B03d — Borrado transaccional de ítems y aportaciones

**Estado:** COMPLETADA Y CERRADA por aceptación del usuario el 2026-12-05.
**Checkout backend:** `/home/tottibero/workspaces/riffvalley/riffvalley-app-back-ver-b01a`.
**Rama/PR/base:** `feat/ver-versions-management` / #224 hacia `main` / `main`.
**Dependencias:** VER-00 D-11, VER-B01, VER-B02, VER-B03a, VER-B03b y VER-B03c aceptadas y cerradas. B03c quedó COMPLETADA Y CERRADA por aceptación del usuario el 2026-12-02.

## Alcance implementado

- El borrado público existente elimina ítems de Backlog y de versiones no publicadas. Reutiliza `assertPublicVersionWritable`, por lo que un ítem público de una versión en producción se rechaza antes de modificar aportaciones.
- Se añade `DELETE /versions/internal/items/:itemId`, protegido por `superadmin`, para borrar ítems internos; también permite ítems asociados a versiones publicadas.
- Ambas operaciones comparten una transacción de TypeORM: actualizan todas las Suggestions vinculadas (`versionItemId = null`, estado `in_progress`, que representa Pendiente) y luego eliminan el ítem. Si cualquiera de esas escrituras falla, TypeORM revierte ambas.
- La actualización afecta únicamente al vínculo y al estado. Título, descripción, audiencia, motivo de rechazo y demás contenido de las aportaciones se conservan. No cambia la desvinculación manual de Suggestions.
- No se añade migración ni se inicia B04. VER-B03 queda COMPLETADO Y CERRADO; VER-B04 sigue pendiente.

## Pruebas y verificaciones

- Tests focalizados de controller, service e integración PostgreSQL: 3 suites, 16 tests aprobados con Node 24.22.1. La integración usa la base local aislada `ver_b03d_test`, retirada después de la ejecución. Cubre varias aportaciones en `done`, `rejected` e `in_progress`, conservación del contenido, eliminación pública no publicada, eliminación interna en versión publicada, rechazo de público publicado y rollback inducido al fallar el borrado del ítem.
- `pnpm run verify`: aprobado. 290 suites / 2.907 tests aprobados, 40 suites / 198 tests omitidos por skips/condiciones existentes y 2 snapshots aprobados; build de 599 archivos. No se repitió la integración PostgreSQL de B03d: el verify corrió sin URL de PostgreSQL.
- Typecheck (`tsc --noEmit --incremental false`): aprobado con Node 24.22.1.
- ESLint sin autocorrección sobre todos los archivos TypeScript modificados y gate global: aprobado; 832 diagnósticos históricos, 0 nuevos.
- `git diff --check`: aprobado.

## Archivos

- `src/product/versions/versions.service.ts` — borrado transaccional compartido por audiencia y validación existente para protección pública.
- `src/product/versions/versions.controller.ts` — ruta DELETE interna con autorización `superadmin`.
- `src/product/versions/__tests__/versions.controller.spec.ts` y `__tests__/versions.logic.spec.ts` — contrato de ruta/rol; la protección de borrado publicada queda verificada en la integración transaccional.
- `src/product/versions/__tests__/version-items-deletion.postgres.integration.spec.ts` — integración PostgreSQL para persistencia, contenido y rollback.
- `roadmap.md` y este registro.

No se ejecutaron de nuevo las integraciones PostgreSQL focalizadas aprobadas al revisar B03d. No se realizó merge ni despliegue. B04 sigue pendiente.
