# Contrato API — perfil público musical

Referencia API definitiva del backend para la futura integración de `riffvalley-app-front`. La adaptación frontend sigue pendiente y queda fuera de PERF-02c.2.

## Autenticación y acceso

- Ambas rutas requieren sesión/token válido mediante `@Auth()`.
- Cualquier usuario autenticado puede consultar perfiles propios y ajenos, sin rol mínimo adicional.
- `userId` debe ser UUID. Un usuario inexistente o desactivado responde `404`.
- La respuesta proyecta campos públicos explícitos: no expone email, roles, permisos internos, tokens, notas administrativas ni configuración privada.

## GET `/api/users/:userId/public-profile`

### Parámetros

| Parámetro    | Tipo        |    Por defecto | Restricción                        |
| ------------ | ----------- | -------------: | ---------------------------------- |
| `period`     | año o `all` | año actual UTC | 2025 hasta año actual UTC, o `all` |
| `albumLimit` | entero      |              5 | 1–12                               |
| `genreLimit` | entero      |              6 | 1–12                               |

`recentRatings` devuelve como máximo cinco discos y no tiene parámetro de límite. El nombre/avatar/fecha de registro no depende de `period`.

### Respuesta para `period=2026`

```json
{
  "user": {
    "id": "6f8b6d5a-59a4-4e0e-8876-0ea3c5a53321",
    "displayName": "listener",
    "avatarUrl": null,
    "joinedAt": "2024-06-01T00:00:00.000Z"
  },
  "period": 2026,
  "summary": {
    "ratedDiscCount": 42,
    "averageRating": 7.25,
    "distinctArtistCount": 31,
    "distinctGenreCount": 9
  },
  "communityRanking": {
    "position": 18,
    "eligibleUsers": 416
  },
  "favoriteAlbums": [
    {
      "discId": "10000000-0000-4000-8000-000000000001",
      "title": "The Great Record",
      "coverUrl": "https://cdn.example.test/cover.jpg",
      "artist": {
        "id": "20000000-0000-4000-8000-000000000001",
        "name": "Example Artist"
      },
      "rating": 10
    }
  ],
  "favoriteGenres": [
    {
      "id": "30000000-0000-4000-8000-000000000001",
      "name": "Rock",
      "ratedDiscCount": 14
    }
  ],
  "recentRatings": [
    {
      "discId": "10000000-0000-4000-8000-000000000010",
      "title": "Latest Record",
      "coverUrl": null,
      "artist": null,
      "rating": 8.5,
      "lastActivityAt": "2026-11-20T18:42:10.000Z"
    }
  ]
}
```

### Respuesta para `period=all`

```json
{
  "user": {
    "id": "6f8b6d5a-59a4-4e0e-8876-0ea3c5a53321",
    "displayName": "listener",
    "avatarUrl": null,
    "joinedAt": "2024-06-01T00:00:00.000Z"
  },
  "period": "all",
  "summary": {
    "ratedDiscCount": 126,
    "averageRating": 7.13,
    "distinctArtistCount": 88,
    "distinctGenreCount": 17
  },
  "communityRanking": { "position": 4, "eligibleUsers": 982 },
  "favoriteAlbums": [
    {
      "discId": "10000000-0000-4000-8000-000000000001",
      "title": "The Great Record",
      "coverUrl": "https://cdn.example.test/cover.jpg",
      "artist": {
        "id": "20000000-0000-4000-8000-000000000001",
        "name": "Example Artist"
      },
      "rating": 10
    }
  ],
  "favoriteGenres": [
    {
      "id": "30000000-0000-4000-8000-000000000001",
      "name": "Rock",
      "ratedDiscCount": 37
    }
  ],
  "recentRatings": [
    {
      "discId": "10000000-0000-4000-8000-000000000010",
      "title": "Latest Record",
      "coverUrl": null,
      "artist": null,
      "rating": 8.5,
      "lastActivityAt": "2026-11-20T18:42:10.000Z"
    }
  ]
}
```

### Usuario sin actividad en el periodo

```json
{
  "user": {
    "id": "6f8b6d5a-59a4-4e0e-8876-0ea3c5a53321",
    "displayName": "listener",
    "avatarUrl": null,
    "joinedAt": "2024-06-01T00:00:00.000Z"
  },
  "period": 2026,
  "summary": {
    "ratedDiscCount": 0,
    "averageRating": null,
    "distinctArtistCount": 0,
    "distinctGenreCount": 0
  },
  "communityRanking": { "position": null, "eligibleUsers": 416 },
  "favoriteAlbums": [],
  "favoriteGenres": [],
  "recentRatings": []
}
```

### Campos y cálculo

