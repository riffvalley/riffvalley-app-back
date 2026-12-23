# VER-B03a — Backlog y contratos de ítems

**Estado:** COMPLETADA Y CERRADA por aceptación explícita del usuario el 2026-12-02.
**Checkout backend:** `/home/tottibero/workspaces/riffvalley/riffvalley-app-back-ver-b01a`.
**Rama/base/upstream:** `feat/ver-versions-management` / `main` / `origin/feat/ver-versions-management`.
**Dependencias:** VER-00 D-01–D-20, VER-B01 y VER-B02 aceptadas y cerradas.

## Contratos administrativos

El prefijo global es `/api`; todas las rutas siguientes requieren sesión y `superadmin`.

| Método y ruta | Contrato |
| --- | --- |
| `GET /versions/items` | Backlog público, exclusivamente `audience=public`; funciona sin versión en desarrollo. Conserva respuesta `VersionItem[]`. |
| `GET /versions/current/items` | Ítems públicos de la versión en desarrollo; lista vacía si no existe. No devuelve internos. |
| `GET /versions/dev` | Conserva `{ version, backlog }`; dentro de `version.items` y `backlog` solo incluye ítems públicos. Puede responder `version: null` y backlog público. |
| `POST /versions/items` | Crea ítem público sin versión; servidor asigna audiencia y estado `todo`. `branch` es opcional; prioridad nueva `high`, `medium` o `low`. |
| `POST /versions/:versionId/items` | Crea ítem público en versión no publicada; prioridad permitida `high`, `medium` o `low`. En estado `todo` puede omitir rama; otros estados requieren rama presente. |
| `PATCH /versions/items/:itemId` y `PATCH /versions/:versionId/items/:itemId` | Edición pública limitada a tipo, descripción, scope, prioridad, branch, estado, versión y responsables según el DTO existente. Solo encuentra ítems públicos. No permite área ni audience. Bloquea ítems vinculados a versión publicada y destinos publicados. |
| `GET /versions/internal/items` | Lista global de ítems internos, asociada o no a versión, sin depender de versión en desarrollo. Filtros opcionales `state=pending\|in_progress\|completed` e `internalArea`. `in_progress` agrupa persistidos `in_progress` y `in_review`. |
| `POST /versions/internal/items` | Crea ítem interno con audience fijada por servidor, estado inicial `todo` (Pendiente), prioridad opcional alta/media/baja, área opcional validada, rama opcional, responsables opcionales y `versionId` opcional. |
| `PATCH /versions/internal/items/:itemId` | Edición interna de tipo, descripción, prioridad, scope, área, rama, responsables y `versionId`; no acepta `audience` ni `state`. Los ítems internos pueden asociarse a versiones publicadas y seguir evolucionando. |

No se añade una ruta de borrado interno: eliminación y desvinculación consistente quedan en B03d. Los endpoints administrativos preexistentes de versiones por ID permanecen bajo `superadmin`; el tablero público y el backlog dejan de mezclar audiencias. La audiencia es inmutable y una petición con campos ajenos se rechaza mediante el ValidationPipe global.

## Campos

- Público: `type` y `description` obligatorios; `scope`, prioridad, estado, rama, responsables y versión son opcionales según ruta. En backlog, el estado siempre se fija a `todo`; en versión se conserva el estado opcional existente, exigiendo rama si no es `todo`.
- Interno: `type` y `description` obligatorios; `internalArea`, prioridad, rama, `backUserId`, `frontUserId` y `versionId` opcionales. La audiencia y el estado inicial son del servidor. Crear o gestionar un interno no requiere versión.
- Prioridades de ítems nuevos: `high`, `medium`, `low`. El valor histórico `suggestion` sigue en el enum de persistencia, no se reescribe en masa y puede conservarse al editar una fila que ya lo tenía; no se puede asignar a una fila nueva ni a una fila estándar. Su proyección como Baja queda para B03c.
- Sin rama se persiste `NULL`, no cadena vacía ni placeholder.

## Esquema y migración

