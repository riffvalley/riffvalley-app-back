import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Rate } from '../../entities/rate.entity';
import { PublicProfileService } from '../public-profile.service';
import { PublicProfileQueryDto } from '../dto/public-profile-query.dto';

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
    profileService = new PublicProfileService(usersService, rateRepository);
    await seedFixture();
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    if (ownsFixtureTables) {
      await dataSource.query('DROP TABLE IF EXISTS rate');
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
});
