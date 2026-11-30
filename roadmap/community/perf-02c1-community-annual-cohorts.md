# PERF-02c.1 — Corrección de cohortes anuales de Comunidad

- **Estado:** completada y aceptada funcionalmente; commit independiente registrado antes de PERF-02c.2.
- **Alcance:** corrección de poblaciones anuales en rankings de Rates y agregados de Comunidad. PERF-02c.2 (perfil público por periodo) continúa en una tarea independiente.
- **Rama:** `feat/perf-02a-public-user-profile`.

## Regla anual

Un disco entra en la cohorte de un año cuando se publicó y se valoró durante ese mismo año.

- **2025–2026:** filas `Rate` filtradas por año de publicación y `createdAt` dentro de los límites Europe/Madrid. Se deduplica por usuario/disco con el orden de puntuación vigente de la población individual; puntuaciones nulas y fuera de 0–10 se excluyen y cero se conserva.
- **Desde 2027:** eventos `set` iniciales elegibles (`previous_value IS NULL`, `new_value IS NOT NULL`) cuyo disco se publicó ese año. Se mantienen los límites de la cohorte individual, UTC por defecto.
- No se reconstruyen eventos anteriores ni se modifica la fuente de cada cohorte.

## Defecto corregido y alcance

Las consultas anteriores de Comunidad no limitaban Rate por `createdAt` en 2025–2026 y no comprobaban `releaseDate` ni `previous_value` en la cohorte moderna. Los usuarios, discos y valores afectados podían cambiar las posiciones del Top 20, el resumen, la distribución y los géneros.

`topUsersByRates` cuenta discos distintos de la población compartida con puntuación vigente válida. Mantiene la inclusión de cuentas desactivadas con actividad elegible, el orden por cantidad descendente/username ascendente/ID ascendente, posiciones ordinales y `LIMIT 20`.

Los agregados conservan su significado:

- Resumen: discos distintos, usuarios participantes distintos y media de medias por disco.
- Distribución: puntuaciones por pareja usuario/disco; en la cohorte moderna conserva el valor inicial `new_value` del evento `set` elegible y deduplica eventos repetidos determinísticamente.
- Géneros: discos distintos por género, con el Top 5 y sus desempates actuales.
- `currentStreaks`, ranking de portadas y recuento de discos publicados del catálogo no cambian.

Los contratos JSON, rutas, permisos y límites se preservan. Los valores y las posiciones pueden variar por la corrección.

## Poblaciones compartidas

Se generalizaron los builders de `historical-rate-cohort-query.ts`, `event-set-cohort-query.ts` y `current-score-population-query.ts` para generar la población de un usuario o la de todos los usuarios. Las llamadas actuales individuales conservan sus parámetros, fuentes, filtros y semántica; la variante global particiona y deduplica por usuario y disco.

`CommunityDashboardRatesService` usa la variante global de puntuaciones vigentes para `topUsersByRates` y los agregados históricos. Para los agregados modernos consume la cohorte global de eventos y conserva `new_value` como valor de evento. No hay petición HTTP interna, carga de votos al proceso ni consultas N+1.

Esta población global queda disponible para PERF-02c.2, que podrá combinar cohortes anuales para `all` y calcular la posición del usuario en PostgreSQL. No se implementó esa funcionalidad en esta tarea.

## Pruebas y verificación

- Suites focalizadas: 14 suites y 98 pruebas aprobadas; 7 pruebas opt-in omitidas porque corresponden a la integración PostgreSQL.
- Integración PostgreSQL 16 local y desechable: 5/5 casos aprobados. Incluye años históricos, límites Europe/Madrid, cohortes modernas, eventos duplicados e inelegibles, puntuaciones nulas/cero/fuera de rango, cuentas inactivas y comparación con la población individual.
- `pnpm run verify` con Node 24.22.1: aprobado. 285 suites aprobadas; 2.789 pruebas aprobadas; 178 omitidas; 2 snapshots aprobados. Typecheck sin errores, build y todos los quality gates aprobados. El gate de lint informa 832 diagnósticos ya existentes y 0 nuevos.
- `git diff --check`: aprobado.
- La base desechable quedó detenida. No se usaron bases de datos reales.

## Rendimiento

La deduplicación, filtros de cohorte, conteos, agrupaciones, orden y `LIMIT 20` permanecen en PostgreSQL. La clasificación ya no necesita cargar usuarios ni votos en memoria y el número de lecturas sigue siendo constante: dos consultas para rankings; cuatro consultas paralelas en estadísticas (resumen, distribución, géneros y rachas). No se introducen consultas por usuario ni cargas de relaciones.

La integración confirma la ejecución de las consultas con un fixture pequeño. La medición con `EXPLAIN ANALYZE` y volumen sintético representativo se completó en [PERF-02c.2](perf-02c2-public-profile-period-ranking.md); no se cambiaron índices ni esquema.

La inspección estática encuentra los índices `IDX_rate_disc_id_d46` y `IDX_rate_user_disc_d46` (migración `1791127430930-AddDiscQueryIndexes`) y los índices de eventos por usuario/fecha y fecha global (`1792000000000-CreateRateVoteEvents`). La consulta incluye además un filtro anual por fecha de publicación del disco; su plan real y la selectividad de esos filtros requieren `EXPLAIN ANALYZE` local representativo.
