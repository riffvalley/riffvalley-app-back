import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Rate } from '../../entities/rate.entity';
import { RateVoteEvent } from '../../entities/rate-vote-event.entity';
import { RatesGalaxyDiscsService } from '../../stats/rates-galaxy-discs.service';
import { CommunityDashboardRatesService } from '../../stats/community-dashboard-rates.service';
import { PublicProfileService } from '../public-profile.service';
import { PublicProfileQueryDto } from '../dto/public-profile-query.dto';
import { PublicProfileAlbumRankingQueryDto } from '../dto/public-profile-album-ranking-query.dto';
import { buildPublicProfileRecentRatingsQuery } from '../loaders/public-profile-recent-ratings.loader';
import { getCurrentScorePopulationQueryForAllUsers } from '../../stats/helpers/current-score-population-query';
import { getEventSetCohortQueryForAllUsers } from '../../stats/helpers/event-set-cohort-query';
import {
  buildCommunityRateRankingCtes,
  COMMUNITY_RATE_RANKING_ORDER,
} from '../../stats/helpers/community-rate-ranking-query';
import {
  buildPublicProfileFavoriteAlbumsQuery,
  buildPublicProfileFavoriteGenresQuery,
  buildPublicProfileSummaryQuery,
} from '../loaders/public-profile-statistics.loader';
import { getPublicProfileScorePopulationQuery } from '../loaders/public-profile-score-population.loader';
import { buildPublicProfileRankingQuery } from '../loaders/public-profile-ranking.loader';

const enabled = process.env.PERF_PROFILE_PG_INTEGRATION === '1';
const integrationSuite = enabled ? describe : describe.skip;
const explainTest = process.env.PERF_PROFILE_EXPLAIN === '1' ? it : it.skip;

function assertIsolatedTarget(): void {
  const host = process.env.DB_HOST;
  const database = process.env.DB_NAME;
  if (
    process.env.STAGE === 'prod' ||
    !['127.0.0.1', 'localhost', '::1'].includes(host ?? '') ||
    !database?.startsWith('perf_profile_') ||
    !process.env.DB_USERNAME ||
    !process.env.DB_PASSWORD
  ) {
    throw new Error(
      'Public profile PostgreSQL integration requires a loopback-only empty database named with the perf_profile_ prefix.',
    );
  }
}

