import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Rate } from '../entities/rate.entity';
import { RateVoteEvent } from '../entities/rate-vote-event.entity';
import { getCurrentScorePopulationQueryForAllUsers } from './helpers/current-score-population-query';
import { getEventSetCohortQueryForAllUsers } from './helpers/event-set-cohort-query';
import {
  CommunityDashboardRankingsResponse,
  CommunityDashboardRatesStatsResponse,
} from './community-dashboard-rates.types';

type UserCountRow = {
  userId: string;
  username: string;
  count: number | string;
};

type SummaryRow = {
  ratedDiscs: number | string;
  participatingUsers: number | string;
  averageRating: number | string | null;
};

type DistributionRow = { bucket: string; count: number | string };
type GenreRow = { id: string; name: string; ratedDiscs: number | string };
type StreakRow = { userId: string; username: string; days: number | string };

interface CommunityVotesPopulation {
  repository: 'rate' | 'event';
  ctes: string;
  parameters: unknown[];
}

interface CommunityRankingPopulation {
  repository: 'rate' | 'event';
  ctes: string;
  parameters: unknown[];
}

@Injectable()
export class CommunityDashboardRatesService {
  constructor(
    @InjectRepository(Rate)
    private readonly rateRepository: Pick<Repository<Rate>, 'query'>,
    @InjectRepository(RateVoteEvent)
    private readonly eventRepository: Pick<Repository<RateVoteEvent>, 'query'>,
  ) {}

  async getRankings(year: number): Promise<CommunityDashboardRankingsResponse> {
    const [rates, covers] = await Promise.all([
      year < 2027
        ? this.getHistoricalRateRanking(year)
        : this.getEventRateRanking(year),
      this.getCoverRanking(year),
    ]);
    return {
      year,
      topUsersByRates: rates.map((row) => ({
        user: { id: String(row.userId), username: String(row.username) },
        rateCount: Number(row.count),
      })),
      topUsersByCover: covers.map((row) => ({
        user: { id: String(row.userId), username: String(row.username) },
        totalCover: Number(row.count),
      })),
    };
  }

  async getStats(year: number): Promise<CommunityDashboardRatesStatsResponse> {
    const population = getCommunityVotesPopulation(year);
    const [summary, distribution, genres, currentStreaks] = await Promise.all([
      this.getYearSummary(population),
      this.getYearDistribution(population),
      this.getTopGenres(population),
      this.getCurrentStreaks(),
    ]);
    return {
      year,
      summary,
      ratingDistribution: distribution,
      currentStreaks,
      topGenres: genres,
    };
  }

  private async getAnnualRatesRanking(year: number): Promise<UserCountRow[]> {
    const population = getCommunityRankingPopulation(year);
    const repository =
      population.repository === 'rate'
        ? this.rateRepository
        : this.eventRepository;
    return repository.query(
      `${population.ctes}, ranked_users AS (
        SELECT users.id AS "userId", users.username,
          COUNT(DISTINCT current_scores."discId")::int AS count
        FROM current_scores
        INNER JOIN "users" users ON users.id = current_scores."userId"
        WHERE current_scores."currentRate" IS NOT NULL
          AND current_scores."currentRate" >= 0
          AND current_scores."currentRate" <= 10
        GROUP BY users.id, users.username
      )
      SELECT "userId", username, count
      FROM ranked_users
      ORDER BY count DESC, username ASC, "userId" ASC LIMIT 20`,
      population.parameters,
    ) as Promise<UserCountRow[]>;
  }

  private getHistoricalRateRanking(year: number): Promise<UserCountRow[]> {
    return this.getAnnualRatesRanking(year);
  }

  private getEventRateRanking(year: number): Promise<UserCountRow[]> {
    return this.getAnnualRatesRanking(year);
  }

