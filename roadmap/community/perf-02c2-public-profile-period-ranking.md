# PERF-02c.2 — Perfil público por periodo y posición de Comunidad

- **Estado:** completada y aceptada; backend de PERF-02c cerrado.
- **Rama:** `feat/perf-02a-public-user-profile`.
- **Dependencia:** PERF-02c.1 completada y aceptada funcionalmente en el commit `d4c6ccd`.
- **Frontend:** fuera de alcance; su adaptación continúa pendiente en una tarea posterior.

## Alcance implementado

`GET /api/users/:userId/public-profile` incorpora el selector UTC `period` (año actual por defecto, años desde 2025 o `all`) y responde con cabecera, periodo, resumen, `communityRanking`, `favoriteAlbums`, `favoriteGenres` y `recentRatings`. El endpoint anual `/album-ranking` conserva su ruta y contrato.

Resumen, álbumes favoritos y géneros consumen las poblaciones anuales compartidas de PERF-02c.1. `all` compone las cohortes elegibles desde 2025 hasta el año actual en una consulta SQL, combina las poblaciones históricas de Rate y las modernas de eventos cuando existan, y aplica una deduplicación final usuario/disco. El promedio se calcula sobre todas las puntuaciones elegibles; artistas y géneros se cuentan distintos sobre la población combinada.

La posición anual e histórica usa los CTEs de clasificación compartidos por Comunidad y perfil: solo usuarios con discos elegibles, cuentas inactivas incluidas si tienen actividad, cantidad descendente, username ascendente e ID ascendente. PostgreSQL devuelve posición ordinal y total elegible sin Top 20 previo. No hay llamada HTTP interna.

La recencia es independiente de la población estadística: en 2025–2026 considera creación y edición Rate durante el año Europe/Madrid; desde 2027 usa eventos `set`/`change` UTC. Para `all` combina fechas Rate disponibles y eventos. Una modificación puede mostrarse como actividad reciente sin sumar un disco elegible. El histórico de eventos sigue teniendo cobertura parcial y no se reconstruye.

## Contrato y transición frontend

El contrato definitivo y ejemplos JSON de año, `all` y usuario sin actividad están en [Contrato API de perfil público](perf-public-profile-api.md). Cambios incompatibles en el endpoint principal:

- `allTimeFavoriteAlbums` se sustituye por `favoriteAlbums`.
- `allTimeLimit` se sustituye por `albumLimit`; `genreLimit` permanece.
- Se añade `period` y `communityRanking`.

No hay tercer endpoint ni se elimina `/album-ranking`. No se modifican guards, roles, permisos ni la proyección pública de cabecera.

## Evaluación de rendimiento de PERF-02c.1

Se ejecutó PostgreSQL 16 en un contenedor sin volumen persistente, enlazado solo a `127.0.0.1`, con una base local vacía y desechable. El fixture sintético medido contenía **1.000 usuarios, 7.180 discos, 19.300 filas Rate y 9.300 eventos**. Se asignaron discos y valoraciones a cohortes 2025, 2026 y 2027; se poblaron relaciones de género y se ejecutó `ANALYZE` antes de medir. El tamaño de catálogo/votos sigue el orden de magnitud local documentado en la auditoría Community; no representa distribución por usuario, concurrencia ni carga productiva.

Los planes se ejecutaron con `EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)`. Las columnas de planificación/ejecución son milisegundos medidos por PostgreSQL, en una ejecución local; no incluyen NestJS, HTTP, serialización ni concurrencia.

| Consulta medida | Planning Time | Execution Time |
| --- | ---: | ---: |
| Comunidad: ranking 2026 | 0,937 ms | 14,195 ms |
| Comunidad: ranking 2027 | 0,991 ms | 18,895 ms |
| Comunidad: resumen 2026 | 0,420 ms | 24,509 ms |
| Comunidad: distribución 2026 | 0,456 ms | 22,052 ms |
| Comunidad: géneros 2026 | 0,666 ms | 21,947 ms |
| Comunidad: resumen 2027 | 1,270 ms | 24,696 ms |
| Comunidad: distribución 2027 | 0,829 ms | 27,800 ms |
| Comunidad: géneros 2027 | 0,744 ms | 24,789 ms |
| Perfil: posición 2026 | 0,622 ms | 14,000 ms |
| Perfil: posición `all` | 1,902 ms | 28,880 ms |
| Perfil: resumen `all` | 1,720 ms | 0,457 ms |
| Perfil: discos favoritos `all` | 1,073 ms | 0,354 ms |
| Perfil: géneros `all` | 1,160 ms | 0,489 ms |
| Perfil: recencia `all` | 0,449 ms | 0,419 ms |
| Perfil: resumen 2026 | 0,516 ms | 0,248 ms |
| Perfil: discos favoritos 2026 | 0,423 ms | 0,187 ms |
| Perfil: géneros 2026 | 0,417 ms | 0,201 ms |

El ranking y los agregados globales usan scans secuenciales de Rate/eventos/discos en este volumen, seguidos por ordenaciones y agregaciones en memoria; la memoria de ordenación observada fue inferior a 1,1 MB y no hubo ordenaciones externas. El plan de recencia individual y los agregados de perfil usaron `IDX_rate_user_disc_d46`, `IDX_rate_vote_events_user_occurred_at` y claves primarias del catálogo. No se introdujeron índices.

La primera medición de posición `all` encontró una unión por usuario antes del agregado: el plan hacía alrededor de 10.048 búsquedas `users_pkey` y tocaba 30.718 buffers compartidos. Se reordenó el builder común para contar primero discos por usuario y unir después `users`; la nueva ejecución realizó 1.024 búsquedas, tocó 3.676 buffers y redujo `Execution Time` de 37,275 ms a 28,880 ms en las mediciones capturadas. La regla de elegibilidad y el orden de ranking permanecen iguales. La consulta anual y el ranking de Comunidad también consumen ese builder.

No se ve una necesidad demostrada de añadir índices o infraestructura para este volumen. Las latencias son una muestra sintética aislada, no SLO ni p95; una medición con cardinalidad real y carga concurrente queda fuera del entorno local de esta tarea.

## Verificación

**Pruebas focalizadas:** 5 suites aprobadas, 27 pruebas aprobadas; las suites optativas PostgreSQL/EXPLAIN no se activaron en esta ejecución.

**Integración PostgreSQL 16 local y desechable:** perfil 10/10 y Comunidad 5/5. Se repitió después de la optimización del CTE de ranking compartido. El fixture comprueba las cohortes, usuarios desactivados, perfil sin actividad, igualdad con Comunidad y una posición fuera del Top 20.

**`pnpm run verify` con Node 24.22.1:** aprobado. 286 suites aprobadas, 2.793 pruebas aprobadas, 182 omitidas y 2 snapshots aprobados. Build y typecheck aprobados; ESLint informó 832 diagnósticos existentes y cero nuevos. La primera ejecución detectó un formato nuevo en el spec PostgreSQL; se corrigió ese archivo y la segunda ejecución completa pasó.

**`git diff --check`:** aprobado. PERF-02c.2 permanece en revisión y no se commitea antes de recibir aceptación.
