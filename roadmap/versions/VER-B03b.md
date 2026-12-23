# VER-B03b — Transiciones y reglas por audiencia

**Estado:** COMPLETADA Y CERRADA por aceptación explícita del usuario el 2026-12-02.
**Checkout backend:** `/home/tottibero/workspaces/riffvalley/riffvalley-app-back-ver-b01a`.
**Rama/base/upstream:** `feat/ver-versions-management` / `main` / `origin/feat/ver-versions-management`.
**Referencia inicial:** `c3d1fdf2e6fa23245aa28a08f149eef62cd711e0`.
**Dependencias:** VER-00 D-01–D-20, VER-B01, VER-B02 y VER-B03a aceptadas y cerradas.

## Contratos implementados

Las rutas existentes y sus permisos se conservan. Todas las lecturas y escrituras administrativas de Versions siguen bajo `superadmin`; el flujo público usa solo `audience=public` y el interno solo `audience=internal`. Los DTOs no aceptan `audience`, por lo que la clasificación continúa siendo inmutable. No se añadieron endpoints ni operaciones Git/despliegue.

| Operación | Contrato B03b |
| --- | --- |
| `PATCH /versions/items/:itemId` y `PATCH /versions/:versionId/items/:itemId` | Aceptan cualquier transición pública dentro de una versión no publicada; validan estado efectivo, rama y versión antes de guardar. |
| `PATCH /versions/internal/items/:itemId` | Acepta `state: todo\|in_progress\|done`; no acepta `in_review`, `audience` ni `internalArea` fuera de su DTO existente. |
| `POST /versions/items` | Crea exclusivamente en Backlog (`version=null`, `state=todo`); rechaza un estado posterior explícito. |
| `POST /versions/:versionId/items` | Crea en una versión no publicada; permite cualquier estado público si la rama de destino es válida. |
| `PATCH` público con `version` | Asigna desde Backlog a una versión no publicada; al usar `version=null`, reinicia a `todo`. Un estado explícito incompatible con Backlog se rechaza. |
| `PATCH` interno con `versionId` | Asocia o desasocia sin cambiar el estado, salvo que se envíe `state` explícitamente. No exige versión y admite versiones publicadas. |

Los cambios de estado, rama, versión y responsables de cada ítem se guardan en una única llamada a `Repository.save` para la misma fila. El movimiento no crea otra fila, no altera el ID ni toca vínculos con `Suggestion`.

## Matrices de transición

**Público:** persiste la enum existente y permite cualquier celda de origen a destino, siempre en una versión no publicada. No se exige estado intermedio.

| Desde \ Hacia | `todo` | `in_progress` | `in_review` | `done` |
| --- | --- | --- | --- | --- |
| `todo` | Sí | Sí | Sí | Sí |
| `in_progress` | Sí | Sí | Sí | Sí |
| `in_review` | Sí | Sí | Sí | Sí |
| `done` | Sí | Sí | Sí | Sí |

Backlog es el caso público sin versión: solo admite `todo`. Se puede entrar a una versión no publicada desde cualquier elemento del Backlog, con o sin cambio de estado simultáneo. Volver de una versión no publicada al Backlog es posible desde los cuatro estados y siempre deja `version=null` y `state=todo`.

**Interno:** reutiliza `DevState` persistido, sin agregar estado a la base.

| Desde \ Hacia | `todo` — Pendiente | `in_progress` — En progreso | `done` — Completado |
| --- | --- | --- | --- |
| `todo` | Sí | Sí | Sí |
| `in_progress` | Sí | Sí | Sí |
| `done` | Sí | Sí | Sí |

Los estados de actualización internos excluyen `in_review`. La consulta del tablero interno ya no agrupa `in_review` dentro de En progreso. No había necesidad histórica demostrada para esa proyección: antes de crear ítems internos en B03a, la migración B02c marcó todas las filas existentes como públicas; la creación interna de B03a inicializa en `todo` y no ofrecía cambios de estado. Por tanto, no hay transición/migración de datos que mantener.

## Reglas de rama Git

| Audiencia y estado | Rama |
| --- | --- |
| Pública en Backlog (`version=null`) o `todo` | Opcional |
| Pública `in_progress`, `in_review` o `done` | Obligatoria |
| Interna, cualquiera de los tres estados | Opcional |

Si se proporciona, la rama debe tener entre 1 y 200 caracteres, sin espacios/control, separadores vacíos, `..`, `@{`, caracteres de ref prohibidos, componente que empiece por punto, sufijo `.lock`, punto final ni prefijo `-`. La comprobación es sintáctica local; no consulta Git ni comprueba que la rama exista. `null` representa ausencia. No se introducen defaults, cadenas vacías ni placeholders. La regla se aplica en todos los escritores disponibles: creación de versión con ítems, creación pública y actualizaciones públicas/internas. En los estados públicos que la exigen se valida la combinación efectiva antes de persistir, así que el cliente puede enviar rama y estado juntos; eliminar una rama requerida falla.

## Movimientos de Backlog y protecciones

