import { BadRequestException } from '@nestjs/common';
import { getLocalYearInstantBounds } from './local-year-instant-bounds';

export interface EventSetCohortQuery {
  year: number;
  timeZone: string;
  eligibleSetEventsCte: string;
  parameters: unknown[];
}

/** Shared eligible event population for modern Rates statistics. */
export function getEventSetCohortQuery(
  userId: string,
  year: number,
  requestedTimeZone?: string,
): EventSetCohortQuery {
  return buildEventSetCohortQuery(userId, year, requestedTimeZone);
}

/** Shared modern cohort for community-wide aggregates and rankings. */
export function getEventSetCohortQueryForAllUsers(
  year: number,
  requestedTimeZone?: string,
): EventSetCohortQuery {
  return buildEventSetCohortQuery(undefined, year, requestedTimeZone);
}

function buildEventSetCohortQuery(
  userId: string | undefined,
  year: number,
  requestedTimeZone?: string,
): EventSetCohortQuery {
  if (
    userId !== undefined &&
    (typeof userId !== 'string' || userId.trim().length === 0)
  ) {
    throw new BadRequestException('A user is required for event cohorts.');
  }
  if (!Number.isInteger(year) || year < 2027 || year > 9998) {
    throw new BadRequestException(
      'Event set cohorts support years from 2027 onward.',
    );
  }

  const timeZone = requestedTimeZone ?? 'UTC';
  if (!isValidTimeZone(timeZone)) {
    throw new BadRequestException('timeZone must be a valid IANA time zone.');
  }
  const bounds = getLocalYearInstantBounds(year, timeZone);
  const userFilter = userId === undefined ? '' : 'event.user_id = $1 AND';
  const offset = userId === undefined ? 0 : 1;
  const parameter = (index: number) => `$${index + offset}`;
  return {
    year,
    timeZone,
    eligibleSetEventsCte: `
      eligible_set_events AS (
        SELECT
          event.id AS "eventId",
          event.user_id AS "userId",
          event.occurred_at AS "occurredAt",
          event.disc_id AS "discId",
          disc."releaseDate"::text AS "releaseDate"
        FROM rate_vote_events event
        INNER JOIN disc ON disc.id = event.disc_id
        WHERE ${userFilter}
          event.event_type = 'set'
          AND event.previous_value IS NULL
          AND event.new_value IS NOT NULL
          AND disc."releaseDate" >= ${parameter(1)}::date
          AND disc."releaseDate" < ${parameter(2)}::date
          AND event.occurred_at >= ${parameter(3)}::timestamptz
          AND event.occurred_at < ${parameter(4)}::timestamptz
      )`,
    parameters: [
      ...(userId === undefined ? [] : [userId]),
      `${year}-01-01`,
      `${year + 1}-01-01`,
      bounds.start,
      bounds.end,
    ],
  };
}

function isValidTimeZone(timeZone: string): boolean {
  if (typeof timeZone !== 'string' || timeZone.length === 0) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(0);
    return true;
  } catch {
    return false;
  }
}