La entidad y el esquema histórico definían `version_item.branch` como `NOT NULL`. Se añade `1796155000000-AllowNullableVersionItemBranch`: `up` elimina la nulabilidad obligatoria sin reescribir las ramas existentes; `down` falla explícitamente mientras haya filas sin rama. Se actualiza a la vez la entidad TypeORM y los DTOs/escritores afectados. La migración no se aplicó en ningún entorno desplegado.

La migración se probó en una base PostgreSQL 17 temporal y local `ver_b03a_test`: verificó rama existente intacta, inserción `NULL` y rechazo seguro del rollback mientras exista dicha fila. El contenedor temporal se detuvo y eliminó. No se conectó a ninguna base persistente.

## Protección de versiones publicadas y dependencias

Se adelantó una parte acotada de B03c: las operaciones públicas nuevas y preexistentes de creación, edición, movimiento y borrado rechazan ítems públicos cuyo origen o destino sea una versión `en_produccion`; tampoco permiten crear público en una versión publicada. La protección se centraliza en una sola regla. Es necesaria para que las rutas reutilizadas no dejen una vía de mutación del histórico aprobado. B03c conserva la revisión completa de metadatos de versión, proyección histórica `suggestion` como Baja y los casos integrales de protección.

La compatibilidad con el frontend existente también conserva `suggestion` al editar ítems históricos del Backlog. El servicio rechaza su asignación a registros nuevos o a ítems que no tenían ese valor.

B03b mantiene las transiciones completas, validación formal del nombre de rama, retrocesos/saltos y demás reglas por estado. B03d mantiene borrado transaccional y desvinculación de Suggestions. B04 sigue siendo responsable de crear ítems desde reportes, resolución, rechazo y estados derivados. B05 mantiene publicación transaccional.

## Compatibilidad frontend

No se modificó el frontend. Se conservaron las rutas públicas operativas usadas por `VersionKanban`, `BacklogPanel`, `ManageVersions` y Feedback, así como sus sobres/arrays y las relaciones de responsables. Los resultados de backlog/desarrollo ahora excluyen ítems internos; la consulta interna es dedicada y administrativa. Las formas de creación/edición actuales siguen siendo aceptadas si incluyen los campos compatibles; el backend ya no exige rama en backlog o Por hacer.

El frontend actual valida rama obligatoria en formularios de Backlog/Por hacer y tipa `branch` como opcional `string`; el backend puede devolver `branch: null`. VER-F03 y VER-F05 deberán permitir crear/editar sin rama en Backlog/Por hacer y declarar `branch: string | null` en los tipos correspondientes. El backend no depende de la validación del cliente. El consumidor Feedback mantiene `/versions/current/items`; su respuesta ahora contiene solo candidatos públicos.

## Pruebas y estado

- Unitarias focalizadas de DTO, controller y service: 3 suites / 30 tests aprobados; las suites PostgreSQL del módulo se probaron aparte.
- PostgreSQL 17 local temporal: 2 suites / 3 pruebas aprobadas (migración, rollback seguro, filtros de audiencia/estado y tablero sin versión de desarrollo). El contenedor temporal se eliminó.
- `pnpm run verify`: aprobado con Node `24.22.1`; 290 suites y 2.895 tests aprobados, 38 suites/190 tests omitidos por skips existentes y 2 snapshots aprobados. ESLint: 832 diagnósticos históricos y 0 nuevos; typecheck: 0 errores; build, runtime-dependencies y quality gates aprobados.
- `git diff --check`: aprobado.
- CI remoto de B01b pasó en el run 46764409688; no cubre los cambios locales de B03a.

La aceptación del usuario el 2026-12-02 cierra B03a. El bloque VER-B03 permanece abierto; B03b, B03c y B03d siguen pendientes. B03c debe reutilizar la protección de ítems públicos publicados implementada aquí y no duplicarla. VER-F03/VER-F05 deben atender la nulabilidad de branch descrita arriba.

No se implementó frontend, B03b, B03c completa, B03d, B04, B05 ni B06. No se creó infraestructura ni se ejecutó migración desplegada, merge o despliegue.
