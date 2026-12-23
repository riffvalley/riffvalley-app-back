import {
  buildCommunityRateRankingCtes,
  COMMUNITY_RATE_RANKING_ORDER,
} from '../../stats/helpers/community-rate-ranking-query';
import { PublicProfileScorePopulationQuery } from './public-profile-score-population.loader';

export interface PublicProfileRankingQuery {
  sql: string;
  parameters: unknown[];
}

/** Uses Community's complete annual ranking population, order, and tie breaks. */
export function buildPublicProfileRankingQuery(
  population: PublicProfileScorePopulationQuery,
  userId: string,
): PublicProfileRankingQuery {
  const targetParameter = population.parameters.length + 1;
  const rankingCtes = buildCommunityRateRankingCtes(population);
  return {
    sql: `${rankingCtes}, numbered_users AS (
      SELECT "userId", ROW_NUMBER() OVER (
        ORDER BY ${COMMUNITY_RATE_RANKING_ORDER}
      )::int AS position
      FROM ranked_users
    )
    SELECT
      (SELECT position FROM numbered_users WHERE "userId" = $${targetParameter}) AS position,
      (SELECT COUNT(*)::int FROM ranked_users) AS "eligibleUsers"`,
    parameters: [...population.parameters, userId],
  };
}