- Asignar un público sin versión a una versión en desarrollo conserva sus metadatos y solo cambia los campos incluidos por el cliente.
- Volver al Backlog conserva rama, prioridad (incluido el histórico `suggestion`), responsables, descripción, scope y demás metadatos; mantiene el identificador original y todos los vínculos a Suggestions.
- Se conserva la protección B03a para ítems públicos cuyo origen o destino sea una versión `en_produccion`; los endpoints públicos de creación, edición, movimiento y borrado no pueden alterar su histórico.
- Los internos sí pueden actualizarse y cambiar de versión aunque esté publicada, y pueden completarse sin versión ni rama.
- No se cambia ni proyecta la prioridad histórica `suggestion`; su proyección como Baja queda para B03c.

## Integridad, seguridad y alcance

La audiencia se fija en los servicios de creación y los updates buscan por audiencia exacta; ningún DTO permite cambiarla. El controller conserva `@Auth(superadmin)` en los endpoints administrativos. Todas las combinaciones se validan antes de `save`; la modificación de una entidad actualiza versión, estado, rama y asignaciones juntas. El vínculo `Suggestion.versionItemId` no participa en el movimiento y permanece intacto. No se encontraron otros escritores API de `VersionItem` fuera de `VersionsService`; el endpoint público genérico sigue limitado al público y el update interno es dedicado.

No se necesitó migración: B03a ya dejó `branch` nullable. No se ejecutó migración ni se conectó a datos desplegados. No se modificó frontend, no se creó infraestructura y no se hizo commit, push, merge ni despliegue.

## Compatibilidad y dependencias frontend

Las rutas, sobres y arrays existentes no cambian. El frontend actual de gestión pública todavía puede exigir rama en formularios de Backlog/Por hacer y declara `branch` como `string` opcional aunque la API puede devolver `null`; VER-F03/VER-F05 ya tienen pendiente permitir ausencia y tipar `string | null`.

La gestión interna aún necesita consumir el nuevo `PATCH /versions/internal/items/:itemId` enviando los valores persistidos `todo`, `in_progress` y `done`. No debe enviar `in_review`. No se verificó ni modificó un cliente frontend para este nuevo payload.

## Archivos modificados

- `src/product/versions/versions.service.ts` — invariantes de branch, combinaciones público/Backlog, transiciones internas y filtro interno.
- `src/product/versions/dto/update-internal-version-item.dto.ts` — campo `state` con allowlist de los tres estados internos.
- `src/product/versions/__tests__/version-item-contracts.spec.ts` — contratos aceptados y rechazados del DTO interno.
- `src/product/versions/__tests__/versions.logic.spec.ts` — matrices y reglas de transición, rama y movimiento.
- `src/product/versions/__tests__/version-items-transitions.postgres.integration.spec.ts` — persistencia, relaciones, atomicidad por fila y protección de histórico con PostgreSQL temporal.
- `roadmap.md` y este registro.

## Pruebas y resultados

- Pruebas focalizadas VersionItem y Suggestions: 6 suites aprobadas / 68 tests aprobados; 4 suites PostgreSQL quedaron omitidas en esa ejecución general porque no tenían URL de prueba.
- Matrices/contratos focalizados después del ajuste de Backlog: 2 suites / 38 tests aprobados.
- PostgreSQL 17 temporal `ver_b03b_test`: 1 suite / 4 tests aprobados. Verificó asignación del Backlog en una fila, retorno desde estado activo a `todo` conservando ID/metadatos/responsables y dos Suggestions asociadas, avance y desasociación interna de versión publicada sin reinicio, y rechazo sin escritura de una mutación pública publicada. El contenedor local se elimina al terminar las comprobaciones.
- `pnpm run verify`, Node `24.22.1` y pnpm `11.28.7`: aprobado; 290 suites/2.906 tests pasaron, 39 suites/194 tests omitidos por skips/condiciones existentes y 2 snapshots aprobados. Build: 599 archivos; 27 dependencias externas declaradas y cargables.
- Quality gates: estructura 48 módulos, 9 hallazgos históricos y 0 nuevos; tipado seguro 5 históricos y 0 nuevos; ESLint 832 históricos y 0 nuevos; typecheck 0 errores. Gates y pruebas de control aprobados.
- `git diff --check`: aprobado.

## Defectos encontrados y corregidos

1. La proyección de `in_review` como En progreso en el tablero interno era una compatibilidad sin filas históricas que la justificaran. Se retiró y el filtro interno ahora consulta solo `in_progress`.
2. La creación pública en Backlog ignoraba silenciosamente un `state` posterior y lo convertía en `todo`. Ahora rechaza esa combinación explícita antes de persistir; Backlog sigue inicializando en `todo` si se omite estado.
3. La regla de rama pública solo comprobaba presencia, no sintaxis. Se añadió validación local de formato a todos los escritores y se conserva la obligatoriedad condicional por estado.

No se corrigió deuda ajena al alcance ni se alteraron baselines.

## Pendientes

- **B03c:** auditoría completa del histórico y proyección definitiva de `suggestion` como Baja; debe conservar la protección pública publicada ya centralizada.
- **B03d:** borrado y desvinculación transaccionales de Suggestions.
- **Frontend VER-F03/VER-F05:** rama opcional y tipo nullable; el tablero interno debe enviar los tres estados definitivos.

VER-B03 permanece abierto. B03b queda **COMPLETADA Y CERRADA** por aceptación explícita del usuario el 2026-12-02; B03c/B03d no se iniciaron.