  private async getCoverRanking(year: number): Promise<UserCountRow[]> {
    return this.rateRepository.query(
      `WITH bounds AS (
        SELECT make_date($1::int, 1, 1) AS year_start,
          make_date($1::int + 1, 1, 1) AS year_end
      )
      SELECT u.id AS "userId", u.username, COUNT(r.id)::int AS count
      FROM rate r JOIN "users" u ON u.id = r."userId"
      JOIN disc d ON d.id = r."discId" CROSS JOIN bounds
      WHERE r.cover IS NOT NULL AND d."releaseDate" >= bounds.year_start
        AND d."releaseDate" < bounds.year_end
      GROUP BY u.id, u.username
      ORDER BY count DESC, u.username ASC, u.id ASC LIMIT 20`,
      [year],
    ) as Promise<UserCountRow[]>;
  }

  private async getYearSummary(population: CommunityVotesPopulation): Promise<{
    ratedDiscs: number;
    participatingUsers: number;
    averageRating: number | null;
  }> {
    const repository =
      population.repository === 'rate'
        ? this.rateRepository
        : this.eventRepository;
    const rows = (await repository.query(
      `${population.ctes}, per_disc AS (
        SELECT disc_id, AVG(value) AS mean_rating
        FROM votes
        GROUP BY disc_id
      )
      SELECT COUNT(DISTINCT votes.disc_id)::int AS "ratedDiscs",
        COUNT(DISTINCT votes.user_id)::int AS "participatingUsers",
        (SELECT AVG(mean_rating) FROM per_disc) AS "averageRating"
      FROM votes`,
      population.parameters,
    )) as SummaryRow[];
    return {
      ratedDiscs: Number(rows[0]?.ratedDiscs ?? 0),
      participatingUsers: Number(rows[0]?.participatingUsers ?? 0),
      averageRating:
        rows[0]?.averageRating == null ? null : Number(rows[0].averageRating),
    };
  }

  private async getYearDistribution(
    population: CommunityVotesPopulation,
  ): Promise<CommunityDashboardRatesStatsResponse['ratingDistribution']> {
    const repository =
      population.repository === 'rate'
        ? this.rateRepository
        : this.eventRepository;
    const rows = (await repository.query(
      `${population.ctes}, bins(label, lower_bound, upper_bound, lower_inclusive, upper_inclusive) AS (
        VALUES ('0-1', 0::numeric, 1::numeric, true, true),
          ('>1-3', 1, 3, false, true), ('>3-5', 3, 5, false, true),
          ('>5-7', 5, 7, false, true), ('>7-10', 7, 10, false, false),
          ('10', 10, 10, true, true)
      )
      SELECT bins.label AS bucket, COUNT(votes.value)::int AS count
      FROM bins LEFT JOIN votes ON
        (votes.value > bins.lower_bound OR (bins.lower_inclusive AND votes.value = bins.lower_bound))
        AND (votes.value < bins.upper_bound OR (bins.upper_inclusive AND votes.value = bins.upper_bound))
      GROUP BY bins.label, bins.lower_bound ORDER BY bins.lower_bound`,
      population.parameters,
    )) as DistributionRow[];
    const labels = [
      {
        bucket: '0-1',
        label: '0–1',
        min: 0,
        max: 1,
        minInclusive: true,
        maxInclusive: true,
      },
      {
        bucket: '>1-3',
        label: '>1–3',
        min: 1,
        max: 3,
        minInclusive: false,
        maxInclusive: true,
      },
      {
        bucket: '>3-5',
        label: '>3–5',
        min: 3,
        max: 5,
        minInclusive: false,
        maxInclusive: true,
      },
      {
        bucket: '>5-7',
        label: '>5–7',
        min: 5,
        max: 7,
        minInclusive: false,
        maxInclusive: true,
      },
      {
        bucket: '>7-10',
        label: '>7–<10',
        min: 7,
        max: 10,
        minInclusive: false,
        maxInclusive: false,
      },
      {
        bucket: '10',
        label: '10',
        min: 10,
        max: 10,
        minInclusive: true,
        maxInclusive: true,
      },
    ];
    return labels.map((bin) => ({
      label: bin.label,
      min: bin.min,
      max: bin.max,
      minInclusive: bin.minInclusive,
      maxInclusive: bin.maxInclusive,
      count: Number(rows.find((row) => row.bucket === bin.bucket)?.count ?? 0),
    }));
  }

