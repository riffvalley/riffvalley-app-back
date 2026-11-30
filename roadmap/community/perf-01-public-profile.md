# PERF-01 — Auditoría y definición del perfil público musical

- **Estado:** completada; decisiones funcionales aceptadas.
- **Alcance:** auditoría y planificación. No implementa endpoints ni modifica permisos, guards, migraciones o frontend.
- **Estado backend PERF-02:** PERF-02a, PERF-02b, PERF-02c.1 y PERF-02c.2 completadas y aceptadas; consultar sus informes en el [índice de Community](README.md).
- **Estado global PERF:** abierto; la integración de frontend sigue pendiente. La referencia de contrato para `riffvalley-app-front` es [Contrato API de perfil público](perf-public-profile-api.md).

> Las definiciones históricas de periodos, estadísticas y contrato del PERF-01 fueron sustituidas por las decisiones aceptadas de PERF-02c.1 y PERF-02c.2. El [contrato API vigente](perf-public-profile-api.md) documenta el selector global, la acumulación `all`, la posición de Comunidad y la transición del endpoint.

## Objetivo

Permitir que cualquier usuario autenticado consulte una presentación musical pública de otro usuario, manteniendo las operaciones administrativas de usuarios y el historial privado de votos bajo sus permisos actuales.

La presentación alimenta bloques visuales: cabecera, resumen, dos mosaicos de discos, bloque compacto de géneros y actividad reciente. No incluye artistas favoritos, desviación típica, distribución de puntuaciones ni otras estadísticas avanzadas.

## Hallazgos verificados

### Autorización

- La API usa prefijo global /api; el controlador actual de usuarios está en /auth.
- GET /api/auth/:id y las listas/consultas administrativas de usuarios requieren superadmin. GET /api/auth/usersRv requiere el mínimo riffvalley.
- PATCH /api/auth modifica el perfil propio. No hay una lectura de perfil musical público para otro usuario.
- GET /api/rates/user/:userId/history comprueba que el ID coincida con el usuario autenticado y deniega el historial ajeno.
- @Auth() protege con autenticación sin imponer rol mínimo. La estrategia JWT verifica que el solicitante esté activo.
- Las rutas administrativas pueden permanecer intactas: la nueva lectura pública debe vivir en una ruta y contrato separados.

**Causa del error de permisos:** el backend confirma que GET /api/auth/:id está reservado a superadmin y que el historial ajeno se prohíbe. Esto explica un 403 si el frontend usa una de esas rutas. No se ha inspeccionado el frontend y, por tanto, no queda confirmado cuál URL concreta origina el error observado.

### Datos y cálculos actuales

- User dispone de ID, nombre de usuario, imagen, fecha de registro y estado activo. Email, contraseña y rol están marcados como select: false; también existen campos internos de notas y configuración. La respuesta pública debe construirse con una allowlist propia, no serializando la entidad.
- Rate.rate es nullable; 0 es puntuación válida. El modelo relaciona cada voto con usuario y disco.
- Disc tiene una relación singular con Artist y otra con Genre; el modelo actual no admite varios artistas o géneros en un disco.
- Existe un índice no único por (rate.userId, rate.discId); por ello, las agregaciones deben elegir una fila vigente por usuario y disco antes de contar o promediar.
- El endpoint anual existente GET /api/rates/stats/discs usa el usuario autenticado y delega en RatesGalaxyDiscsService. La consulta devuelve rating, título, artista y género, sin portada. Su orden es puntuación descendente, título ascendente e ID ascendente.
- La cohorte anual combina año de publicación del disco y año de actividad elegible del voto. Para 2025–2026 consulta rate; desde 2027 usa eventos set. La selección de puntuación vigente tiene reglas deterministas. El helper soporta 2025 en adelante.
- Las estadísticas anuales actuales reciben año explícito y zona horaria opcional, con UTC por defecto. Para evitar una diferencia de contrato, el endpoint nuevo conservará esa zona por defecto.
- El backend registra eventos set y change, pero no deben tratarse como histórico completo anterior a su captura. El ranking histórico de todos los tiempos debe derivarse de los valores vigentes de rate, no de la cohorte anual ni del registro parcial de eventos.
- RatesDashboardSummaryService ya contiene un patrón de consulta para cinco valoraciones recientes y usa la actividad más reciente entre createdAt y editedAt. RatesStatsService.getTopArtists() no se reutilizará como bloque: el bloque de artistas ha sido eliminado del alcance.
- Hay pruebas unitarias e integraciones PostgreSQL para cohortes anuales, selección de puntuaciones, estadísticas y eventos. No existen pruebas de perfil público porque la ruta no existe.

### Índices

