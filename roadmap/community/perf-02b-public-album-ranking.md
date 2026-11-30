# PERF-02b — Ranking anual público de discos

- **Estado:** completada y aceptada tras auditoría final.
- **Repositorio:** `riffvalley-app-back`.
- **Rama:** `feat/perf-02a-public-user-profile`, continuada desde el commit aceptado de PERF-02a.
- **Alcance:** `GET /api/users/:userId/public-profile/album-ranking`. PERF-03a y frontend quedan fuera.
- **Referencia frontend:** [Contrato API de perfil público](perf-public-profile-api.md).

## Contrato implementado

La ruta requiere autenticación mediante `@Auth()` sin rol mínimo adicional y admite perfiles propios y ajenos. Reutiliza `UsersService.findActivePublicProfileUser`; una cuenta inexistente o desactivada responde 404.

Query:

- `year`: entero desde 2025 hasta el año actual UTC; por defecto, año actual UTC.
- `limit`: entero entre 1 y 12; por defecto, 5.

Respuesta:

```json
{
  "year": 2026,
  "items": [
    {
      "discId": "uuid",
      "title": "Album title",
      "coverUrl": null,
      "artist": { "id": "uuid", "name": "Artist" },
      "rating": 9.5
    }
  ]
}
```

`artist` y `coverUrl` pueden ser `null` si faltan datos de catálogo. Los años válidos sin discos elegibles devuelven `items: []`. El ranking histórico continúa en su endpoint y conserva su comportamiento.

## Elegibilidad y orden

- Para 2025–2026 se reutiliza la cohorte anual basada en `Rate`, que filtra por año de publicación del disco y fecha de creación del voto según las reglas Europe/Madrid existentes. La puntuación vigente se elige con el desempate actual por `editedAt`, `createdAt` e ID de Rate.
- Desde 2027 se reutiliza la cohorte de eventos `set`, filtrada por año de publicación y año natural UTC. La puntuación que se presenta sigue siendo el valor vigente en `Rate`, no `event.new_value`.
- En las dos cohortes se presenta como máximo una puntuación por disco. Se excluyen puntuaciones nulas y fuera del rango permitido por el selector anual; cero es válido.
- PostgreSQL aplica el límite después de ordenar por puntuación descendente, título ascendente e ID ascendente.

## Componentes reutilizados y aislamiento

- `UsersService.findActivePublicProfileUser` comparte la comprobación de cuenta pública activa de PERF-02a.
- `getCurrentScorePopulationQuery` comparte los CTEs y parámetros de población anual para 2025, 2026 y 2027+.
- `RatesGalaxyDiscsService.selectForPublicProfile` hace una lectura SQL acotada con portada y artista. `selectForUser` y `RatesAnnualStatisticsService` permanecen sin cambios; no se alteran payloads, elegibilidad u orden de estadísticas anuales ni del disco destacado.
- El ranking usa `PublicProfileAlbumDto`, el mismo contrato de disco que `allTimeFavoriteAlbums`.
- El mapeo del DTO de disco y los límites compartidos se centralizaron con PERF-02a; no quedan ramas de conversión o constantes de límite duplicadas entre rankings.
- El selector solo comprueba el usuario y ejecuta una agregación anual; no consulta ni recalcula resumen histórico, géneros, favoritos históricos o recencia.
- No se cargan entidades ni colecciones de votos en memoria, no hay consultas por disco y no se añadieron índices, migraciones, cachés ni dependencias.

## Pruebas y verificaciones

- Suites focalizadas conjuntas de PERF-02a/02b bajo Node 24.22.1: 8 suites y 81 pruebas aprobadas. Incluyen autorización estándar, perfil propio/ajeno, 401/404, validación de año y límites, mapper común, los endpoints y las suites anuales existentes para proteger sus contratos.
- Integración PostgreSQL 16 real y local: 7/7 pruebas aprobadas dos veces, cada una en una base vacía separada (`perf_profile_final_a` y `perf_profile_final_b`) y contenedor desechable enlazado solo a loopback; activación `PERF_PROFILE_PG_INTEGRATION=1`. Las tablas fixture se eliminan en `afterAll` y ambos contenedores se detuvieron.
- PostgreSQL verificó cohortes 2025, 2026 y 2027, selección de Rate vigente, deduplicación, nulidad/cero, orden y desempates, portada ausente, exclusión por elegibilidad, limit SQL efectivo entre dos discos 2027 y colección vacía.
- `pnpm run verify` bajo Node 24.22.1: aprobado. 284 suites y 2.786 pruebas pasaron, 32 suites y 173 pruebas se omitieron por condiciones de entorno; 2 snapshots aprobados.
- Calidad estructural: 0 infracciones nuevas. Tipado seguro: 0 nuevas. ESLint: 0 diagnósticos nuevos (832 hallazgos preexistentes en baseline). Typecheck: 0 errores. Build y runtime dependency gate: aprobados.
- Incidencia durante la validación: la primera ejecución encontró un UUID mal enlazado en la fila de fixture del segundo álbum empatado. Se corrigió el fixture y la ejecución final pasó 7/7; no fue un defecto de la consulta.
- Auditoría conjunta final: contratos consistentes, datos privados fuera de la proyección, `@Auth()` sin rol mínimo, 404 para cuentas ausentes/inactivas, sin cambios a guards/admin o estadísticas existentes, sin cargas eager ni N+1. El endpoint anual ejecuta la consulta de población anual aparte de los cuatro bloques históricos.

## Riesgos y límites

- La cohorte 2027+ depende de los eventos `set` disponibles. Mantiene la cobertura parcial que documenta el modelo actual de estadísticas; no se amplía ni se reinterpreta en esta funcionalidad.
- Los años futuros no se pueden solicitar aunque las consultas compartidas puedan construir cohortes a partir de 2027; el endpoint acepta solo hasta el año UTC actual.
- El año por defecto y la validación de futuro usan UTC, coherentes con el default de las estadísticas anuales existentes.
- PERF-02b se cerró tras la auditoría conjunta de PERF-02a/02b y las verificaciones finales. PERF-03a/03b no se han iniciado; PERF global continúa abierto hasta el trabajo frontend.
