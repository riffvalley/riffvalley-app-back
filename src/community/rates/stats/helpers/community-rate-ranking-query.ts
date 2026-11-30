import { CurrentScorePopulationQuery } from './current-score-population-query';

export const COMMUNITY_RATE_RANKING_ORDER =
  'count DESC, username ASC, "userId" ASC';

/** Shared classification population and ordering for Community and public profiles. */
export function buildCommunityRateRankingCtes(
  population: Pick<CurrentScorePopulationQuery, 'ctes'>,
): string {
  return `WITH ${population.ctes}, rated_user_counts AS (
    SELECT current_scores."userId",
      COUNT(DISTINCT current_scores."discId")::int AS count
    FROM current_scores
    WHERE current_scores."currentRate" IS NOT NULL
      AND current_scores."currentRate" >= 0
      AND current_scores."currentRate" <= 10
    GROUP BY current_scores."userId"
  ), ranked_users AS (
    SELECT users.id AS "userId", users.username, rated_user_counts.count
    FROM rated_user_counts
    INNER JOIN "users" users ON users.id = rated_user_counts."userId"
  )`;
}