integrationSuite('Public profile PostgreSQL aggregations', () => {
  let dataSource: DataSource;
  let profileService: PublicProfileService;
  let communityRatesService: CommunityDashboardRatesService;
  let ownsFixtureTables = false;
  const userId = randomUUID();
  const otherUserId = randomUUID();
  const annualUserId = randomUUID();
  const deactivatedUserId = randomUUID();
  const emptyUserId = randomUUID();
  const artistId = randomUUID();
  const otherArtistId = randomUUID();
  const genreId = '20000000-0000-4000-8000-000000000001';
  const otherGenreId = '20000000-0000-4000-8000-000000000002';
  const ambientGenreId = '20000000-0000-4000-8000-000000000003';
  const duplicateJazzGenreId = '20000000-0000-4000-8000-000000000004';
  const lowerTwinId = '10000000-0000-4000-8000-000000000001';
  const upperTwinId = '10000000-0000-4000-8000-000000000002';
  const zeroDiscId = randomUUID();
  const nullDiscId = randomUUID();
  const ambientDiscId = randomUUID();
  const duplicateJazzDiscId = randomUUID();
  const annualDiscAId = '30000000-0000-4000-8000-000000000001';
  const annualDiscBId = '30000000-0000-4000-8000-000000000002';
  const annualZeroDiscId = randomUUID();
  const annualNullDiscId = randomUUID();
  const annual2026DiscId = randomUUID();
  const annual2027DiscId = randomUUID();
  const annual2027SecondDiscId = randomUUID();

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
    const existingTables = (await dataSource.query(
      'SELECT count(*)::int AS count FROM information_schema.tables ' +
        "WHERE table_schema = 'public' AND table_type = 'BASE TABLE'",
    )) as Array<{ count: number }>;
    if (existingTables[0]?.count !== 0) {
      throw new Error('Public profile integration database must be empty.');
    }

    ownsFixtureTables = true;
    await dataSource.query(
      'CREATE TABLE "users" (id uuid PRIMARY KEY, username text NOT NULL, is_active boolean NOT NULL)',
    );
    await dataSource.query(
      'CREATE TABLE artist (id uuid PRIMARY KEY, name text)',
    );
    await dataSource.query(
      'CREATE TABLE genre (id uuid PRIMARY KEY, name text, color varchar)',
    );
    await dataSource.query(
      'CREATE TABLE disc (' +
        'id uuid PRIMARY KEY, name varchar(100) NOT NULL, image text, ' +
        '"releaseDate" date, "artistId" uuid, "genreId" uuid)',
    );
    await dataSource.query(
      'CREATE TABLE rate (' +
        'id uuid PRIMARY KEY, "userId" uuid NOT NULL, "discId" uuid NOT NULL, ' +
        'rate decimal(4,2), cover decimal(4,2), "createdAt" timestamp without time zone NOT NULL, ' +
        '"editedAt" timestamp without time zone)',
    );
    await dataSource.query(
      'CREATE TABLE rate_vote_events (' +
        'id uuid PRIMARY KEY, user_id uuid NOT NULL, disc_id uuid NOT NULL, ' +
        'occurred_at timestamptz NOT NULL, event_type varchar(16) NOT NULL, ' +
        'previous_value decimal(4,2), new_value decimal(4,2))',
    );
    const usersService = {
      findActivePublicProfileUser: jest.fn().mockResolvedValue({
        id: userId,
        username: 'listener',
        image: null,
        createdAt: new Date('2024-06-01T00:00:00.000Z'),
      }),
    };
    const rateRepository = new Repository<Rate>(
      Rate,
      new EntityManager(dataSource),
    );
    const eventRepository = new Repository<RateVoteEvent>(
      RateVoteEvent,
      new EntityManager(dataSource),
    );
    profileService = new PublicProfileService(
      usersService,
      rateRepository,
      new RatesGalaxyDiscsService(rateRepository, eventRepository),
    );
    communityRatesService = new CommunityDashboardRatesService(
      rateRepository,
      eventRepository,
    );
    await seedFixture();
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    if (ownsFixtureTables) {
      await dataSource.query('DROP TABLE IF EXISTS rate');
      await dataSource.query('DROP TABLE IF EXISTS rate_vote_events');
      await dataSource.query('DROP TABLE IF EXISTS "users"');
      await dataSource.query('DROP TABLE IF EXISTS disc');
      await dataSource.query('DROP TABLE IF EXISTS genre');
      await dataSource.query('DROP TABLE IF EXISTS artist');
    }
    await dataSource.destroy();
  });

  async function seedFixture(): Promise<void> {
    await dataSource.query(
      'INSERT INTO "users" (id, username, is_active) VALUES ' +
        "($1, 'listener', true), ($2, 'other', true), " +
        "($3, 'annual-listener', true), ($4, 'inactive-listener', false), " +
        "($5, 'empty-listener', true)",
      [userId, otherUserId, annualUserId, deactivatedUserId, emptyUserId],
    );
    await dataSource.query(
      `INSERT INTO "users" (id, username, is_active)
       SELECT md5('perf-rank-user-' || n)::uuid,
         'rank-' || lpad(n::text, 2, '0'), true
       FROM generate_series(1, 21) n`,
    );
    await dataSource.query(
      'INSERT INTO artist (id, name) VALUES ($1, $2), ($3, $4)',
      [artistId, 'Artist A', otherArtistId, 'Artist B'],
    );
    await dataSource.query(
      'INSERT INTO genre (id, name, color) VALUES ' +
        '($1, $2, $3), ($4, $5, $6), ($7, $8, $9), ($10, $11, $12)',
      [
        genreId,
        'Rock',
        '#aa0000',
        otherGenreId,
        'Jazz',
        '#0000aa',
        ambientGenreId,
        'Ambient',
        '#00aa00',
        duplicateJazzGenreId,
        'Jazz',
        '#0000aa',
      ],
    );
    await dataSource.query(
      'INSERT INTO disc (id, name, image, "releaseDate", "artistId", "genreId") VALUES ' +
        "($1, 'Twin', NULL, '1950-01-01', $2, $3), " +
        "($4, 'Twin', 'cover.png', '2026-01-01', $2, $3), " +
        "($5, 'Zero score', NULL, '1980-01-01', $6, $7), " +
        "($8, 'Null score', NULL, '2020-01-01', $2, $3), " +
        "($9, 'Ambient', NULL, '1970-01-01', $6, $10), " +
        "($11, 'Jazz two', NULL, '1960-01-01', $6, $12)",
      [
        lowerTwinId,
        artistId,
        genreId,
        upperTwinId,
        zeroDiscId,
        otherArtistId,
        otherGenreId,
        nullDiscId,
        ambientDiscId,
        ambientGenreId,
        duplicateJazzDiscId,
        duplicateJazzGenreId,
      ],
    );
    await dataSource.query(
      'INSERT INTO disc (id, name, image, "releaseDate", "artistId", "genreId") VALUES ' +
        "($1, 'Annual Twin', NULL, '2025-04-01', $7, $8), " +
        "($2, 'Annual Twin', 'annual-cover.png', '2025-04-01', $7, $8), " +
        "($3, 'Annual Zero', NULL, '2025-05-01', NULL, NULL), " +
        "($4, 'Annual Null', NULL, '2025-06-01', NULL, NULL), " +
        "($5, 'Annual 2026', NULL, '2026-01-01', $10, $11), " +
        "($6, 'Annual 2027', NULL, '2027-01-01', NULL, NULL), " +
        "($9, 'Annual 2027 second', NULL, '2027-03-01', NULL, NULL)",
      [
        annualDiscAId,
        annualDiscBId,
        annualZeroDiscId,
        annualNullDiscId,
        annual2026DiscId,
        annual2027DiscId,
        artistId,
        genreId,
        annual2027SecondDiscId,
        otherArtistId,
        otherGenreId,
      ],
    );
    await dataSource.query(
      'INSERT INTO rate (id, "userId", "discId", rate, "createdAt", "editedAt") VALUES ' +
        "($1, $2, $3, 1, '2025-01-01 00:00:00', NULL), " +
        "($4, $2, $3, 9, '2025-02-01 00:00:00', '2026-09-03 12:00:00'), " +
        "($5, $2, $6, 9, '2026-01-02 00:00:00', NULL), " +
        "($7, $2, $8, 0, '2026-11-01 12:00:00', NULL), " +
        "($9, $2, $10, NULL, '2026-11-02 12:00:00', NULL), " +
        "($11, $12, $3, 10, '2026-12-01 12:00:00', NULL), " +
        "($13, $2, $14, 6, '2025-12-31 12:00:00', NULL), " +
        "($15, $2, $16, 7, '2025-12-30 12:00:00', NULL)",
      [
        randomUUID(),
        userId,
        lowerTwinId,
        randomUUID(),
        randomUUID(),
        upperTwinId,
        randomUUID(),
        zeroDiscId,
        randomUUID(),
        nullDiscId,
        randomUUID(),
        otherUserId,
        randomUUID(),
        ambientDiscId,
        randomUUID(),
        duplicateJazzDiscId,
      ],
    );
    await dataSource.query(
      'INSERT INTO rate (id, "userId", "discId", rate, "createdAt", "editedAt") ' +
        "VALUES ($1, $2, $3, 8, '2025-03-02 12:00:00', NULL)",
      [randomUUID(), deactivatedUserId, annualDiscAId],
    );
    await dataSource.query(
      `INSERT INTO disc (id, name, image, "releaseDate", "artistId", "genreId")
       SELECT md5('perf-rank-disc-a-' || n)::uuid, 'Rank Album A ' || n,
         NULL, DATE '2026-03-01', NULL::uuid, NULL::uuid FROM generate_series(1, 21) n
       UNION ALL
       SELECT md5('perf-rank-disc-b-' || n)::uuid, 'Rank Album B ' || n,
         NULL, DATE '2026-03-02', NULL::uuid, NULL::uuid FROM generate_series(1, 21) n`,
    );
    await dataSource.query(
      `INSERT INTO rate (id, "userId", "discId", rate, "createdAt", "editedAt")
       SELECT md5('perf-rank-rate-a-' || n)::uuid,
         md5('perf-rank-user-' || n)::uuid,
         md5('perf-rank-disc-a-' || n)::uuid, 8,
         TIMESTAMP '2026-03-03 12:00:00', NULL::timestamp
       FROM generate_series(1, 21) n
       UNION ALL
       SELECT md5('perf-rank-rate-b-' || n)::uuid,
         md5('perf-rank-user-' || n)::uuid,
         md5('perf-rank-disc-b-' || n)::uuid, 8,
         TIMESTAMP '2026-03-04 12:00:00', NULL::timestamp
       FROM generate_series(1, 21) n`,
    );
    await dataSource.query(
      'INSERT INTO rate (id, "userId", "discId", rate, "createdAt", "editedAt") VALUES ' +
        "($1, $2, $3, 10, '2025-04-02 12:00:00', NULL), " +
        "($4, $2, $3, 9, '2025-04-03 12:00:00', '2025-05-03 12:00:00'), " +
        "($5, $2, $6, 9, '2025-04-02 12:00:00', NULL), " +
        "($7, $2, $8, 0, '2025-05-02 12:00:00', NULL), " +
        "($9, $2, $10, NULL, '2025-06-02 12:00:00', NULL), " +
        "($11, $2, $12, 8, '2026-01-02 12:00:00', NULL), " +
        "($13, $2, $14, 7, '2026-12-31 12:00:00', NULL), " +
        "($15, $2, $16, 9, '2027-02-01 12:00:00', NULL)",
      [
        randomUUID(),
        annualUserId,
        annualDiscAId,
        randomUUID(),
        randomUUID(),
        annualDiscBId,
        randomUUID(),
        annualZeroDiscId,
        randomUUID(),
        annualNullDiscId,
        randomUUID(),
        annual2026DiscId,
        randomUUID(),
        annual2027DiscId,
        randomUUID(),
        annual2027SecondDiscId,
      ],
    );
    await dataSource.query(
      'INSERT INTO rate_vote_events ' +
        '(id, user_id, disc_id, occurred_at, event_type, previous_value, new_value) ' +
        "VALUES ($1, $2, $3, '2027-03-02 12:00:00+00', 'set', NULL, 10), " +
        "($4, $2, $3, '2027-04-02 12:00:00+00', 'change', 7, 9), " +
        "($5, $2, $6, '2027-03-05 12:00:00+00', 'set', NULL, 10), " +
        "($7, $8, $9, '2027-05-02 12:00:00+00', 'change', 8, 9)",
      [
        randomUUID(),
        annualUserId,
        annual2027DiscId,
        randomUUID(),
        randomUUID(),
        annual2027SecondDiscId,
        randomUUID(),
        userId,
        lowerTwinId,
      ],
    );
  }

  it('deduplicates current votes for counts, averages and ranked albums', async () => {
    const result = await profileService.getPublicProfile(
      annualUserId,
      Object.assign(new PublicProfileQueryDto(), { period: 'all' }),
    );

    expect(result.summary).toEqual({
      ratedDiscCount: 4,
      averageRating: 6.5,
      distinctArtistCount: 2,
      distinctGenreCount: 2,
    });
    expect(result.period).toBe('all');
    expect(result.communityRanking).toEqual({ position: 1, eligibleUsers: 24 });
    expect(result.favoriteAlbums).toEqual([
      {
        discId: annualDiscAId,
        title: 'Annual Twin',
        coverUrl: null,
        artist: { id: artistId, name: 'Artist A' },
        rating: 9,
      },
      {
        discId: annualDiscBId,
        title: 'Annual Twin',
        coverUrl: 'annual-cover.png',
        artist: { id: artistId, name: 'Artist A' },
        rating: 9,
      },
      {
        discId: annual2026DiscId,
        title: 'Annual 2026',
        coverUrl: null,
        artist: { id: otherArtistId, name: 'Artist B' },
        rating: 8,
      },
      {
        discId: annualZeroDiscId,
        title: 'Annual Zero',
        coverUrl: null,
        artist: null,
        rating: 0,
      },
    ]);
  });

  it('orders genres by distinct rated-disc count then name and ID, and recents by latest activity', async () => {
    const result = await profileService.getPublicProfile(
      annualUserId,
      Object.assign(new PublicProfileQueryDto(), { period: 2025 }),
    );

    expect(result.favoriteGenres).toEqual([
      { id: genreId, name: 'Rock', ratedDiscCount: 2 },
    ]);
    expect(result.recentRatings.map((item) => item.discId)).toEqual([
      annualDiscAId,
      annualZeroDiscId,
      annualDiscBId,
    ]);
    expect(result.recentRatings.map((item) => item.rating)).toEqual([9, 0, 9]);
  });

  it('returns zeroed aggregates for an active user without ratings', async () => {
    const result = await profileService.getPublicProfile(
      emptyUserId,
      new PublicProfileQueryDto(),
    );

    expect(result.summary).toEqual({
      ratedDiscCount: 0,
      averageRating: null,
      distinctArtistCount: 0,
      distinctGenreCount: 0,
    });
    expect(result.favoriteAlbums).toEqual([]);
    expect(result.favoriteGenres).toEqual([]);
    expect(result.recentRatings).toEqual([]);
    expect(result.communityRanking.position).toBeNull();
    expect(result.communityRanking.eligibleUsers).toBe(23);
  });

  it('applies independent configurable limits to albums and genres', async () => {
    const result = await profileService.getPublicProfile(
      annualUserId,
      Object.assign(new PublicProfileQueryDto(), {
        period: 'all',
        albumLimit: 2,
        genreLimit: 2,
      }),
    );

    expect(result.favoriteAlbums).toHaveLength(2);
    expect(result.favoriteGenres).toHaveLength(2);
    expect(result.recentRatings).toHaveLength(5);
  });

  it('returns the annual Community position beyond Top 20 and counts inactive eligible accounts', async () => {
    const [community, profile] = await Promise.all([
      communityRatesService.getRankings(2026),
      profileService.getPublicProfile(
        annualUserId,
        Object.assign(new PublicProfileQueryDto(), { period: 2026 }),
      ),
    ]);

    expect(community.topUsersByRates).toHaveLength(20);
    expect(
      community.topUsersByRates.some((entry) => entry.user.id === annualUserId),
    ).toBe(false);
    expect(profile.communityRanking).toEqual({
      position: 22,
      eligibleUsers: 23,
    });
  });

  it('keeps recent edits in their activity year without making old albums cohort-eligible', async () => {
    const result = await profileService.getPublicProfile(
      userId,
      Object.assign(new PublicProfileQueryDto(), { period: 2026 }),
    );

    expect(result.summary.ratedDiscCount).toBe(1);
    expect(result.favoriteAlbums.map((album) => album.discId)).toEqual([
      upperTwinId,
    ]);
    expect(result.recentRatings.map((rating) => rating.discId)).toContain(
      lowerTwinId,
    );
    expect(
      result.recentRatings.find((rating) => rating.discId === lowerTwinId)
        ?.lastActivityAt,
    ).toBe('2026-09-03T10:00:00.000Z');
  });

  it('uses historical yearly cohorts, current scores, and deterministic ranking for 2025–2026', async () => {
    const result2025 = await profileService.getAlbumRanking(
      annualUserId,
      Object.assign(new PublicProfileAlbumRankingQueryDto(), {
        year: 2025,
      }),
    );
    expect(result2025.items).toEqual([
      {
        discId: annualDiscAId,
        title: 'Annual Twin',
        coverUrl: null,
        artist: { id: artistId, name: 'Artist A' },
        rating: 9,
      },
      {
        discId: annualDiscBId,
        title: 'Annual Twin',
        coverUrl: 'annual-cover.png',
        artist: { id: artistId, name: 'Artist A' },
        rating: 9,
      },
      {
        discId: annualZeroDiscId,
        title: 'Annual Zero',
        coverUrl: null,
        artist: null,
        rating: 0,
      },
    ]);
    expect(result2025.year).toBe(2025);

    const result2026 = await profileService.getAlbumRanking(
      annualUserId,
      Object.assign(new PublicProfileAlbumRankingQueryDto(), {
        year: 2026,
      }),
    );
    expect(result2026.year).toBe(2026);
    expect(result2026.items.map(({ discId }) => discId)).toEqual([
      annual2026DiscId,
    ]);
  });

  it('uses set-event eligibility and current Rate values for 2027 with SQL limit', async () => {
    const result = await profileService.getAlbumRanking(
      annualUserId,
      Object.assign(new PublicProfileAlbumRankingQueryDto(), {
        year: 2027,
        limit: 1,
      }),
    );

    expect(result.year).toBe(2027);
    expect(result.items).toEqual([
      {
        discId: annual2027SecondDiscId,
        title: 'Annual 2027 second',
        coverUrl: null,
        artist: null,
        rating: 9,
      },
    ]);

    const fullRanking = await profileService.getAlbumRanking(
      annualUserId,
      Object.assign(new PublicProfileAlbumRankingQueryDto(), {
        year: 2027,
      }),
    );
    expect(fullRanking.items.map(({ discId }) => discId)).toEqual([
      annual2027SecondDiscId,
      annual2027DiscId,
    ]);
  });

  it('returns an empty annual ranking when no eligible disc exists', async () => {
    const result = await profileService.getAlbumRanking(
      randomUUID(),
      new PublicProfileAlbumRankingQueryDto(),
    );

    expect(result.items).toEqual([]);
  });

  it('uses set and change event activity for modern recents without release-year filtering', async () => {
    const query = buildPublicProfileRecentRatingsQuery(annualUserId, 2027);
    const rows = await dataSource.query(query.sql, query.parameters);
    expect(rows.map((row: { discId: string }) => row.discId)).toEqual([
      annual2027DiscId,
      annual2027SecondDiscId,
    ]);
    expect(
      rows.map((row: { lastActivityAt: string }) => row.lastActivityAt),
    ).toEqual(['2027-04-02T12:00:00.000Z', '2027-03-05T12:00:00.000Z']);

    const changedOldAlbumQuery = buildPublicProfileRecentRatingsQuery(
      userId,
      2027,
    );
    const changedOldAlbumRows = await dataSource.query(
      changedOldAlbumQuery.sql,
      changedOldAlbumQuery.parameters,
    );
    expect(changedOldAlbumRows).toHaveLength(1);
    expect(changedOldAlbumRows[0].discId).toBe(lowerTwinId);
  });

  explainTest(
    'captures EXPLAIN ANALYZE plans on representative synthetic volume',
    async () => {
      await dataSource.query(
        `INSERT INTO "users" (id, username, is_active)
       SELECT md5('perf-load-user-' || n)::uuid,
         'perf-load-' || lpad(n::text, 4, '0'), true
       FROM generate_series(1, 1000) n`,
      );
      await dataSource.query(
        `INSERT INTO disc (id, name, image, "releaseDate", "artistId", "genreId")
       SELECT md5('perf-load-disc-' || n)::uuid, 'Synthetic album ' || n,
         NULL,
         CASE WHEN n <= 2393 THEN DATE '2025-06-01'
           WHEN n <= 4786 THEN DATE '2026-06-01'
           ELSE DATE '2027-06-01' END,
         NULL::uuid,
         CASE WHEN n % 4 = 0 THEN $1::uuid
           WHEN n % 4 = 1 THEN $2::uuid
           WHEN n % 4 = 2 THEN $3::uuid ELSE $4::uuid END
       FROM generate_series(1, 7180) n`,
        [genreId, otherGenreId, ambientGenreId, duplicateJazzGenreId],
      );
      await dataSource.query(
        `WITH rate_rows AS (
        SELECT n,
          CASE WHEN n <= 10000 THEN n ELSE n - 10000 END AS sequence_no,
          CASE WHEN n <= 10000 THEN ((n - 1) % 4786) + 1
            ELSE 4786 + (((n - 10001) % 2394) + 1) END AS disc_no
        FROM generate_series(1, 19300) n
      )
      INSERT INTO rate (id, "userId", "discId", rate, cover, "createdAt", "editedAt")
      SELECT md5('perf-load-rate-' || n)::uuid,
        md5('perf-load-user-' || (((sequence_no - 1) % 1000) + 1))::uuid,
        md5('perf-load-disc-' || disc_no)::uuid,
        (n % 11)::numeric, NULL,
        CASE WHEN disc_no <= 2393 THEN TIMESTAMP '2025-06-15 12:00:00'
          WHEN disc_no <= 4786 THEN TIMESTAMP '2026-06-15 12:00:00'
          ELSE TIMESTAMP '2027-06-15 12:00:00' END,
        NULL::timestamp
      FROM rate_rows`,
      );
      await dataSource.query(
        `INSERT INTO rate_vote_events
        (id, user_id, disc_id, occurred_at, event_type, previous_value, new_value)
       SELECT md5('perf-load-event-' || n)::uuid,
        md5('perf-load-user-' || (((n - 1) % 1000) + 1))::uuid,
        md5('perf-load-disc-' || (4786 + (((n - 1) % 2394) + 1)))::uuid,
        TIMESTAMPTZ '2027-06-15 12:00:00+00' + ((n % 150) * INTERVAL '1 day'),
        CASE WHEN n % 4 = 0 THEN 'change' ELSE 'set' END,
        CASE WHEN n % 4 = 0 THEN 6 ELSE NULL END,
        8
       FROM generate_series(1, 9300) n`,
      );
      await dataSource.query(
        'CREATE INDEX "IDX_rate_disc_id_d46" ON rate ("discId")',
      );
      await dataSource.query(
        'CREATE INDEX "IDX_rate_user_disc_d46" ON rate ("userId", "discId")',
      );
      await dataSource.query(
        'CREATE INDEX "IDX_rate_vote_events_user_occurred_at" ' +
          'ON rate_vote_events (user_id, occurred_at)',
      );
      await dataSource.query(
        'CREATE INDEX "IDX_rate_vote_events_occurred_at" ' +
          'ON rate_vote_events (occurred_at)',
      );
      await dataSource.query('ANALYZE users');
      await dataSource.query('ANALYZE disc');
      await dataSource.query('ANALYZE rate');
      await dataSource.query('ANALYZE rate_vote_events');

      const targetRows = await dataSource.query<Array<{ id: string }>>(
        `SELECT md5('perf-load-user-1')::uuid AS id`,
      );
      const targetUserId = targetRows[0].id;
      const profileAnnual = getPublicProfileScorePopulationQuery(
        targetUserId,
        2026,
      );
      const profileAll = getPublicProfileScorePopulationQuery(
        targetUserId,
        'all',
      );
      const globalAnnual = getCurrentScorePopulationQueryForAllUsers(2026);
      const globalModern = getCurrentScorePopulationQueryForAllUsers(2027);
      const rankingAnnual = buildPublicProfileRankingQuery(
        getPublicProfileScorePopulationQuery(undefined, 2026),
        targetUserId,
      );
      const rankingAll = buildPublicProfileRankingQuery(
        getPublicProfileScorePopulationQuery(undefined, 'all'),
        targetUserId,
      );
      const profileAllQuery = getPublicProfileScorePopulationQuery(
        targetUserId,
        'all',
      );
      const volumeRows = await dataSource.query<
        Array<{
          syntheticUsers: number;
          syntheticDiscs: number;
          syntheticRates: number;
          syntheticEvents: number;
        }>
      >(
        `SELECT
        (SELECT COUNT(*)::int FROM "users" WHERE username LIKE 'perf-load-%') AS "syntheticUsers",
        (SELECT COUNT(*)::int FROM disc WHERE name LIKE 'Synthetic album %') AS "syntheticDiscs",
        (SELECT COUNT(*)::int FROM rate JOIN "users" ON users.id = rate."userId"
          WHERE users.username LIKE 'perf-load-%') AS "syntheticRates",
        (SELECT COUNT(*)::int FROM rate_vote_events JOIN "users" ON users.id = rate_vote_events.user_id
          WHERE users.username LIKE 'perf-load-%') AS "syntheticEvents"`,
      );
      process.stdout.write(
        `PERF02c.2 synthetic-volume ${JSON.stringify(volumeRows[0])}\n`,
      );
      expect(volumeRows[0]).toEqual({
        syntheticUsers: 1000,
        syntheticDiscs: 7180,
        syntheticRates: 19300,
        syntheticEvents: 9300,
      });
      const queries: Array<{
        name: string;
        sql: string;
        parameters: unknown[];
      }> = [
        {
          name: 'community-ranking-2026',
          sql: `${buildCommunityRateRankingCtes(globalAnnual)}
          SELECT "userId", username, count FROM ranked_users
          ORDER BY ${COMMUNITY_RATE_RANKING_ORDER} LIMIT 20`,
          parameters: globalAnnual.parameters,
        },
        {
          name: 'community-ranking-2027',
          sql: `${buildCommunityRateRankingCtes(globalModern)}
          SELECT "userId", username, count FROM ranked_users
          ORDER BY ${COMMUNITY_RATE_RANKING_ORDER} LIMIT 20`,
          parameters: globalModern.parameters,
        },
        {
          name: 'profile-position-2026',
          sql: rankingAnnual.sql,
          parameters: rankingAnnual.parameters,
        },
        {
          name: 'profile-position-all',
          sql: rankingAll.sql,
          parameters: rankingAll.parameters,
        },
        {
          name: 'profile-summary-all',
          ...buildPublicProfileSummaryQuery(profileAllQuery),
        },
        {
          name: 'profile-summary-2026',
          ...buildPublicProfileSummaryQuery(profileAnnual),
        },
        {
          name: 'profile-favorites-all',
          ...buildPublicProfileFavoriteAlbumsQuery(profileAllQuery, 5),
        },
        {
          name: 'profile-favorites-2026',
          ...buildPublicProfileFavoriteAlbumsQuery(profileAnnual, 5),
        },
        {
          name: 'profile-genres-all',
          ...buildPublicProfileFavoriteGenresQuery(profileAllQuery, 6),
        },
        {
          name: 'profile-genres-2026',
          ...buildPublicProfileFavoriteGenresQuery(profileAnnual, 6),
        },
        {
          name: 'profile-recent-all',
          ...buildPublicProfileRecentRatingsQuery(targetUserId, 'all'),
        },
      ];
      queries.push(
        ...buildCommunityAggregatePlanQueries(2026, globalAnnual),
        ...buildCommunityAggregatePlanQueries(2027, globalModern),
      );
      expect(profileAnnual.parameters[0]).toBe(targetUserId);
      expect(profileAll.parameters.length).toBeGreaterThan(
        profileAnnual.parameters.length,
      );

      for (const item of queries) {
        const plan = await dataSource.query<Array<{ 'QUERY PLAN': string }>>(
          `EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) ${item.sql}`,
          item.parameters,
        );
        const lines = plan.map((row) => row['QUERY PLAN']);
        const summary = lines.filter((line) =>
          /Planning Time|Execution Time|Buffers:|Seq Scan|Index Scan|Bitmap|Sort|WindowAgg|Aggregate/u.test(
            line,
          ),
        );
        process.stdout.write(`PERF02c.2 ${item.name}\n${summary.join('\n')}\n`);
      }
    },
  );
});

