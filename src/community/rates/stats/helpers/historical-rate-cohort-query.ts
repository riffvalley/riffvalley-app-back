import { BadRequestException } from '@nestjs/common';
import { getHistoricalMadridYearBounds } from './historical-madrid-year-bounds';

export interface HistoricalRateCohortQuery {
  year: 2025 | 2026;
  eligibleRateRowsCte: string;
  parameters: unknown[];
}

/** Shared population filter for the historical selector and its aggregations. */
export function getHistoricalRateCohortQuery(
  userId: string,
  year: number,
): HistoricalRateCohortQuery {
  return buildHistoricalRateCohortQuery(year, userId);
}

/** Shared historical cohort for community-wide aggregates and rankings. */
export function getHistoricalRateCohortQueryForAllUsers(
  year: number,
): HistoricalRateCohortQuery {
  return buildHistoricalRateCohortQuery(year);
}

function buildHistoricalRateCohortQuery(
  year: number,
  userId?: string,
): HistoricalRateCohortQuery {
  if (year !== 2025 && year !== 2026) {
    throw new BadRequestException(
      'Historical Rate cohorts support only 2025 and 2026.',
    );
  }

  const bounds = getHistoricalMadridYearBounds(year);
  const userFilter = userId === undefined ? '' : 'rate."userId" = $1 AND';
  const offset = userId === undefined ? 0 : 1;
  const parameter = (index: number) => `$${index + offset}`;
  return {
    year,
    eligibleRateRowsCte: `
      eligible_rate_rows AS (
        SELECT
          rate.id AS "rateId",
          rate."userId" AS "userId",
          rate."discId" AS "discId",
          disc."releaseDate"::text AS "releaseDate",
          CASE
            WHEN pg_typeof(rate."createdAt") = 'timestamp with time zone'::regtype
              THEN rate."createdAt" AT TIME ZONE 'Europe/Madrid'
            ELSE rate."createdAt"::timestamp without time zone
          END AS "createdAtLocal",
          rate.rate AS "currentRate",
          rate."editedAt" AS "editedAt",
          rate."createdAt" AS "createdAt"
        FROM rate
        INNER JOIN disc ON disc.id = rate."discId"
        WHERE ${userFilter}
          disc."releaseDate" >= ${parameter(1)}::date
          AND disc."releaseDate" < ${parameter(2)}::date
          AND CASE
            WHEN pg_typeof(rate."createdAt") = 'timestamp with time zone'::regtype
              THEN rate."createdAt" >= ${parameter(5)}::timestamptz
                AND rate."createdAt" < ${parameter(6)}::timestamptz
            ELSE rate."createdAt" >= ${parameter(3)}::timestamp without time zone
              AND rate."createdAt" < ${parameter(4)}::timestamp without time zone
          END
      )`,
    parameters: [
      ...(userId === undefined ? [] : [userId]),
      bounds.releaseDateStart,
      bounds.releaseDateEnd,
      bounds.rateCreatedAtStartLocal,
      bounds.rateCreatedAtEndLocal,
      bounds.rateCreatedAtStartInstantUtc,
      bounds.rateCreatedAtEndInstantUtc,
    ],
  };
}
