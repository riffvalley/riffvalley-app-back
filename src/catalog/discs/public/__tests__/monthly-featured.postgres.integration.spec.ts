import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { Disc } from '../../entities/disc.entity';
import { MonthlyFeaturedService } from '../monthly-featured.service';

const enabled = process.env.MONTHLY_FEATURED_POSTGRES_INTEGRATION === '1';
const integrationSuite = enabled ? describe : describe.skip;

function assertIsolatedTarget(): void {
  const host = process.env.DB_HOST;
  const database = process.env.DB_NAME;
  if (
    process.env.STAGE === 'prod' ||
    !['127.0.0.1', 'localhost', '::1'].includes(host ?? '') ||
    !database?.startsWith('est_guia_b01_monthly_') ||
    !process.env.DB_USERNAME ||
    !process.env.DB_PASSWORD
  ) {
    throw new Error(
      'Monthly featured PostgreSQL integration requires an empty loopback database named with the est_guia_b01_monthly_ prefix.',
    );
  }
}

integrationSuite('Monthly featured PostgreSQL integration', () => {
  let dataSource: DataSource;
  let service: MonthlyFeaturedService;
  let ownsFixtureTables = false;
  const artistId = randomUUID();
  const genreId = randomUUID();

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
      throw new Error(
        'Monthly featured PostgreSQL integration database must be empty.',
      );
    }

    ownsFixtureTables = true;
    await dataSource.query(
      'CREATE TABLE artist (id uuid PRIMARY KEY, name text NOT NULL)',
    );
    await dataSource.query(
      'CREATE TABLE genre (id uuid PRIMARY KEY, name text NOT NULL)',
    );
    await dataSource.query(`
      CREATE TABLE disc (
        id uuid PRIMARY KEY, name text NOT NULL, image text,
        "releaseDate" date, featured boolean, link text,
        "artistId" uuid NOT NULL, "genreId" uuid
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
    await dataSource.query('INSERT INTO artist (id, name) VALUES ($1, $2)', [
      artistId,
      'Integration artist',
    ]);
    await dataSource.query('INSERT INTO genre (id, name) VALUES ($1, $2)', [
      genreId,
      'Integration genre',
    ]);
    service = new MonthlyFeaturedService(dataSource.getRepository(Disc));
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

  async function addDisc(input: {
    name: string;
    image: string | null;
    featured?: boolean;
    releaseDate?: string;
    link?: string | null;
  }): Promise<string> {
    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO disc (id, name, image, "releaseDate", featured, link, "artistId", "genreId")
       VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8)`,
      [
        id,
        input.name,
        input.image,
        input.releaseDate ?? '2026-03-15',
        input.featured ?? false,
        input.link ?? null,
        artistId,
        genreId,
      ],
    );
    return id;
  }

  async function addRate(discId: string, rate: number): Promise<void> {
    await dataSource.query(
      `INSERT INTO rate (id, "userId", "discId", rate, "createdAt")
       VALUES ($1, $2, $3, $4, NOW())`,
      [randomUUID(), randomUUID(), discId, rate],
    );
  }

  it('filters null, empty, and whitespace covers before rated, featured, and random priorities', async () => {
    const noCoverRated = await addDisc({
      name: 'No cover rated',
      image: null,
      featured: true,
    });
    const emptyCoverRated = await addDisc({
      name: 'Empty cover rated',
      image: '',
    });
    const blankCoverFeatured = await addDisc({
      name: 'Blank cover featured',
      image: '   ',
      featured: true,
    });
    await addRate(noCoverRated, 10);
    await addRate(emptyCoverRated, 10);

    const ratedLower = await addDisc({
      name: 'Rated lower',
      image: 'https://img.test/lower.jpg',
    });
    const ratedHigher = await addDisc({
      name: 'Rated higher',
      image: ' https://img.test/higher.jpg ',
    });
    const featured = await addDisc({
      name: 'Featured',
      image: 'https://img.test/featured.jpg',
      featured: true,
    });
    const randomOne = await addDisc({
      name: 'Random one',
      image: 'https://img.test/random-one.jpg',
    });
    const randomTwo = await addDisc({
      name: 'Random two',
      image: 'https://img.test/random-two.jpg',
    });
    await addRate(ratedLower, 7);
    await addRate(ratedHigher, 9);

    const result = await service.findCurrentMonth(
      new Date('2026-03-15T12:00:00.000Z'),
    );

    expect(result.discs).toHaveLength(5);
    expect(result.discs.map(({ id }) => id).slice(0, 3)).toEqual([
      ratedHigher,
      ratedLower,
      featured,
    ]);
    expect(result.discs[0].coverUrl).toBe('https://img.test/higher.jpg');
    expect([randomOne, randomTwo]).toContain(result.discs[3].id);
    expect([randomOne, randomTwo]).toContain(result.discs[4].id);
    expect(result.discs.every(({ coverUrl }) => coverUrl.trim() !== '')).toBe(
      true,
    );
    expect(
      result.discs.some(({ id }) =>
        [noCoverRated, emptyCoverRated, blankCoverFeatured].includes(id),
      ),
    ).toBe(false);
  });

  it('returns fewer than five when only two current-month discs have covers', async () => {
    await addDisc({
      name: 'April covered one',
      image: 'https://img.test/april-one.jpg',
      releaseDate: '2026-04-01',
    });
    await addDisc({
      name: 'April blank',
      image: ' ',
      featured: true,
      releaseDate: '2026-04-02',
    });
    await addDisc({
      name: 'April covered two',
      image: 'https://img.test/april-two.jpg',
      releaseDate: '2026-04-03',
    });
    const futureRelease = await addDisc({
      name: 'April future release',
      image: 'https://img.test/april-future.jpg',
      releaseDate: '2026-04-20',
    });
    await addDisc({
      name: 'April no cover',
      image: null,
      releaseDate: '2026-04-04',
    });

    const result = await service.findCurrentMonth(
      new Date('2026-04-15T12:00:00.000Z'),
    );

    expect(result.discs).toHaveLength(2);
    expect(result.discs.some(({ id }) => id === futureRelease)).toBe(false);
    expect(result.discs.every(({ coverUrl }) => coverUrl.trim() !== '')).toBe(
      true,
    );
  });

  it('returns only supported external streaming links', async () => {
    const spotifyDisc = await addDisc({
      name: 'Spotify album',
      image: 'https://img.test/spotify.jpg',
      link: 'https://open.spotify.com/album/spotify-id',
    });
    const bandcampDisc = await addDisc({
      name: 'Bandcamp album',
      image: 'https://img.test/bandcamp.jpg',
      link: 'https://riff.bandcamp.com/album/bandcamp-id',
    });
    const youtubeDisc = await addDisc({
      name: 'YouTube album',
      image: 'https://img.test/youtube.jpg',
      link: 'https://youtu.be/youtube-id',
    });
    const statusDisc = await addDisc({
      name: 'Status text',
      image: 'https://img.test/status.jpg',
      link: 'No se encontró el álbum',
    });

    const result = await service.findCurrentMonth(
      new Date('2026-03-15T12:00:00.000Z'),
    );
    const discById = new Map(result.discs.map((disc) => [disc.id, disc]));

    expect(discById.get(spotifyDisc)?.streamingUrl).toBe(
      'https://open.spotify.com/album/spotify-id',
    );
    expect(discById.get(bandcampDisc)?.streamingUrl).toBe(
      'https://riff.bandcamp.com/album/bandcamp-id',
    );
    expect(discById.get(youtubeDisc)?.streamingUrl).toBe(
      'https://youtu.be/youtube-id',
    );
    expect(discById.get(statusDisc)).not.toHaveProperty('streamingUrl');
  });
});
