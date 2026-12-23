# PERF-02a — Implementación del perfil público histórico

- **Estado:** completada y aceptada.
- **Rama:** feat/perf-02a-public-user-profile, creada desde origin/main actualizado.
- **Alcance:** solo GET /api/users/:userId/public-profile. El ranking anual sigue reservado a PERF-02b.
- **PERF-01:** definición funcional y decisiones aprobadas registradas en [PERF-01](perf-01-public-profile.md).

## Contrato implementado

GET /api/users/:userId/public-profile requiere autenticación y permite consultar el propio perfil o el de otra persona. No exige un rol mínimo adicional.

Query:

- allTimeLimit: entero entre 1 y 12; por defecto 5.
- genreLimit: entero entre 1 y 12; por defecto 6.
- Las valoraciones recientes están limitadas a cinco.

Respuesta:

- user: id, displayName, avatarUrl nullable y joinedAt ISO derivado de User.createdAt.
- summary: ratedDiscCount, averageRating nullable, distinctArtistCount y distinctGenreCount.
- allTimeFavoriteAlbums: discId, title, coverUrl nullable, artist nullable con id/name y rating.
- favoriteGenres: id, name y ratedDiscCount.
- recentRatings: forma del disco y puntuación vigente más lastActivityAt.

El contrato no expone email, role, permisos, tokens, notas ni configuración interna.

## Consultas y comportamiento

- UsersService.findActivePublicProfileUser hace una consulta por ID con selección explícita de id, username, image, createdAt e isActive. Si no existe o no está activo, devuelve null; el servicio público responde 404.
- PublicProfileService lanza las cuatro agregaciones PostgreSQL en paralelo tras validar la cuenta: resumen, discos históricos, géneros y cinco valoraciones recientes.
- Las cuatro consultas comparten una CTE que filtra puntuaciones musicales nulas y deduplica por disco, escogiendo la actividad más reciente y rate.id descendente como desempate.
- El ranking histórico no aplica fechas de publicación ni de voto. Ordena rating descendente, título ascendente e ID ascendente.
- Resumen usa COUNT DISTINCT y AVG sobre los discos deduplicados; cero se conserva como valor.
- Géneros cuentan discos distintos y ordenan exclusivamente por número descendente, nombre ascendente e ID ascendente.
- La recencia usa GREATEST(createdAt, COALESCE(editedAt, createdAt)); desempata por ID de disco ascendente.
- Las consultas emplean Repository.query con columnas explícitas y joins singulares; no cargan las relaciones eager de TypeORM ni el historial en memoria.
- El índice existente rate(userId, discId) se reutiliza. No se añadieron índices ni migraciones.

## Archivos de la iniciativa

- src/community/rates/public-profile/public-profile.controller.ts
- src/community/rates/public-profile/public-profile.service.ts
- src/community/rates/public-profile/dto/public-profile-query.dto.ts
- src/community/rates/public-profile/dto/public-profile-response.dto.ts
- src/community/rates/rates.module.ts
- src/identity/users/users.service.ts
- src/community/rates/__tests__/rates.module.spec.ts
- src/identity/users/__tests__/users.service.spec.ts
- src/community/rates/public-profile/__tests__/public-profile.service.spec.ts
- src/community/rates/public-profile/__tests__/public-profile.http.spec.ts
- src/community/rates/public-profile/__tests__/public-profile.postgres.integration.spec.ts
- roadmap/community/perf-01-public-profile.md
- roadmap/community/README.md

AGENTS.md y roadmap/concerts-festivals/ ya tenían cambios locales antes de PERF-02a. Se conservaron, no se modificaron ni se incluyeron en la implementación.

## Pruebas y verificaciones

- Integración real PostgreSQL opt-in: 4/4 pruebas aprobadas contra PostgreSQL 16 en un contenedor local desechable, base vacía `perf_profile_validation`, enlazado solo a `127.0.0.1:55432`; se ejecutó con `PERF_PROFILE_PG_INTEGRATION=1` y Node 24.22.1. Las tablas fixture se eliminaron al terminar cada ejecución.
- La integración verificó: deduplicación por disco usando actividad más reciente; exclusión de nota nula y conservación del cero; media y recuentos exactos; ranking histórico sin filtro temporal y desempate por título/ID; géneros por cantidad/nombre/ID; orden de actividad reciente; respuesta vacía para usuario activo sin votos; límites independientes de álbumes y géneros y máximo fijo de cinco recientes.
- Suites focalizadas bajo Node 24.22.1: 5 suites, 48/48 pruebas aprobadas; incluyen autenticación requerida, rol `user`, perfil propio y ajeno, UUID/límites HTTP, respuesta pública sin campos privados, selección explícita de usuario, wiring del módulo y las cuatro pruebas PostgreSQL.
- `pnpm run verify` bajo Node 24.22.1: aprobado. 283 suites y 2.774 pruebas pasaron, 32 suites y 170 pruebas se omitieron por condiciones de entorno; 2 snapshots aprobados.
- Calidad estructural: 0 infracciones nuevas. Tipado seguro: 0 nuevas. ESLint: 0 diagnósticos nuevos (832 hallazgos preexistentes en baseline). Typecheck: 0 errores. Build y runtime dependency gate: aprobados.
- No se alteraron guards ni rutas administrativas. El controlador nuevo usa `@Auth()` sin rol mínimo; el contrato de salida se construye con selección explícita y omite email, roles, permisos y demás campos privados. El perfil usa una consulta selectiva de usuario más cuatro agregaciones SQL paralelas, sin recorridos de relaciones ni una consulta por voto/disco; no hay patrón N+1 ni cargas eager para este endpoint.

## Riesgos y estado siguiente

- Las filas duplicadas se ordenan por actividad y luego por ID descendente. Esto es determinista y coherente con el patrón histórico de Rates, pero no convierte el índice no único de la tabla en una restricción.
- No se cambió el endpoint anual, el bloque anual destacado, frontend, guards ni permisos administrativos.
- PERF-02a se cerró tras superar las pruebas unitarias, PostgreSQL y verificaciones generales del repositorio.
- PERF-02b implementa el endpoint anual como consulta independiente. PERF-03a permanece fuera de alcance.
