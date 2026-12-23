import { BadRequestException } from '@nestjs/common';
import {
  getEventSetCohortQuery,
  getEventSetCohortQueryForAllUsers,
} from './event-set-cohort-query';
import {
  getHistoricalRateCohortQuery,
  getHistoricalRateCohortQueryForAllUsers,
} from './historical-rate-cohort-query';

export interface CurrentScorePopulationQuery {
  repository: 'rate' | 'event';
  ctes: string;
  parameters: unknown[];
}

/** Shared annual population and deterministic current Rate selection for EST-BE-8+. */
export function getCurrentScorePopulationQuery(
  userId: string,
  year: number,
  timeZone?: string,
): CurrentScorePopulationQuery {
  return buildCurrentScorePopulationQuery(userId, year, timeZone);
}

/** Shared annual score population for aggregations across all eligible users. */
export function getCurrentScorePopulationQueryForAllUsers(
  year: number,
  timeZone?: string,
): CurrentScorePopulationQuery {
  return buildCurrentScorePopulationQuery(undefined, year, timeZone);
}

function buildCurrentScorePopulationQuery(
  userId: string | undefined,
  year: number,
  timeZone?: string,
): CurrentScorePopulationQuery {
  if (year === 2025 || year === 2026) {
    const query =
      userId === undefined
        ? getHistoricalRateCohortQueryForAllUsers(year)
        : getHistoricalRateCohortQuery(userId, year);
    const partition = userId === undefined ? '"userId", "discId"' : '"discId"';
    return {
      repository: 'rate',
      ctes: `eligible_rate_rows AS (${query.eligibleRateRowsCte
        .replace(/^\s*eligible_rate_rows AS \(/u, '')
        .replace(/\)\s*$/u, '')}), ranked_current_rates AS (
        SELECT "userId", "discId", "currentRate",
          MAX("createdAtLocal") OVER (PARTITION BY ${partition}) AS "latestEligibleAt",
          ROW_NUMBER() OVER (
            PARTITION BY ${partition}
            ORDER BY "editedAt" DESC NULLS LAST, "createdAt" DESC, "rateId" DESC
          ) AS current_position
        FROM eligible_rate_rows
      ), current_scores AS (
        SELECT "userId", "discId", "currentRate", "latestEligibleAt" AS "eligibleAt"
        FROM ranked_current_rates
        WHERE current_position = 1
      )`,
      parameters: query.parameters,
    };
  }

  if (year < 2027) {
    throw new BadRequestException(
      'Current score populations support years from 2025 onward.',
    );
  }

  const query =
    userId === undefined
      ? getEventSetCohortQueryForAllUsers(year, timeZone)
      : getEventSetCohortQuery(userId, year, timeZone);
  const partition =
    userId === undefined ? 'rate."userId", rate."discId"' : 'rate."discId"';
  const eventPartition = '"userId", "discId"';
  const rateUserFilter = userId === undefined ? '' : 'WHERE rate."userId" = $6';
  const rateJoin =
    userId === undefined
      ? 'rate."discId" = eligible_discs."discId" AND rate."userId" = eligible_discs."userId"'
      : 'rate."discId" = eligible_discs."discId"';
  return {
    repository: 'event',
    ctes: `eligible_set_events AS (${query.eligibleSetEventsCte
      .replace(/^\s*eligible_set_events AS \(/u, '')
      .replace(/\)\s*$/u, '')}), eligible_discs AS (
      SELECT "userId", "discId", MAX("occurredAt") AS "eligibleAt"
      FROM eligible_set_events
      GROUP BY ${eventPartition}
    ), ranked_current_rates AS (
      SELECT rate."userId" AS "userId", rate."discId" AS "discId", rate.rate AS "currentRate",
        eligible_discs."eligibleAt" AS "eligibleAt",
        ROW_NUMBER() OVER (
          PARTITION BY ${partition}
          ORDER BY rate."editedAt" DESC NULLS LAST, rate."createdAt" DESC, rate.id DESC
        ) AS current_position
      FROM eligible_discs
      INNER JOIN rate ON ${rateJoin}
      ${rateUserFilter}
    ), current_scores AS (
      SELECT "userId", "discId", "currentRate", "eligibleAt"
      FROM ranked_current_rates
      WHERE current_position = 1
    )`,
    parameters:
      userId === undefined ? query.parameters : [...query.parameters, userId],
  };
}