- Los elementos en `favoriteAlbums` y `recentRatings` comparten `discId`, `title`, `coverUrl`, `artist` y `rating`. `artist` y `coverUrl` pueden ser `null`; una puntuación cero es válida.
- `communityRanking.position` es ordinal y puede ser `null`; `eligibleUsers` cuenta la clasificación completa, sin el límite Top 20. Para un año coincide con `GET /api/community/dashboard/rankings?year=YYYY`.
- Resumen, favoritos y géneros usan la población individual del periodo, que puede diferir de la población anual del ranking de Comunidad.
- Las estadísticas usan una valoración vigente deduplicada por usuario/disco, excluyen puntuaciones nulas o fuera de 0–10 y agregan en PostgreSQL. El promedio de `all` se calcula sobre todas las puntuaciones elegibles acumuladas, no promediando medias anuales.
- `favoriteAlbums`: puntuación descendente, título ascendente e ID ascendente; cinco por defecto, máximo doce.
- `favoriteGenres`: discos elegibles distintos por género; cantidad descendente, nombre ascendente e ID ascendente; seis por defecto, máximo doce.

### Cohortes y periodo `all`

- 2025–2026: Rate, disco publicado y voto creado en el mismo año según los límites Europe/Madrid de la población histórica compartida.
- Desde 2027: cohortes compartidas de `rate_vote_events`, disco publicado durante el año y evento inicial `set` con `previous_value IS NULL` y `new_value IS NOT NULL`, manteniendo sus límites temporales existentes.
- `all` acumula estas cohortes anuales elegibles desde 2025 hasta el año actual UTC. No usa Rate sin filtros temporales ni reconstruye eventos anteriores. La consulta deduplica por usuario y disco después de unir cohortes.
- El ranking anual reutiliza la población y clasificación de Comunidad. La clasificación `all` cuenta discos de la población acumulada, con cantidad descendente, username ascendente e ID ascendente. Se incluyen cuentas desactivadas si tienen actividad elegible; una consulta directa de su perfil continúa respondiendo `404`.

### Actividad reciente

Son cinco discos distintos como máximo, ordenados por última actividad dentro del periodo descendente e ID ascendente. Se muestra la puntuación musical vigente válida. Una edición puede aparecer aunque el disco no pertenezca a la población estadística del periodo; esa actividad no suma un disco al resumen, favoritos, géneros ni ranking.

- 2025–2026: se consideran `createdAt` y `editedAt` de Rate, normalizados con la zona Europe/Madrid y los límites de año de la cohorte histórica.
- Desde 2027: se usan eventos `set` y `change` dentro de los límites UTC existentes. Los eventos no incorporan un filtro de año de publicación para recencia.
- `all`: se usa la actividad disponible en Rate y en eventos. El histórico de eventos no se reconstruye y su cobertura anterior al inicio de captura es parcial; Rate conserva las fechas de creación/modificación disponibles. Las fechas se devuelven en UTC.

### Compatibilidad del contrato principal

Este endpoint sustituye el contrato histórico de PERF-02a. Cambios incompatibles coordinables con la futura adaptación frontend:

- Se añade `period`, con año actual UTC por defecto y soporte `all`.
- Se añade `communityRanking`.
- `allTimeFavoriteAlbums` pasa a llamarse `favoriteAlbums` y ahora obedece al periodo.
- El parámetro `allTimeLimit` pasa a llamarse `albumLimit`; `genreLimit` conserva su nombre. Ambos siguen aceptando 1–12 con los valores por defecto 5 y 6.
- Se mantienen los nombres y forma de `user`, `summary`, `favoriteGenres` y `recentRatings`.

La adaptación frontend deberá solicitar el endpoint consolidado con `period`, tratar `position: null`, conservar la cabecera al cambiar de periodo y actualizar nombres de campo/parámetro. No adaptar el frontend en PERF-02c.2.

## GET `/api/users/:userId/public-profile/album-ranking`

Se mantiene temporalmente sin cambios por compatibilidad.

| Parámetro | Tipo   |    Por defecto | Restricción               |
| --------- | ------ | -------------: | ------------------------- |
| `year`    | entero | año actual UTC | 2025 hasta año actual UTC |
| `limit`   | entero |              5 | 1–12                      |

No admite `timeZone`.

```json
{
  "year": 2026,
  "items": [
    {
      "discId": "40000000-0000-4000-8000-000000000001",
      "title": "Annual Favorite",
      "coverUrl": "https://cdn.example.test/annual.jpg",
      "artist": {
        "id": "50000000-0000-4000-8000-000000000001",
        "name": "Annual Artist"
      },
      "rating": 9.5
    }
  ]
}
```

`items` devuelve hasta `limit` álbumes elegibles con el mismo DTO de álbum. Su cohorte anual y orden permanecen intactos.

## Vacíos y errores

- Perfil existente sin actividad estadística: `200`, contadores cero, nota media `null`, colecciones vacías y posición `null`; `eligibleUsers` sigue informando el total del ranking.
- Usuario sin posición por no tener puntuaciones elegibles: `position: null`; no se infiere a partir del resumen individual, porque las poblaciones pueden diferir.
- UUID inválido, periodo anterior a 2025, futuro o mal formado, y límites no enteros/fuera de rango: `400`.
- Usuario inexistente o desactivado: `404`.
- Falta de autenticación: `401`.
- Avatar, portada o artista ausentes: `null`.
