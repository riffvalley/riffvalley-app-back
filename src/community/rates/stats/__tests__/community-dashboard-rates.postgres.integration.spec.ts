import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Rate } from '../../entities/rate.entity';
import { RateVoteEvent } from '../../entities/rate-vote-event.entity';
import { CommunityDashboardRatesService } from '../community-dashboard-rates.service';
import { RatesGalaxyDiscsService } from '../rates-galaxy-discs.service';

const enabled = process.env.COMMUNITY_COHORT_PG_INTEGRATION === '1';
const integrationSuite = enabled ? describe : describe.skip;

function assertIsolatedTarget(): void {
  const host = process.env.DB_HOST;
  const database = process.env.DB_NAME;
  if (
    process.env.STAGE === 'prod' ||
    !['127.0.0.1', 'localhost', '::1'].includes(host ?? '') ||
    !database?.startsWith('perf_community_cohorts_') ||
    !process.env.DB_USERNAME ||
    !process.env.DB_PASSWORD
  ) {
    throw new Error(
      'Community cohort integration requires a loopback-only empty database named with the perf_community_cohorts_ prefix.',
    );
  }
}

integrationSuite('Community cohort PostgreSQL integration', () => {
  let dataSource: DataSource;
  let community: CommunityDashboardRatesService;
  let galaxy: RatesGalaxyDiscsService;
  let ownsFixtureTables = false;
  const activeUserId = '10000000-0000-4000-8000-000000000001';
  const inactiveUserId = '10000000-0000-4000-8000-000000000002';
  const artistId = '20000000-0000-4000-8000-000000000001';
  const genreId = '30000000-0000-4000-8000-000000000001';
  const historicalDiscId = '40000000-0000-4000-8000-000000000001';
  const inactiveHistoricalDiscId = '40000000-0000-4000-8000-000000000002';
  const wrongVoteYearDiscId = '40000000-0000-4000-8000-000000000003';
  const wrongReleaseYearDiscId = '40000000-0000-4000-8000-000000000004';
  const nullScoreDiscId = '40000000-0000-4000-8000-000000000005';
  const invalidScoreDiscId = '40000000-0000-4000-8000-000000000006';
  const eligible2026DiscId = '40000000-0000-4000-8000-000000000007';
  const outside2026DiscId = '40000000-0000-4000-8000-000000000008';
  const modernDiscId = '50000000-0000-4000-8000-000000000001';
  const modernOldReleaseDiscId = '50000000-0000-4000-8000-000000000002';
  const modernChangeDiscId = '50000000-0000-4000-8000-000000000003';
  const modernExistingValueDiscId = '50000000-0000-4000-8000-000000000004';

  beforeAll(async () => {
    assertIsolatedTarget();
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT || 5432),
      database: process.env.DB_NAME,
      username: process.env.DB_USERNAME,
      password: process.env.DB_PASSWORD,
      synchronize: false,
      migrationsRun: false,
    });
    await dataSource.initialize();
    const existingTables = (await dataSource.query(`
      SELECT count(*)::int AS count
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    `)) as Array<{ count: number }>;
    if (existingTables[0]?.count !== 0) {
      throw new Error('Community cohort integration database must be empty.');
    }

    ownsFixtureTables = true;
    await dataSource.query(
      'CREATE TABLE "users" (id uuid PRIMARY KEY, username text NOT NULL, is_active boolean NOT NULL)',
    );
    await dataSource.query(
      'CREATE TABLE artist (id uuid PRIMARY KEY, name text NOT NULL)',
    );
    await dataSource.query(
      'CREATE TABLE genre (id uuid PRIMARY KEY, name text NOT NULL, color varchar)',
    );
    await dataSource.query(`
      CREATE TABLE disc (
        id uuid PRIMARY KEY, name text NOT NULL, image text,
        "releaseDate" date, "artistId" uuid, "genreId" uuid
      )
    `);
    await dataSource.query(`
      CREATE TABLE rate (
        id uuid PRIMARY KEY, "userId" uuid NOT NULL, "discId" uuid NOT NULL,
        rate decimal(4,2), cover decimal(4,2),
        "createdAt" timestamp without time zone NOT NULL,
        "editedAt" timestamp without time zone
      )
    `);
    await dataSource.query(`
      CREATE TABLE rate_vote_events (
        id uuid PRIMARY KEY, user_id uuid NOT NULL, occurred_at timestamptz NOT NULL,
        event_type varchar(16) NOT NULL, disc_id uuid,
        previous_value decimal(4,2), new_value decimal(4,2)
      )
    `);

    const rates = new Repository<Rate>(Rate, new EntityManager(dataSource));
    const events = new Repository<RateVoteEvent>(
      RateVoteEvent,
      new EntityManager(dataSource),
    );
    community = new CommunityDashboardRatesService(rates, events);
    galaxy = new RatesGalaxyDiscsService(rates, events);
    await seedFixtures();
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    if (ownsFixtureTables) {
      await dataSource.query('DROP TABLE IF EXISTS rate_vote_events');
      await dataSource.query('DROP TABLE IF EXISTS rate');
      await dataSource.query('DROP TABLE IF EXISTS disc');
      await dataSource.query('DROP TABLE IF EXISTS genre');
      await dataSource.query('DROP TABLE IF EXISTS artist');
      await dataSource.query('DROP TABLE IF EXISTS "users"');
    }
    await dataSource.destroy();
  });

  async function seedFixtures(): Promise<void> {
    await dataSource.query(
      'INSERT INTO "users" (id, username, is_active) VALUES ($1, $2, true), ($3, $4, false)',
      [activeUserId, 'zeta-listener', inactiveUserId, 'inactive-listener'],
    );
    await dataSource.query('INSERT INTO artist (id, name) VALUES ($1, $2)', [
      artistId,
      'Fixture artist',
    ]);
    await dataSource.query('INSERT INTO genre (id, name) VALUES ($1, $2)', [
      genreId,
      'Fixture genre',
    ]);
    await dataSource.query(
      `INSERT INTO disc (id, name, "releaseDate", "artistId", "genreId") VALUES
        ($1, 'Historical eligible', '2025-05-01', $2, $3),
        ($4, 'Inactive eligible', '2025-06-01', $2, $3),
        ($5, 'Wrong vote year', '2025-07-01', $2, $3),
        ($6, 'Wrong release year', '2026-07-01', $2, $3),
        ($7, 'Null score', '2025-08-01', $2, $3),
        ($8, 'Invalid score', '2025-09-01', $2, $3),
        ($9, 'Historical 2026 eligible', '2026-12-31', $2, $3),
        ($10, 'Outside 2026 vote boundary', '2026-12-30', $2, $3),
        ($11, 'Modern eligible', '2027-03-01', $2, $3),
        ($12, 'Modern old release', '2026-03-01', $2, $3),
        ($13, 'Modern change only', '2027-04-01', $2, $3),
        ($14, 'Modern set with previous value', '2027-05-01', $2, $3)`,
      [
        historicalDiscId,
        artistId,
        genreId,
        inactiveHistoricalDiscId,
        wrongVoteYearDiscId,
        wrongReleaseYearDiscId,
        nullScoreDiscId,
        invalidScoreDiscId,
        eligible2026DiscId,
        outside2026DiscId,
        modernDiscId,
        modernOldReleaseDiscId,
        modernChangeDiscId,
        modernExistingValueDiscId,
      ],
    );
    await dataSource.query(
      `INSERT INTO rate (id, "userId", "discId", rate, "createdAt", "editedAt") VALUES
        ($1, $2, $3, 8, '2025-02-01 12:00:00', NULL),
        ($4, $2, $3, 9, '2025-02-02 12:00:00', '2025-02-03 12:00:00'),
        ($5, $6, $7, 0, '2025-02-04 12:00:00', NULL),
        ($8, $2, $9, 7, '2026-02-01 12:00:00', NULL),
        ($10, $2, $11, 7, '2025-02-01 12:00:00', NULL),
        ($12, $2, $13, NULL, '2025-02-01 12:00:00', NULL),
        ($14, $2, $15, 11, '2025-02-01 12:00:00', NULL),
        ($16, $2, $17, 7.5, '2027-03-02 12:00:00', NULL),
        ($18, $2, $19, 6.5, '2026-12-31 23:30:00', NULL),
        ($20, $2, $21, 8.5, '2027-01-01 00:00:00', NULL)`,
      [
        randomUUID(),
        activeUserId,
        historicalDiscId,
        randomUUID(),
        randomUUID(),
        inactiveUserId,
        inactiveHistoricalDiscId,
        randomUUID(),
        wrongVoteYearDiscId,
        randomUUID(),
        wrongReleaseYearDiscId,
        randomUUID(),
        nullScoreDiscId,
        randomUUID(),
        invalidScoreDiscId,
        randomUUID(),
        modernDiscId,
        randomUUID(),
        eligible2026DiscId,
        randomUUID(),
        outside2026DiscId,
      ],
    );
    await dataSource.query(
      `INSERT INTO rate_vote_events
        (id, user_id, occurred_at, event_type, disc_id, previous_value, new_value) VALUES
        ($1, $2, '2027-03-02 12:00:00+00', 'set', $3, NULL, 8),
        ($4, $2, '2027-03-03 12:00:00+00', 'set', $3, NULL, 8.5),
        ($5, $2, '2027-03-04 12:00:00+00', 'set', $6, NULL, 8),
        ($7, $2, '2027-03-05 12:00:00+00', 'change', $8, 6, 7),
        ($9, $2, '2027-03-06 12:00:00+00', 'set', $10, 5, 8),
        ($11, $2, '2027-03-07 12:00:00+00', 'set', $3, NULL, NULL)`,
      [
        randomUUID(),
        activeUserId,
        modernDiscId,
        randomUUID(),
        modernOldReleaseDiscId,
        modernOldReleaseDiscId,
        randomUUID(),
        modernChangeDiscId,
        randomUUID(),
        modernExistingValueDiscId,
        randomUUID(),
      ],
    );
  }

  it('matches historical individual eligibility, deduplicates scores and includes inactive users', async () => {
    const result = await community.getRankings(2025);
    const individual = await galaxy.selectForUser(activeUserId, 2025);

    expect(individual.map((disc) => disc.id)).toEqual([historicalDiscId]);
    expect(result.topUsersByRates).toEqual([
      {
        user: { id: inactiveUserId, username: 'inactive-listener' },
        rateCount: 1,
      },
      {
        user: { id: activeUserId, username: 'zeta-listener' },
        rateCount: 1,
      },
    ]);
  });

  it('uses the modern individual set cohort and excludes changes, prior releases and existing values', async () => {
    const result = await community.getRankings(2027);
    const individual = await galaxy.selectForUser(activeUserId, 2027);

    expect(individual.map((disc) => disc.id)).toEqual([modernDiscId]);
    expect(result.topUsersByRates).toEqual([
      {
        user: { id: activeUserId, username: 'zeta-listener' },
        rateCount: 1,
      },
    ]);
  });

  it('matches the 2026 historical cohort at the Europe/Madrid year boundary', async () => {
    const result = await community.getRankings(2026);
    const individual = await galaxy.selectForUser(activeUserId, 2026);

    expect(individual.map((disc) => disc.id)).toContain(eligible2026DiscId);
    expect(individual.map((disc) => disc.id)).not.toContain(outside2026DiscId);
    expect(result.topUsersByRates).toContainEqual({
      user: { id: activeUserId, username: 'zeta-listener' },
      rateCount: 1,
    });
  });

  it('applies the corrected historical population to dashboard summary, distribution and genres', async () => {
    const result = await community.getStats(2025);

    expect(result.summary).toEqual({
      ratedDiscs: 2,
      participatingUsers: 2,
      averageRating: 4.5,
    });
    expect(result.ratingDistribution[0].count).toBe(1);
    expect(result.ratingDistribution[5].count).toBe(0);
    expect(result.topGenres).toEqual([
      { id: genreId, name: 'Fixture genre', ratedDiscs: 2 },
    ]);
  });

  it('applies the modern set cohort to dashboard aggregates and retains set values', async () => {
    const result = await community.getStats(2027);

    expect(result.summary).toEqual({
      ratedDiscs: 1,
      participatingUsers: 1,
      averageRating: 8.5,
    });
    expect(result.topGenres).toEqual([
      { id: genreId, name: 'Fixture genre', ratedDiscs: 1 },
    ]);
  });
});
