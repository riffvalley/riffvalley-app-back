import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Rate } from '../../entities/rate.entity';
import { RateVoteEvent } from '../../entities/rate-vote-event.entity';
import { RatesGalaxyDiscsService } from '../../stats/rates-galaxy-discs.service';
import { PublicProfileService } from '../public-profile.service';
import { PublicProfileQueryDto } from '../dto/public-profile-query.dto';
import { PublicProfileAlbumRankingQueryDto } from '../dto/public-profile-album-ranking-query.dto';

const enabled = process.env.PERF_PROFILE_PG_INTEGRATION === '1';
const integrationSuite = enabled ? describe : describe.skip;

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
  let ownsFixtureTables = false;
  const userId = randomUUID();
  const otherUserId = randomUUID();
  const annualUserId = randomUUID();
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
        'rate decimal(4,2), "createdAt" timestamp without time zone NOT NULL, ' +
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
    await seedFixture();
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    if (ownsFixtureTables) {
      await dataSource.query('DROP TABLE IF EXISTS rate');
      await dataSource.query('DROP TABLE IF EXISTS rate_vote_events');
      await dataSource.query('DROP TABLE IF EXISTS disc');
      await dataSource.query('DROP TABLE IF EXISTS genre');
      await dataSource.query('DROP TABLE IF EXISTS artist');
    }
    await dataSource.destroy();
  });

  async function seedFixture(): Promise<void> {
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
        "($5, 'Annual 2026', NULL, '2026-01-01', NULL, NULL), " +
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
        "($5, $2, $6, '2027-03-05 12:00:00+00', 'set', NULL, 10)",
      [
        randomUUID(),
        annualUserId,
        annual2027DiscId,
        randomUUID(),
        randomUUID(),
        annual2027SecondDiscId,
      ],
    );
  }

  it('deduplicates current votes for counts, averages and ranked albums', async () => {
    const result = await profileService.getPublicProfile(
      userId,
      new PublicProfileQueryDto(),
    );

    expect(result.summary).toEqual({
      ratedDiscCount: 5,
      averageRating: 6.2,
      distinctArtistCount: 2,
      distinctGenreCount: 4,
    });
    expect(result.allTimeFavoriteAlbums).toEqual([
      {
        discId: lowerTwinId,
        title: 'Twin',
        coverUrl: null,
        artist: { id: artistId, name: 'Artist A' },
        rating: 9,
      },
      {
        discId: upperTwinId,
        title: 'Twin',
        coverUrl: 'cover.png',
        artist: { id: artistId, name: 'Artist A' },
        rating: 9,
      },
      {
        discId: duplicateJazzDiscId,
        title: 'Jazz two',
        coverUrl: null,
        artist: { id: otherArtistId, name: 'Artist B' },
        rating: 7,
      },
      {
        discId: ambientDiscId,
        title: 'Ambient',
        coverUrl: null,
        artist: { id: otherArtistId, name: 'Artist B' },
        rating: 6,
      },
      {
        discId: zeroDiscId,
        title: 'Zero score',
        coverUrl: null,
        artist: { id: otherArtistId, name: 'Artist B' },
        rating: 0,
      },
    ]);
  });

  it('orders genres by distinct rated-disc count then name and ID, and recents by latest activity', async () => {
    const result = await profileService.getPublicProfile(
      userId,
      new PublicProfileQueryDto(),
    );

    expect(result.favoriteGenres).toEqual([
      { id: genreId, name: 'Rock', ratedDiscCount: 2 },
      { id: ambientGenreId, name: 'Ambient', ratedDiscCount: 1 },
      { id: otherGenreId, name: 'Jazz', ratedDiscCount: 1 },
      { id: duplicateJazzGenreId, name: 'Jazz', ratedDiscCount: 1 },
    ]);
    expect(result.recentRatings.map((item) => item.discId)).toEqual([
      zeroDiscId,
      lowerTwinId,
      upperTwinId,
      ambientDiscId,
      duplicateJazzDiscId,
    ]);
    expect(result.recentRatings.map((item) => item.rating)).toEqual([
      0, 9, 9, 6, 7,
    ]);
  });

  it('returns zeroed aggregates for an active user without ratings', async () => {
    const result = await profileService.getPublicProfile(
      randomUUID(),
      new PublicProfileQueryDto(),
    );

    expect(result.summary).toEqual({
      ratedDiscCount: 0,
      averageRating: null,
      distinctArtistCount: 0,
      distinctGenreCount: 0,
    });
    expect(result.allTimeFavoriteAlbums).toEqual([]);
    expect(result.favoriteGenres).toEqual([]);
    expect(result.recentRatings).toEqual([]);
  });

  it('applies independent configurable limits to albums and genres', async () => {
    const result = await profileService.getPublicProfile(
      userId,
      Object.assign(new PublicProfileQueryDto(), {
        allTimeLimit: 2,
        genreLimit: 2,
      }),
    );

    expect(result.allTimeFavoriteAlbums).toHaveLength(2);
    expect(result.favoriteGenres).toHaveLength(2);
    expect(result.recentRatings).toHaveLength(5);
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
});