Son potencialmente reutilizables el índice de rate(userId, discId), el de rate(discId) y el de rate_vote_events(user_id, occurred_at). No hay evidencia para añadir índices en PERF-02 sin medir consultas con EXPLAIN ANALYZE y parámetros/datos representativos.

### Fuentes de código auditadas

- [AuthController](../../src/identity/auth/auth.controller.ts): operaciones administrativas y GET /:id.
- [UsersService](../../src/identity/users/users.service.ts) y [User](../../src/identity/auth/entities/user.entity.ts): proyecciones actuales, campos de usuario y estado activo.
- [Auth decorator](../../src/identity/authorization/decorators/auth.decorator.ts), [UserRoleGuard](../../src/identity/authorization/guards/user-role/user-role.guard.ts) y [JwtStrategy](../../src/identity/authorization/strategies/jwt.strategy.ts): autenticación, roles y validación del usuario solicitante.
- [RatesController](../../src/community/rates/rates.controller.ts): endpoints actuales y control de acceso al historial propio.
- [RatesAnnualStatisticsService](../../src/community/rates/stats/rates-annual-statistics.service.ts), [RatesGalaxyDiscsService](../../src/community/rates/stats/rates-galaxy-discs.service.ts) y [current-score-population-query](../../src/community/rates/stats/helpers/current-score-population-query.ts): selección y orden del conjunto anual.
- [RatesFeaturedDiscService](../../src/community/rates/stats/rates-featured-disc.service.ts): orden del highlight anual, distinto del endpoint de discos.
- [RatesStatsService](../../src/community/rates/stats/rates-stats.service.ts) y [RatesDashboardSummaryService](../../src/community/rates/stats/rates-dashboard-summary.service.ts): ejemplo all-time bayesiano de artistas (fuera del nuevo alcance) y patrón de actividad reciente.
- [Rate](../../src/community/rates/entities/rate.entity.ts), [RateVoteEvent](../../src/community/rates/entities/rate-vote-event.entity.ts), [Disc](../../src/catalog/discs/entities/disc.entity.ts), [Artist](../../src/catalog/artists/entities/artist.entity.ts) y [Genre](../../src/catalog/genres/entities/genre.entity.ts): entidades y relaciones auditadas.
- [Índices de Rate](../../src/migrations/1791127430930-AddDiscQueryIndexes.ts), [creación de eventos](../../src/migrations/1792000000000-CreateRateVoteEvents.ts), [pruebas anuales de discos](../../src/community/rates/stats/__tests__/rates-galaxy-discs.postgres.integration.spec.ts) y [pruebas de guards](../../src/identity/authorization/guards/user-role/__tests__/user-role.guard.spec.ts).

## Definición funcional aceptada

### Cabecera

- ID público del usuario.
- Nombre visible, usando el username existente.
- Avatar, nullable.
- Fecha de registro.

### Resumen histórico

Calculado sobre el conjunto de discos con puntuación musical vigente no nula, deduplicado a un voto por disco:

- discos votados;
- nota media;
- artistas distintos valorados;
- géneros distintos valorados.

La media se calcula sobre puntuaciones musicales, incluyendo cero y excluyendo null. Los conteos de artistas/géneros usan IDs distintos y reflejan las relaciones actuales del catálogo.

### Discos favoritos del año

- Año actual por defecto; permite consultar años seleccionados desde 2025 hasta el actual.
- Conserva la cohorte, elegibilidad, orden y desempates del ranking anual existente.
- El año seleccionado corresponde tanto al año de publicación como a la actividad anual elegible del voto, según la implementación actual.
- Orden: puntuación vigente descendente, nombre del disco ascendente, ID del disco ascendente. Se conserva el orden del endpoint GET /rates/stats/discs; no se cambian desempates de otras funciones, incluido topDiscOverall.
- Puede incluir el mismo disco que el ranking histórico de todos los tiempos.
- Incluye ID, portada, título, artista (ID y nombre) y puntuación.

### Discos favoritos de todos los tiempos

- Usa las puntuaciones musicales vigentes disponibles para todo el historial de rate, sin filtro por año de publicación ni fecha de valoración.
- Excluye puntuaciones nulas; cero cuenta como puntuación.
- Deduplica por usuario y disco, eligiendo una fila vigente de forma determinista (actividad más reciente y desempate por ID, conforme al patrón ya usado en Rates).
- Ordena por puntuación descendente y después por título e ID ascendentes.
- Incluye ID, portada, título, artista (ID y nombre) y puntuación.

### Géneros más votados

- Histórico y basado en discos con puntuación musical vigente no nula.
- Cuenta discos distintos por género, no reproducciones ni escuchas.
- Orden por número de discos descendente, y luego nombre e ID ascendentes.
- Incluye ID, nombre y número de discos votados. No incluye color, media ni otras estadísticas.