function buildCommunityAggregatePlanQueries(
  year: number,
  population: ReturnType<typeof getCurrentScorePopulationQueryForAllUsers>,
): Array<{ name: string; sql: string; parameters: unknown[] }> {
  const votesCte =
    year <= 2026
      ? `WITH ${population.ctes}, votes AS (
          SELECT current_scores."userId" AS user_id,
            current_scores."discId" AS disc_id,
            current_scores."currentRate"::numeric AS value,
            disc."genreId" AS genre_id
          FROM current_scores INNER JOIN disc ON disc.id = current_scores."discId"
          WHERE current_scores."currentRate" IS NOT NULL
            AND current_scores."currentRate" >= 0 AND current_scores."currentRate" <= 10
        )`
      : buildModernCommunityVotesCte(year);
  const summary = `${votesCte}, per_disc AS (
    SELECT disc_id, AVG(value) AS mean_rating FROM votes GROUP BY disc_id
  )
  SELECT COUNT(DISTINCT votes.disc_id)::int AS rated_discs,
    COUNT(DISTINCT votes.user_id)::int AS participating_users,
    (SELECT AVG(mean_rating) FROM per_disc) AS average_rating
  FROM votes`;
  const distribution = `${votesCte}, bins(label, lower_bound, upper_bound, lower_inclusive, upper_inclusive) AS (
    VALUES ('0-1', 0::numeric, 1::numeric, true, true),
      ('>1-3', 1, 3, false, true), ('>3-5', 3, 5, false, true),
      ('>5-7', 5, 7, false, true), ('>7-10', 7, 10, false, false),
      ('10', 10, 10, true, true)
  )
  SELECT bins.label, COUNT(votes.value)::int AS count
  FROM bins LEFT JOIN votes ON
    (votes.value > bins.lower_bound OR
      (bins.lower_inclusive AND votes.value = bins.lower_bound))
    AND (votes.value < bins.upper_bound OR
      (bins.upper_inclusive AND votes.value = bins.upper_bound))
  GROUP BY bins.label, bins.lower_bound ORDER BY bins.lower_bound`;
  const genres = `${votesCte}
    SELECT genre.id, genre.name, COUNT(DISTINCT votes.disc_id)::int AS rated_discs
    FROM votes JOIN genre ON genre.id = votes.genre_id
    GROUP BY genre.id, genre.name
    ORDER BY rated_discs DESC, genre.name ASC, genre.id ASC LIMIT 5`;
  const parameters =
    year <= 2026
      ? population.parameters
      : getEventSetCohortQueryForAllUsers(year).parameters;
  return [
    { name: `community-summary-${year}`, sql: summary, parameters },
    { name: `community-distribution-${year}`, sql: distribution, parameters },
    { name: `community-genres-${year}`, sql: genres, parameters },
  ];
}

function buildModernCommunityVotesCte(year: number): string {
  const population = getEventSetCohortQueryForAllUsers(year);
  return `WITH ${population.eligibleSetEventsCte}, ranked_votes AS (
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
    INNER JOIN rate_vote_events event ON event.id = eligible_set_events."eventId"
    INNER JOIN disc ON disc.id = eligible_set_events."discId"
    WHERE event.new_value >= 0 AND event.new_value <= 10
  ), votes AS (
    SELECT user_id, disc_id, value, genre_id
    FROM ranked_votes WHERE duplicate_position = 1
  )`;
}