  private async getTopGenres(
    population: CommunityVotesPopulation,
  ): Promise<CommunityDashboardRatesStatsResponse['topGenres']> {
    const repository =
      population.repository === 'rate'
        ? this.rateRepository
        : this.eventRepository;
    const rows = (await repository.query(
      `${population.ctes}
      SELECT genre.id, genre.name, COUNT(DISTINCT votes.disc_id)::int AS "ratedDiscs"
      FROM votes JOIN genre ON genre.id = votes.genre_id
      GROUP BY genre.id, genre.name
      ORDER BY "ratedDiscs" DESC, genre.name ASC, genre.id ASC LIMIT 5`,
      population.parameters,
    )) as GenreRow[];
    return rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      ratedDiscs: Number(row.ratedDiscs),
    }));
  }

  private async getCurrentStreaks(): Promise<
    CommunityDashboardRatesStatsResponse['currentStreaks']
  > {
    const rows = (await this.eventRepository.query(
      `WITH activity_days AS (
        SELECT DISTINCT event.user_id, (event.occurred_at AT TIME ZONE 'Europe/Madrid')::date AS activity_day
        FROM rate_vote_events event
        WHERE event.event_type = 'set' AND event.occurred_at < ((CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Madrid')::date + 1)::timestamp AT TIME ZONE 'Europe/Madrid'
      ), grouped_days AS (
        SELECT user_id, activity_day,
          activity_day - ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY activity_day)::int AS streak_group
        FROM activity_days
      ), streaks AS (
        SELECT user_id, COUNT(*)::int AS days, MAX(activity_day) AS latest_day
        FROM grouped_days GROUP BY user_id, streak_group
      )
      SELECT users.id AS "userId", users.username, streaks.days
      FROM streaks JOIN "users" users ON users.id = streaks.user_id
      WHERE streaks.latest_day >= (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Madrid')::date - 1
      ORDER BY streaks.days DESC, users.username ASC, users.id ASC LIMIT 5`,
    )) as StreakRow[];
    return rows.map((row) => ({
      user: { id: String(row.userId), username: String(row.username) },
      days: Number(row.days),
    }));
  }
}

function getCommunityRankingPopulation(
  year: number,
): CommunityRankingPopulation {
  const population = getCurrentScorePopulationQueryForAllUsers(year);
  return {
    repository: population.repository,
    ctes: `WITH ${population.ctes}`,
    parameters: population.parameters,
  };
}

function getCommunityVotesPopulation(year: number): CommunityVotesPopulation {
  if (year <= 2026) {
    const population = getCurrentScorePopulationQueryForAllUsers(year);
    return {
      repository: 'rate',
      ctes: `WITH ${population.ctes}, votes AS (
        SELECT current_scores."userId" AS user_id,
          current_scores."discId" AS disc_id,
          current_scores."currentRate"::numeric AS value,
          disc."genreId" AS genre_id
        FROM current_scores
        INNER JOIN disc ON disc.id = current_scores."discId"
        WHERE current_scores."currentRate" IS NOT NULL
          AND current_scores."currentRate" >= 0
          AND current_scores."currentRate" <= 10
      )`,
      parameters: population.parameters,
    };
  }

  const population = getEventSetCohortQueryForAllUsers(year);
  return {
    repository: 'event',
    ctes: `WITH ${population.eligibleSetEventsCte}, ranked_votes AS (
      SELECT eligible_set_events."userId" AS user_id,
        eligible_set_events."discId" AS disc_id,
        event.new_value::numeric AS value,
        disc."genreId" AS genre_id,
        ROW_NUMBER() OVER (
          PARTITION BY eligible_set_events."userId", eligible_set_events."discId"
          ORDER BY eligible_set_events."occurredAt" DESC,
            eligible_set_events."eventId" DESC
        ) AS duplicate_position
      FROM eligible_set_events
      INNER JOIN rate_vote_events event
        ON event.id = eligible_set_events."eventId"
      INNER JOIN disc ON disc.id = eligible_set_events."discId"
      WHERE event.new_value >= 0
        AND event.new_value <= 10
    ), votes AS (
      SELECT user_id, disc_id, value, genre_id
      FROM ranked_votes
      WHERE duplicate_position = 1
    )`,
    parameters: population.parameters,
  };
}