### Últimas cinco valoraciones

- Cinco discos distintos con puntuación musical vigente.
- Orden por última actividad de valoración: GREATEST(createdAt, COALESCE(editedAt, createdAt)) descendente; añadir ID estable como desempate.
- Independiente del año consultado en el ranking anual.
- Incluye ID, portada, título, artista (ID y nombre), puntuación y fecha de última actividad.

### Composición visual y límites

Los dos rankings alimentan mosaicos asimétricos de cinco discos: un protagonista y cuatro secundarios. Límites funcionales aceptados:

- limit=5 por defecto y máximo 12 en ambos rankings;
- genreLimit=6 por defecto y máximo 12;
- actividad reciente: exactamente cinco elementos.

Los dos bloques de álbumes se configuran de forma independiente. Cada límite se valida en el servidor; las valoraciones recientes siempre están limitadas a cinco.

## Contrato API definido

La referencia final de respuesta, parámetros y errores está en [Contrato API de perfil público](perf-public-profile-api.md).

Ambas rutas requieren usuario autenticado (@Auth() sin rol mínimo) y no modifican las rutas administrativas existentes.

### GET /api/users/:userId/public-profile

Query: allTimeLimit opcional (por defecto 5, máximo 12) y genreLimit opcional (por defecto 6, máximo 12).

Respuesta conceptual:

    {
      "user": {
        "id": "uuid",
        "displayName": "Nombre",
        "avatarUrl": null,
        "joinedAt": "2024-06-01T00:00:00.000Z"
      },
      "summary": {
        "ratedDiscCount": 120,
        "averageRating": 7.4,
        "distinctArtistCount": 65,
        "distinctGenreCount": 18
      },
      "allTimeFavoriteAlbums": [],
      "favoriteGenres": [],
      "recentRatings": []
    }

allTimeFavoriteAlbums y los elementos del ranking anual usan la forma { discId, title, coverUrl, artist: { id, name }, rating }. Los campos de artista o imagen pueden ser null cuando falte esa relación/dato del catálogo.

### GET /api/users/:userId/public-profile/album-ranking

Query: `year` opcional (año actual UTC por defecto) y `limit` opcional (por defecto 5, máximo 12). No acepta `timeZone`.

Respuesta conceptual:

    {
      "year": 2026,
      "items": []
    }

### Errores y resultados vacíos

- Usuario inexistente, eliminado o desactivado: 404, ocultando si existe una cuenta desactivada.
- Usuario existente sin actividad: 200, contadores en cero, averageRating: null y bloques como arreglos vacíos.
- ID de ruta inválido: 400 mediante validación UUID.
- Año no entero, anterior a 2025 o futuro: 400.
- Límites fuera del rango permitido: 400.
- Imágenes faltantes: null; el frontend representa su placeholder.

No exponer email, rol, permisos, tokens, notas administrativas ni configuración del dashboard.

## Arquitectura propuesta

- Añadir un módulo/controlador de lectura pública bajo src/identity/users/ o una capacidad de perfil musical equivalente, sin ampliar AuthController ni reutilizar una operación administrativa.
- La nueva lectura puede depender de UsersService para una proyección pública y de Rates para las agregaciones. Mantener el ownership actual de User, Rate, Disc, Artist y Genre.
- Usar DTOs explícitos para usuario, resumen y bloques. SQL agregado en PostgreSQL evita cargar entidades eager y evita N+1.
- Reutilizar getCurrentScorePopulationQuery() para el año y adaptar la selección de discos para portada e IDs de artista. Crear la lectura all-time separada, porque deliberadamente no aplica la cohorte anual.
- Centralizar una consulta/base CTE de “voto musical vigente por usuario/disco” para evitar que resumen, géneros, favoritos históricos y recencia deduzcan distintos votos duplicados.

## Rendimiento actualizado

Estimación inicial, sin mediciones de producción:

- Perfil: 5 consultas PostgreSQL: proyección de usuario; resumen; favoritos históricos; géneros; últimas cinco valoraciones.
- Ranking anual: 1 consulta PostgreSQL adicional usando la cohorte ya existente.
- Las consultas son por usuario objetivo y agregadas; pueden ejecutarse en paralelo una vez validado el usuario. No hay necesidad de una consulta por disco, artista o género.
- El resumen y los agregados deben partir del conjunto deduplicado de votos vigentes. Unir primero todos los bloques de relación en una consulta ancha puede multiplicar filas; usar CTEs o agregaciones independientes evita fanout.
- Los rankings devuelven cinco elementos por defecto, y los límites acotados restringen coste y payload. El ranking histórico y los géneros se calculan sobre todos los votos del usuario en PostgreSQL, no enviando el historial completo al proceso Nest.
- El índice existente por usuario y disco sirve como punto de partida. El ranking anual puede recorrer las valoraciones del usuario y filtrar discos por fecha de publicación; no recomendaría un índice nuevo sin EXPLAIN ANALYZE con parámetros y datos representativos.
- No se recomienda Redis, vistas materializadas ni tablas de agregación sin evidencia de latencia o carga que lo justifique.
- En PERF-02b: medir consultas solo sobre entorno de datos representativo y aislado/autorizado; no crear índices por intuición.

