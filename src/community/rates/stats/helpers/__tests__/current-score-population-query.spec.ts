import {
  getCurrentScorePopulationQuery,
  getCurrentScorePopulationQueryForAllUsers,
} from '../current-score-population-query';

describe('current score population query', () => {
  it('preserves the user-specific historical population and parameters', () => {
    const population = getCurrentScorePopulationQuery('user-1', 2026);

    expect(population.repository).toBe('rate');
    expect(population.parameters).toHaveLength(7);
    expect(population.ctes).toContain('rate."userId" = $1');
    expect(population.ctes).toContain('PARTITION BY "discId"');
    expect(population.ctes).toContain('disc."releaseDate" >= $2::date');
    expect(population.ctes).toContain('rate."createdAt" >= $6::timestamptz');
  });

  it('builds a historical population for all users with a user/disc partition', () => {
    const population = getCurrentScorePopulationQueryForAllUsers(2025);

    expect(population.repository).toBe('rate');
    expect(population.parameters).toHaveLength(6);
    expect(population.ctes).not.toContain('rate."userId" = $1');
    expect(population.ctes).toContain('PARTITION BY "userId", "discId"');
    expect(population.ctes).toContain('disc."releaseDate" >= $1::date');
    expect(population.ctes).toContain('rate."createdAt" >= $5::timestamptz');
  });

  it('builds a modern population for all users using the individual UTC cohort', () => {
    const population = getCurrentScorePopulationQueryForAllUsers(2027);

    expect(population.repository).toBe('event');
    expect(population.parameters).toHaveLength(4);
    expect(population.ctes).toContain("event.event_type = 'set'");
    expect(population.ctes).toContain('event.previous_value IS NULL');
    expect(population.ctes).toContain('event.new_value IS NOT NULL');
    expect(population.ctes).toContain('disc."releaseDate" >= $1::date');
    expect(population.ctes).toContain('event.occurred_at >= $3::timestamptz');
    expect(population.ctes).toContain(
      'rate."userId" = eligible_discs."userId"',
    );
    expect(population.ctes).toContain(
      'PARTITION BY rate."userId", rate."discId"',
    );
  });
});
