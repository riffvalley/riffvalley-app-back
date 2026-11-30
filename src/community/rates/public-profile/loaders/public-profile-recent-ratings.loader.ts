import { getHistoricalMadridYearBounds } from '../../stats/helpers/historical-madrid-year-bounds';
import { getLocalYearInstantBounds } from '../../stats/helpers/local-year-instant-bounds';
import type { PublicProfilePeriod } from '../dto/public-profile-query.dto';
import { PUBLIC_PROFILE_RECENT_RATINGS_LIMIT } from '../dto/public-profile-period.constants';

export interface PublicProfileRecentRatingsQuery {
  sql: string;
  parameters: unknown[];
}

export function buildPublicProfileRecentRatingsQuery(
  userId: string,
  period: PublicProfilePeriod,
): PublicProfileRecentRatingsQuery {
  const currentRatingsCte = `ranked_current_rates AS (
    SELECT rate."discId" AS disc_id,
      rate.rate::numeric AS rating,
      ROW_NUMBER() OVER (
        PARTITION BY rate."discId"
        ORDER BY rate."editedAt" DESC NULLS LAST,
          rate."createdAt" DESC, rate.id DESC
      ) AS current_position
    FROM rate
    WHERE rate."userId" = $1
  ), valid_current_rates AS (
    SELECT disc_id, rating
    FROM ranked_current_rates
    WHERE current_position = 1 AND rating >= 0 AND rating <= 10
  )`;

  const activity = getActivityQuery(period);
  return {
    sql: `WITH ${currentRatingsCte}, activity_candidates AS (
      ${activity.sql}
    ), last_activity AS (
      SELECT disc_id, MAX(activity_at) AS last_activity_at
      FROM activity_candidates
      GROUP BY disc_id
    )
    SELECT disc.id AS "discId",
      disc.name AS title,
      disc.image AS "coverUrl",
      artist.id AS "artistId",
      artist.name AS "artistName",
      valid_current_rates.rating AS rating,
      TO_CHAR(last_activity.last_activity_at AT TIME ZONE 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.MS') || 'Z' AS "lastActivityAt"
    FROM last_activity
    INNER JOIN valid_current_rates ON valid_current_rates.disc_id = last_activity.disc_id
    INNER JOIN disc ON disc.id = last_activity.disc_id
    LEFT JOIN artist ON artist.id = disc."artistId"
    ORDER BY last_activity.last_activity_at DESC, disc.id ASC
    LIMIT ${PUBLIC_PROFILE_RECENT_RATINGS_LIMIT}`,
    parameters: [userId, ...activity.parameters],
  };
}

function getActivityQuery(period: PublicProfilePeriod): {
  sql: string;
  parameters: unknown[];
} {
  if (typeof period === 'number' && period <= 2026) {
    const bounds = getHistoricalMadridYearBounds(period);
    return {
      sql: `SELECT rate."discId" AS disc_id,
        activity.activity_at
      FROM rate
      CROSS JOIN LATERAL (VALUES
        (CASE WHEN pg_typeof(rate."createdAt") = 'timestamp with time zone'::regtype
          THEN rate."createdAt"
          ELSE rate."createdAt" AT TIME ZONE 'Europe/Madrid' END),
        (CASE WHEN pg_typeof(rate."editedAt") = 'timestamp with time zone'::regtype
          THEN rate."editedAt"
          ELSE rate."editedAt" AT TIME ZONE 'Europe/Madrid' END)
      ) AS activity(activity_at)
      WHERE rate."userId" = $1
        AND activity.activity_at >= $2::timestamptz
        AND activity.activity_at < $3::timestamptz`,
      parameters: [
        bounds.rateCreatedAtStartInstantUtc,
        bounds.rateCreatedAtEndInstantUtc,
      ],
    };
  }

  if (typeof period === 'number') {
    const bounds = getLocalYearInstantBounds(period, 'UTC');
    return {
      sql: `SELECT event.disc_id AS disc_id, event.occurred_at AS activity_at
        FROM rate_vote_events event
        WHERE event.user_id = $1
          AND event.event_type IN ('set', 'change')
          AND event.disc_id IS NOT NULL
          AND event.occurred_at >= $2::timestamptz
          AND event.occurred_at < $3::timestamptz`,
      parameters: [bounds.start, bounds.end],
    };
  }

  return {
    sql: `SELECT rate."discId" AS disc_id,
        activity.activity_at
      FROM rate
      CROSS JOIN LATERAL (VALUES
        (CASE WHEN pg_typeof(rate."createdAt") = 'timestamp with time zone'::regtype
          THEN rate."createdAt"
          ELSE rate."createdAt" AT TIME ZONE 'Europe/Madrid' END),
        (CASE WHEN pg_typeof(rate."editedAt") = 'timestamp with time zone'::regtype
          THEN rate."editedAt"
          ELSE rate."editedAt" AT TIME ZONE 'Europe/Madrid' END)
      ) AS activity(activity_at)
      WHERE rate."userId" = $1
    UNION ALL
      SELECT event.disc_id AS disc_id, event.occurred_at AS activity_at
      FROM rate_vote_events event
      WHERE event.user_id = $1
        AND event.event_type IN ('set', 'change')
        AND event.disc_id IS NOT NULL`,
    parameters: [],
  };
}
