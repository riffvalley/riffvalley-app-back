# GUIA-B01 — Selección pública mensual de discos

## Estado

- **Estado:** EN REVISIÓN
- **Rama:** `feat/monthly-releases-banner`
- **Base:** `origin/main` (`66e247f`)
- **Alcance:** backend-only. No incluye el plugin WordPress.

## Objetivo y contrato definitivo

`GET /api/discs/public/monthly-featured` es de solo lectura y no requiere autenticación. Devuelve:

```json
{
  "month": 12,
  "year": 2026,
  "discs": [
    {
      "id": "uuid",
      "artistName": "Artista",
      "title": "Disco",
      "coverUrl": "https://...",
      "genre": "Rock",
      "score": 8.25
    }
  ]
}
```

`month` es el mes numérico (1–12) y `year` el año de `Europe/Madrid`. `discs` contiene de cero a cinco elementos. `score` es la puntuación bayesiana de TopDiscs y solo está presente cuando el disco tiene Rates actuales válidas. Las portadas y el género son nullable si así están en el catálogo; no se sustituyen con valores inventados. No se devuelven contadores, relaciones ni datos por usuario.

## Auditoría y decisiones

- El catálogo de Discs tiene una única relación `genre`, y `image` es la portada existente.
- `Disc.verified` describe verificación/enriquecimiento; no equivale a publicación. No existe un campo de visibilidad editorial en Disc.
- `GET /api/discs/date/public` es el precedente público del catálogo. No filtra por `verified` ni carga estado por usuario. El endpoint nuevo sigue esa visibilidad y limita la elegibilidad comercial mediante `releaseDate <= fecha actual de Madrid`.
- El ranking oficial `/api/discs/topDiscs` usa Rates actuales deduplicadas por usuario/disco, valores válidos entre 0 y 10, prior global y `k = 4`; después coloca los discos votados antes que los no votados. La selección reutiliza el CTE de Rates actuales y el valor `TOP_DISCS_PRIOR_STRENGTH` existentes.
- El orden final prioriza puntuación calculada para discos valorados, luego `featured`, y finalmente una posición aleatoria para el resto. Cada disco recibe una sola prioridad y la consulta limita el conjunto final a cinco filas.
- El mes, sus límites de fecha y la exclusión de fechas futuras se calculan con `Europe/Madrid`, incluso al cambiar de año.
- El endpoint hace una consulta SQL, selecciona solo seis campos del contrato y evita cargar relaciones eager de Disc.

### Contract finding

**Current behavior:** Disc no tiene estado explícito de publicación. El calendario público no filtra por `verified`; las consultas de ranking tratan `releaseDate <= hoy` como fecha de publicación comercial.

**Problem:** no existe una bandera independiente para distinguir publicación editorial de fecha comercial.

**Impact:** backend-only.

**Options:** mantener la semántica pública actual del catálogo; incorporar un estado de publicación en una tarea contractual separada si se necesita moderación editorial.

**Recommendation:** usar `releaseDate <= fecha actual de Europe/Madrid` para excluir lanzamientos futuros, tal como pide GUIA-B01, y no interpretar `verified` como visibilidad.

**Blocks the current task:** No. La fecha comercial da una regla concreta y compatible con el catálogo actual.

## Implementación

La ruta vive en `DiscsController`; la consulta y el mapeo se encuentran en `public/MonthlyFeaturedService`. No se modifican rutas existentes. No hay migraciones, dependencias, tablas, workers ni cambios frontend.

## Verificación

Resultados locales ejecutados con pnpm 11.28.7 y Node 26.13.0 (el proyecto pide Node 24; pnpm informó del engine no coincidente):

- **Suites focalizadas:** 5 suites / 37 tests pasan, incluyendo la solicitud HTTP sin sesión, composición rated/featured/random, límites de fecha y transición de mes/año.
- **`pnpm run verify`:** completado; 305 suites pasan, 37 suites se omiten, 2.900 tests pasan, 202 se omiten y 2 snapshots pasan. También pasan los gates estructural, de tipado seguro, ESLint, typecheck, build y runtime dependencies.
- **ESLint:** 832 hallazgos históricos, 0 nuevos, 0 obsoletos y 0 duplicados del baseline.
- **Typecheck:** 0 errores, 0 nuevos, 0 obsoletos y 0 duplicados del baseline.
- **`git diff --check`:** pasa.