## Decisiones funcionales registradas

1. Ranking anual e histórico: puntuación descendente, título ascendente e ID ascendente.
2. El ranking anual mantiene la elegibilidad/cohorte del endpoint anual existente. No se modifican desempates de otras funcionalidades existentes, incluido el bloque de disco destacado.
3. La fecha de registro proviene de User.createdAt; el frontend presenta mes y año.
4. Géneros: orden exclusivo por cantidad de discos valorados descendente, nombre ascendente e ID ascendente.
5. Ranking anual: cinco por defecto, máximo doce. Ranking histórico: cinco por defecto, máximo doce. Géneros: seis por defecto, máximo doce. Valoraciones recientes: máximo fijo de cinco.
6. Se mantiene el soporte anual desde 2025. La zona por defecto de las estadísticas anuales existentes es UTC.
7. Los datos de artista y género son relaciones singulares por disco en el modelo actual; el contrato refleja esa forma.

## Roadmap

### PERF-01 — Auditoría y definición

- **Estado:** completada.
- Definición funcional aceptada y registrada en este documento.

### PERF-02a — Backend: perfil público histórico

- **Repositorio:** riffvalley-app-back.
- Crear GET /api/users/:userId/public-profile, DTOs de allowlist y consulta pública de usuario activo.
- Implementar resumen, ranking histórico, géneros y recencia sobre votos vigentes deduplicados.
- Mantener las rutas y permisos administrativos sin cambios.
- **Estado:** completada y aceptada tras validación unitaria, PostgreSQL y controles generales.

### PERF-02b — Backend: ranking anual

- **Repositorio:** riffvalley-app-back.
- Añadir el endpoint anual independiente y adaptar la cohorte existente sin cambiar el bloque de disco destacado.
- Conservar la semántica y orden aprobados, con cinco resultados por defecto y máximo doce.
- **Estado:** completada y aceptada tras auditoría final y verificaciones.

### PERF-02c.1 — Backend: corrección de cohortes anuales de Comunidad

- **Repositorio:** riffvalley-app-back.
- Unificar la elegibilidad anual de Comunidad con las poblaciones existentes de Rates: Rate para 2025–2026 y eventos `set` iniciales desde 2027.
- Conservar los contratos de Comunidad y sus métricas; corregir únicamente la población de actividad anual.
- **Estado:** completada y aceptada funcionalmente; véase [PERF-02c.1](perf-02c1-community-annual-cohorts.md). La evaluación de rendimiento representativa pendiente se documenta en PERF-02c.2.

### PERF-02c.2 — Backend: perfil público por periodo y posición comunitaria

- **Repositorio:** riffvalley-app-back.
- Depende de PERF-02c.1, ya completada.
- Incorporar selector anual/all, agregaciones por periodo y posición de Comunidad reutilizando las poblaciones compartidas.
- Mantener el endpoint anual de discos mientras se coordina la adaptación frontend.
- Completar la evaluación de rendimiento de PERF-02c.1 con PostgreSQL local desechable, datos sintéticos representativos y `EXPLAIN ANALYZE`.
- **Estado:** implementación backend en curso; sin adaptación frontend.

### PERF-03 — Interfaz del perfil

- **Repositorio:** riffvalley-app-front.
- Cabecera, resumen, mosaicos de cinco discos con protagonista/secundarios, bloque de seis géneros, cinco valoraciones recientes y selector anual.
- Estados sin actividad, imágenes faltantes, carga y errores 404.

### PERF-04 — Integración funcional

- **Repositorios:** riffvalley-app-back y riffvalley-app-front.
- Validar contratos, autorización con usuario estándar, selector, límites, responsividad y consistencia de datos entre ambos clientes.

## Riesgos técnicos conocidos

- rate(userId, discId) no tiene índice único. Las consultas deben elegir una fila vigente por disco antes de agregar; se usa última actividad y luego rate.id descendente.
- El registro de eventos no es historial completo anterior a su captura; PERF-02a usa la tabla de valores Rate vigentes para el alcance all-time.
- Las entidades actuales permiten un artista y un género por disco. Una futura relación múltiple requeriría redefinir las agregaciones.
- Los periodos anuales previos a 2025 no están soportados por las cohortes reutilizadas.
