# Contrato API — perfil público musical

Referencia backend para la futura integración de `riffvalley-app-front`. Ambos endpoints están implementados en `riffvalley-app-back`; el trabajo frontend sigue pendiente.

## Autenticación y acceso

- Ambas rutas requieren una sesión/token válido (`@Auth()`).
- Cualquier usuario autenticado puede consultar perfiles propios y ajenos; no se exige rol mínimo adicional.
- El ID del perfil debe ser UUID.
- Un usuario inexistente o desactivado responde `404`.
- Las respuestas incluyen únicamente campos públicos. No incluyen email, roles, permisos internos, tokens, notas administrativas ni configuración privada.

## GET `/api/users/:userId/public-profile`

### Parámetros

| Parámetro      | Tipo   | Por defecto | Restricción |
| -------------- | ------ | ----------: | ----------- |
| `allTimeLimit` | entero |           5 | 1–12        |
| `genreLimit`   | entero |           6 | 1–12        |

`recentRatings` siempre devuelve como máximo cinco elementos; no tiene parámetro de límite.

### Respuesta completa de ejemplo

```json
{
  "user": {
    "id": "6f8b6d5a-59a4-4e0e-8876-0ea3c5a53321",
    "displayName": "listener",
    "avatarUrl": null,
    "joinedAt": "2024-06-01T00:00:00.000Z"
  },
  "summary": {
    "ratedDiscCount": 42,
    "averageRating": 7.25,
    "distinctArtistCount": 31,
    "distinctGenreCount": 9
  },
  "allTimeFavoriteAlbums": [
    {
      "discId": "10000000-0000-4000-8000-000000000001",
      "title": "The Great Record",
      "coverUrl": "https://cdn.example.test/cover.jpg",
      "artist": {
        "id": "20000000-0000-4000-8000-000000000001",
        "name": "Example Artist"
      },
      "rating": 10
    },
    {
      "discId": "10000000-0000-4000-8000-000000000002",
      "title": "Another Record",
      "coverUrl": null,
      "artist": null,
      "rating": 0
    }
  ],
  "favoriteGenres": [
    {
      "id": "30000000-0000-4000-8000-000000000001",
      "name": "Rock",
      "ratedDiscCount": 14
    },
    {
      "id": "30000000-0000-4000-8000-000000000002",
      "name": "Jazz",
      "ratedDiscCount": 8
    }
  ],
  "recentRatings": [
    {
      "discId": "10000000-0000-4000-8000-000000000010",
      "title": "Latest Record",
      "coverUrl": "https://cdn.example.test/latest.jpg",
      "artist": {
        "id": "20000000-0000-4000-8000-000000000010",
        "name": "Recent Artist"
      },
      "rating": 8.5,
      "lastActivityAt": "2026-11-20T18:42:10.000Z"
    },
    {
      "discId": "10000000-0000-4000-8000-000000000011",
      "title": "Recent Record Two",
      "coverUrl": null,
      "artist": null,
      "rating": 7,
      "lastActivityAt": "2026-11-18T10:15:00.000Z"
    },
    {
      "discId": "10000000-0000-4000-8000-000000000012",
      "title": "Recent Record Three",
      "coverUrl": "https://cdn.example.test/three.jpg",
      "artist": {
        "id": "20000000-0000-4000-8000-000000000012",
        "name": "Third Artist"
      },
      "rating": 6,
      "lastActivityAt": "2026-11-15T08:00:00.000Z"
    },
    {
      "discId": "10000000-0000-4000-8000-000000000013",
      "title": "Recent Record Four",
      "coverUrl": null,
      "artist": {
        "id": "20000000-0000-4000-8000-000000000013",
        "name": "Fourth Artist"
      },
      "rating": 9,
      "lastActivityAt": "2026-11-10T09:30:00.000Z"
    },
    {
      "discId": "10000000-0000-4000-8000-000000000014",
      "title": "Recent Record Five",
      "coverUrl": "https://cdn.example.test/five.jpg",
      "artist": null,
      "rating": 5.5,
      "lastActivityAt": "2026-11-01T12:00:00.000Z"
    }
  ]
}
```

Albums in `allTimeFavoriteAlbums` and `recentRatings` have the same fields: `discId`, `title`, `coverUrl`, `artist`, and `rating`; recent ratings also include `lastActivityAt`. `coverUrl` and `artist` are nullable. A musical score of zero is valid.

### Cálculos y orden

- Historical aggregates use the currently selected non-null musical score for each user/disc pair. Duplicate rows collapse to the row with the latest rating activity, then rate ID descending.
- The summary counts distinct rated discs, artists, and genres; `averageRating` averages the deduplicated current scores.
- `allTimeFavoriteAlbums` uses the full available history, independent of release year and vote date. It sorts rating descending, title ascending, disc ID ascending.
- `favoriteGenres` counts distinct rated discs per genre and sorts count descending, genre name ascending, genre ID ascending.
- `recentRatings` is independent of the annual selector. It sorts the current score's latest activity (`createdAt` or `editedAt`) descending, disc ID ascending.

## GET `/api/users/:userId/public-profile/album-ranking`

### Parámetros

| Parámetro | Tipo   |    Por defecto | Restricción                  |
| --------- | ------ | -------------: | ---------------------------- |
| `year`    | entero | año actual UTC | 2025 hasta el año actual UTC |
| `limit`   | entero |              5 | 1–12                         |

No hay parámetro `timeZone` en este endpoint.

### Respuesta completa de ejemplo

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
    },
    {
      "discId": "40000000-0000-4000-8000-000000000002",
      "title": "Second Annual Favorite",
      "coverUrl": null,
      "artist": null,
      "rating": 0
    }
  ]
}
```

`items` contains up to `limit` eligible albums. Each uses the same album shape as `allTimeFavoriteAlbums`; `coverUrl` and `artist` may be `null`.

### Elegibilidad y orden

- 2025–2026 use the existing Rate cohort: release year and vote creation year must qualify under the existing Europe/Madrid bounds. The current score is selected using the existing deterministic `editedAt`, `createdAt`, and Rate ID order.
- From 2027 onward, eligible annual activity comes from qualifying `set` events in UTC. The displayed score remains the current Rate score, not the event payload; event coverage retains the existing partial-coverage caveat.
- Both cohorts return at most one current score per disc. Null and out-of-range scores are excluded; zero is preserved.
- Results sort by score descending, title ascending, disc ID ascending. PostgreSQL applies `LIMIT`.
- The yearly request does not fetch or recalculate the historical profile blocks.

PERF-02c.1 aligns Community's annual eligibility filters with these shared cohort populations. The existing profile endpoints and their response contracts remain unchanged by that correction. Community aggregate metrics may retain metric-specific score semantics while sharing the same annual eligibility.

## Vacíos y errores

- A valid profile with no rated discs returns `200`, zero summary counts, `averageRating: null`, and empty `allTimeFavoriteAlbums`, `favoriteGenres`, and `recentRatings` arrays.
- A valid annual year with no eligible discs returns `200` with the requested `year` and `items: []`.
- Missing avatar/cover/artist data is represented as `null`.
- Missing or invalid authentication: `401`.
- Invalid user UUID, unsupported/future year, or out-of-range/non-integer limits: `400`.
- User not found or deactivated: `404`.
