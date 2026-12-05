# VER-B03c — Prioridad histórica y protección de publicación

**Estado:** COMPLETADA Y CERRADA por aceptación del usuario el 2026-12-02.
**Checkout backend:** `/home/tottibero/workspaces/riffvalley/riffvalley-app-back-ver-b01a`.
**Rama/PR/base:** `feat/ver-versions-management` / #224 hacia `main` / `main`.
**Dependencias:** VER-00 D-01–D-20, VER-B01, VER-B02, VER-B03a y VER-B03b aceptadas y cerradas.

## Alcance implementado

- Las respuestas de Versions proyectan la prioridad histórica persistida `suggestion` como `low`. La proyección crea una respuesta con el valor `low`; no muta la entidad ni reescribe los datos guardados.
- Las listas públicas e internas, las respuestas de ítem individual y los ítems incluidos en respuestas de versiones usan la misma proyección, de modo que el agrupamiento existente por prioridad recibe `low` y sitúa los históricos bajo Baja.
- La creación pública rechaza `suggestion` en el DTO y en la validación del servicio; la creación interna ya usa su allowlist. Las actualizaciones aún permiten conservar `suggestion` en una fila histórica y no permiten asignarlo a otra fila.
- La inmutabilidad de ítems públicos de versiones publicadas sigue usando la validación central `assertPublicVersionWritable` en creación, edición, movimiento y borrado. Los ítems internos conservan la edición/asociación con versiones publicadas ya aprobada en B03b.

## Pruebas y verificaciones

- Jest focalizado: 3 suites / 48 tests aprobados (`versions.logic`, `version-item-contracts`, `versions.service`). Incluye proyección para el agrupamiento por prioridad y confirmación de que la prioridad persistida sigue siendo `suggestion`, rechazo DTO de altas, las protecciones públicas de publicación y edición de ítems internos vinculados a versiones publicadas.
- Typecheck (`tsc --noEmit --incremental false`): aprobado con Node `24.22.1`.
- ESLint sin autocorrección sobre todos los archivos TypeScript modificados: aprobado.
- `git diff --check`: aprobado.
- Los comandos `pnpm` no pudieron iniciar por `ERR_SQLITE_ERROR` al abrir la base local de pnpm en este entorno; se ejecutaron Jest, TypeScript y ESLint con sus binarios locales instalados. No se ejecutaron la suite completa, build ni PostgreSQL.

## Archivos

- `src/product/versions/versions.service.ts` — proyección central, sin cambiar persistencia, para respuestas de ítems y versiones que los incluyen.
- `src/product/versions/dto/create-version-item.dto.ts` y `dto/update-version-item.dto.ts` — allowlist de prioridad para altas; updates conservan validación compatible con históricos y el servicio limita la preservación a los que ya tenían `suggestion`.
- `src/product/versions/__tests__/versions.logic.spec.ts`, `__tests__/version-item-contracts.spec.ts` y `__tests__/versions.service.spec.ts` — proyección/agrupamiento, persistencia histórica, DTO y respuesta de versión.
- `roadmap.md` y este registro — protocolo del checkout/PR y estado de B03c.

## Fuera de alcance

B03d (borrado/desvinculación transaccional de Suggestions) no se inició. B03c no requiere migración ni cambio de esquema y no modifica frontend. La protección de ítems públicos publicados continúa usando `assertPublicVersionWritable`; los internos vinculados a versiones publicadas permanecen editables según B03b.
