import { buildPublicProfileRankingQuery } from '../public-profile-ranking.loader';
import { buildPublicProfileRecentRatingsQuery } from '../public-profile-recent-ratings.loader';
import { getPublicProfileScorePopulationQuery } from '../public-profile-score-population.loader';

describe('public profile period loaders', () => {
  const userId = '123e4567-e89b-42d3-a456-426614174111';

  it('combines all eligible cohorts in one SQL population and deduplicates user/disc pairs', () => {
    const population = getPublicProfileScorePopulationQuery(userId, 'all');

    expect(population.ctes).toContain('annual_scores_2025');
    expect(population.ctes).toContain('annual_scores_2026');
    expect(population.ctes).toContain('UNION ALL');
    expect(population.ctes).toContain('PARTITION BY "userId", "discId"');
    expect(population.ctes).toContain('WHERE duplicate_position = 1');
    expect(population.parameters).toHaveLength(14);
    expect(population.parameters[0]).toBe(userId);
    expect(population.parameters[7]).toBe(userId);
  });

  it('uses the shared modern event cohort when requesting a modern year', () => {
    const population = getPublicProfileScorePopulationQuery(userId, 2027);

    expect(population.ctes).toContain("event.event_type = 'set'");
    expect(population.ctes).toContain('event.previous_value IS NULL');
    expect(population.ctes).toContain('disc."releaseDate" >= $2::date');
    expect(population.parameters).toHaveLength(6);
    expect(population.parameters[0]).toBe(userId);
    expect(population.parameters[5]).toBe(userId);
  });

  it('builds a complete Community position query without a Top 20 limit', () => {
    const population = getPublicProfileScorePopulationQuery(undefined, 2026);
    const ranking = buildPublicProfileRankingQuery(population, userId);

    expect(ranking.sql).toContain('COUNT(DISTINCT current_scores."discId")');
    expect(ranking.sql).toContain(
      'ORDER BY count DESC, username ASC, "userId" ASC',
    );
    expect(ranking.sql).toContain('ROW_NUMBER() OVER');
    expect(ranking.sql).toContain('COUNT(*)::int FROM ranked_users');
    expect(ranking.sql).not.toContain('LIMIT 20');
    expect(ranking.parameters.at(-1)).toBe(userId);
  });

  it('uses Rate create/edit timestamps, modern set/change events, and both sources for all time', () => {
    const historical = buildPublicProfileRecentRatingsQuery(userId, 2025);
    expect(historical.sql).toContain('rate."createdAt"');
    expect(historical.sql).toContain('rate."editedAt"');
    expect(historical.sql).toContain("AT TIME ZONE 'Europe/Madrid'");

    const modern = buildPublicProfileRecentRatingsQuery(userId, 2027);
    expect(modern.sql).toContain("event.event_type IN ('set', 'change')");
    expect(modern.sql).toContain('event.occurred_at >= $2::timestamptz');

    const allTime = buildPublicProfileRecentRatingsQuery(userId, 'all');
    expect(allTime.sql).toContain('UNION ALL');
    expect(allTime.sql).toContain('rate_vote_events event');
    expect(allTime.sql).toContain('LIMIT 5');
    expect(allTime.sql).toContain(
      'ORDER BY last_activity.last_activity_at DESC, disc.id ASC',
    );
  });
});
