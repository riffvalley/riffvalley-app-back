import { PublicProfileScorePopulationQuery } from './public-profile-score-population.loader';

export interface PublicProfileAggregateQuery {
  sql: string;
  parameters: unknown[];
}

export function buildPublicProfileSummaryQuery(
  population: PublicProfileScorePopulationQuery,
): PublicProfileAggregateQuery {
  return {
    sql: `WITH ${population.ctes}, valid_current_scores AS (
      SELECT "discId", "currentRate"
      FROM current_scores
      WHERE "currentRate" IS NOT NULL
        AND "currentRate" >= 0 AND "currentRate" <= 10
    )
    SELECT COUNT(DISTINCT valid_current_scores."discId")::int AS "ratedDiscCount",
      AVG(valid_current_scores."currentRate") AS "averageRating",
      COUNT(DISTINCT artist.id)::int AS "distinctArtistCount",
      COUNT(DISTINCT genre.id)::int AS "distinctGenreCount"
    FROM valid_current_scores
    INNER JOIN disc ON disc.id = valid_current_scores."discId"
    LEFT JOIN artist ON artist.id = disc."artistId"
    LEFT JOIN genre ON genre.id = disc."genreId"`,
    parameters: population.parameters,
  };
}

export function buildPublicProfileFavoriteAlbumsQuery(
  population: PublicProfileScorePopulationQuery,
  limit: number,
): PublicProfileAggregateQuery {
  const limitParameter = population.parameters.length + 1;
  return {
    sql: `WITH ${population.ctes}
    SELECT disc.id AS "discId",
      disc.name AS title,
      disc.image AS "coverUrl",
      artist.id AS "artistId",
      artist.name AS "artistName",
      current_scores."currentRate" AS rating
    FROM current_scores
    INNER JOIN disc ON disc.id = current_scores."discId"
    LEFT JOIN artist ON artist.id = disc."artistId"
    WHERE current_scores."currentRate" IS NOT NULL
      AND current_scores."currentRate" >= 0
      AND current_scores."currentRate" <= 10
    ORDER BY current_scores."currentRate" DESC, disc.name ASC, disc.id ASC
    LIMIT $${limitParameter}`,
    parameters: [...population.parameters, limit],
  };
}

export function buildPublicProfileFavoriteGenresQuery(
  population: PublicProfileScorePopulationQuery,
  limit: number,
): PublicProfileAggregateQuery {
  const limitParameter = population.parameters.length + 1;
  return {
    sql: `WITH ${population.ctes}
    SELECT genre.id AS id,
      genre.name AS name,
      COUNT(DISTINCT current_scores."discId")::int AS "ratedDiscCount"
    FROM current_scores
    INNER JOIN disc ON disc.id = current_scores."discId"
    INNER JOIN genre ON genre.id = disc."genreId"
    WHERE current_scores."currentRate" IS NOT NULL
      AND current_scores."currentRate" >= 0
      AND current_scores."currentRate" <= 10
    GROUP BY genre.id, genre.name
    ORDER BY "ratedDiscCount" DESC, genre.name ASC, genre.id ASC
    LIMIT $${limitParameter}`,
    parameters: [...population.parameters, limit],
  };
}
