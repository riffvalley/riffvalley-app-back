import {
  getCurrentScorePopulationQuery,
  getCurrentScorePopulationQueryForAllUsers,
  CurrentScorePopulationQuery,
} from '../../stats/helpers/current-score-population-query';
import type { PublicProfilePeriod } from '../dto/public-profile-query.dto';
import { getPublicProfileCurrentYear } from '../dto/public-profile-period.constants';

export interface PublicProfileScorePopulationQuery {
  ctes: string;
  parameters: unknown[];
}

/** Builds a profile's annual cohort, or one SQL population from all annual cohorts. */
export function getPublicProfileScorePopulationQuery(
  userId: string | undefined,
  period: PublicProfilePeriod,
): PublicProfileScorePopulationQuery {
  if (period !== 'all') {
    const population = userId
      ? getCurrentScorePopulationQuery(userId, period)
      : getCurrentScorePopulationQueryForAllUsers(period);
    return {
      ctes: population.ctes,
      parameters: population.parameters,
    };
  }

  const years = Array.from(
    {
      length: Math.max(0, getPublicProfileCurrentYear() - 2025 + 1),
    },
    (_, index) => 2025 + index,
  );
  const parameters: unknown[] = [];
  const annualCtes = years.map((year) => {
    const population = getYearPopulation(userId, year);
    const offset = parameters.length;
    parameters.push(...population.parameters);
    const sql = rebaseParameters(population.ctes, offset);
    return `annual_scores_${year} AS (
      WITH ${sql}
      SELECT "userId", "discId", "currentRate", ${year}::int AS cohort_year
      FROM current_scores
    )`;
  });
  const annualNames = years.map(
    (year) => `SELECT * FROM annual_scores_${year}`,
  );
  const unionSql =
    annualNames.length > 0
      ? annualNames.join('\nUNION ALL\n')
      : 'SELECT NULL::uuid AS "userId", NULL::uuid AS "discId", NULL::numeric AS "currentRate", NULL::int AS cohort_year WHERE FALSE';

  return {
    ctes: `${annualCtes.join(',\n')}, cohort_scores AS (
      ${unionSql}
    ), ranked_cohort_scores AS (
      SELECT "userId", "discId", "currentRate",
        ROW_NUMBER() OVER (
          PARTITION BY "userId", "discId"
          ORDER BY cohort_year DESC
        ) AS duplicate_position
      FROM cohort_scores
    ), current_scores AS (
      SELECT "userId", "discId", "currentRate"
      FROM ranked_cohort_scores
      WHERE duplicate_position = 1
    )`,
    parameters,
  };
}

function getYearPopulation(
  userId: string | undefined,
  year: number,
): CurrentScorePopulationQuery {
  return userId
    ? getCurrentScorePopulationQuery(userId, year)
    : getCurrentScorePopulationQueryForAllUsers(year);
}

function rebaseParameters(sql: string, offset: number): string {
  return sql.replace(/\$(\d+)/gu, (_match, parameter: string) => {
    return `$${Number(parameter) + offset}`;
  });
}
