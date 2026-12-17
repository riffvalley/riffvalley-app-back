import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { AwardGenre } from '../entities/award-genre.entity';
import { AwardGenreEdition } from '../entities/award-genre-edition.entity';
import { AwardGenreEditionDisc } from '../entities/award-genre-edition-disc.entity';
import { AwardsService } from '../awards.service';
import { CreateAwardGenreDto } from '../dto/create-award-genre.dto';
import { CreateAwardEditionDto } from '../dto/create-award-edition.dto';
import { CreateAwardGenres1797506085000 } from '../../../migrations/1797506085000-CreateAwardGenres';

const integrationUrl = process.env.AWARDS_B03_PG_INTEGRATION_TEST_URL;
const describePostgres = integrationUrl ? describe : describe.skip;

interface DatabaseIdentity {
  database_name: string;
  user_name: string;
  is_standby: boolean;
}

interface LockWaiter {
  pid: number;
}

function safeIntegrationUrl(): string {
  if (!integrationUrl) throw new Error('Awards PostgreSQL URL required');
  const url = new URL(integrationUrl);
  if (
    process.env.STAGE === 'prod' ||
    !['127.0.0.1', 'localhost', '::1'].includes(url.hostname) ||
    url.pathname !== '/awards_b03_test' ||
    !url.username ||
    !url.password
  ) {
    throw new Error(
      'Awards integration tests require the isolated local awards_b03_test database.',
    );
  }
  return integrationUrl;
}

async function assertDatabaseIdentity(
  source: DataSource,
  expectedDatabase: string,
  expectedUser: string,
): Promise<void> {
  const rows = await source.query<DatabaseIdentity[]>(
    'SELECT current_database() AS database_name, current_user AS user_name, pg_is_in_recovery() AS is_standby',
  );
  expect(rows).toEqual([
    {
      database_name: expectedDatabase,
      user_name: expectedUser,
      is_standby: false,
    },
  ]);
}

describePostgres('Awards PostgreSQL integration', () => {
  let admin: DataSource | undefined;
  let dataSource: DataSource | undefined;
  let service: AwardsService;
  let schema: string;
  let genreId: string;
  let editionId: string;
  let discIds: string[];

  beforeAll(async () => {
    const url = safeIntegrationUrl();
    const parsedUrl = new URL(url);
    const databaseName = parsedUrl.pathname.slice(1);
    const options = {
      type: 'postgres' as const,
      url,
      synchronize: false,
      migrationsRun: false,
      logging: false,
    };
    admin = new DataSource(options);
    await admin.initialize();
    await assertDatabaseIdentity(admin, databaseName, parsedUrl.username);
    await admin.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
    schema = `awards_b03_${randomUUID().replaceAll('-', '')}`;
    await admin.query(`CREATE SCHEMA "${schema}"`);

    dataSource = new DataSource({
      ...options,
      entities: ['src/**/*.entity.ts'],
      extra: { options: `-c search_path=${schema},public` },
    });
    await dataSource.initialize();
    await assertDatabaseIdentity(dataSource, databaseName, parsedUrl.username);
    await dataSource.query(
      'CREATE TABLE "country" ("id" uuid PRIMARY KEY, "name" varchar(255) NOT NULL, "isoCode" varchar(50))',
    );
    await dataSource.query(
      'CREATE TABLE "genre" ("id" uuid PRIMARY KEY, "name" varchar(255) NOT NULL)',
    );
    await dataSource.query(
      'CREATE TABLE "artist" ("id" uuid PRIMARY KEY, "name" varchar(100) NOT NULL, "name_normalized" text NOT NULL, "countryId" uuid REFERENCES "country"("id"))',
    );
    await dataSource.query(
      'CREATE TABLE "disc" ("id" uuid PRIMARY KEY, "name" varchar(100) NOT NULL, "image" text, "link" varchar(255), "artistId" uuid REFERENCES "artist"("id"), "genreId" uuid REFERENCES "genre"("id"))',
    );
    const queryRunner = dataSource.createQueryRunner();
    await queryRunner.connect();
    await new CreateAwardGenres1797506085000().up(queryRunner);
    await queryRunner.release();

    service = new AwardsService(
      dataSource.getRepository(AwardGenre),
      dataSource.getRepository(AwardGenreEdition),
      dataSource.getRepository(AwardGenreEditionDisc),
    );
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
    if (admin?.isInitialized) {
      if (schema)
        await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.destroy();
    }
  });

  beforeEach(async () => {
    await dataSource?.query(
      'TRUNCATE TABLE "award_genre_edition_discs", "award_genre_editions", "award_genres", "disc", "artist", "country", "genre" CASCADE',
    );
    const genre = await service.createGenre({
      title: 'Riff Valley Award',
      description: '',
    } as CreateAwardGenreDto);
    genreId = genre.id;
    const edition = await service.createEdition(genreId, {
      year: 2026,
    } as CreateAwardEditionDto);
    editionId = edition.id;
    const countryId = randomUUID();
    const artistId = randomUUID();
    const musicGenreId = randomUUID();
    await dataSource?.query(
      'INSERT INTO "country" ("id", "name", "isoCode") VALUES ($1, $2, $3)',
      [countryId, 'Spain', 'ES'],
    );
    await dataSource?.query(
      'INSERT INTO "genre" ("id", "name") VALUES ($1, $2)',
      [musicGenreId, 'Rock'],
    );
    await dataSource?.query(
      'INSERT INTO "artist" ("id", "name", "name_normalized", "countryId") VALUES ($1, $2, $3, $4)',
      [artistId, 'Artist', 'artist', countryId],
    );
    discIds = Array.from({ length: 11 }, () => randomUUID());
    for (const [index, discId] of discIds.entries()) {
      await dataSource?.query(
        'INSERT INTO "disc" ("id", "name", "image", "link", "artistId", "genreId") VALUES ($1, $2, $3, $4, $5, $6)',
        [discId, `Album ${index + 1}`, null, null, artistId, musicGenreId],
      );
    }
  });

  it('keeps the previous selection on failure and persists ordered replacements', async () => {
    await service.replaceEditionDiscs(genreId, editionId, {
      discIds: discIds.slice(0, 3),
    });
    await expect(
      service.replaceEditionDiscs(genreId, editionId, {
        discIds: [discIds[3], randomUUID()],
      }),
    ).rejects.toMatchObject({ status: 400 });

    const saved = await service.findEdition(genreId, editionId);
    expect(saved.discs.map(({ id, position }) => [id, position])).toEqual([
      [discIds[0], 1],
      [discIds[1], 2],
      [discIds[2], 3],
    ]);
    expect(saved.discs[0].artist?.country).toEqual({
      id: expect.any(String),
      name: 'Spain',
      isoCode: 'ES',
    });
  });

  it('reorders a full selection through delete-and-reinsert without unique conflicts', async () => {
    const original = discIds.slice(0, 10);
    const reordered = [...original].reverse();
    await service.replaceEditionDiscs(genreId, editionId, {
      discIds: original,
    });
    await service.replaceEditionDiscs(genreId, editionId, {
      discIds: reordered,
    });

    const saved = await service.findEdition(genreId, editionId);
    expect(saved.discs.map(({ id }) => id)).toEqual(reordered);
    expect(saved.discs.map(({ position }) => position)).toEqual(
      Array.from({ length: 10 }, (_value, index) => index + 1),
    );
  });

  it('lists only genres with published editions and aggregates distinct years descending', async () => {
    await service.replaceEditionDiscs(genreId, editionId, {
      discIds: discIds.slice(0, 10),
    });
    await service.updateEdition(genreId, editionId, { isPublished: true });
    const secondEdition = await service.createEdition(genreId, { year: 2025 });
    await service.replaceEditionDiscs(genreId, secondEdition.id, {
      discIds: discIds.slice(0, 10),
    });
    await service.updateEdition(genreId, secondEdition.id, {
      isPublished: true,
    });

    const earlierGenre = await service.createGenre({
      title: 'Aardvark Award',
      description: 'listed first',
    });
    const earlierEdition = await service.createEdition(earlierGenre.id, {
      year: 2026,
    });
    await service.replaceEditionDiscs(earlierGenre.id, earlierEdition.id, {
      discIds: discIds.slice(0, 10),
    });
    await service.updateEdition(earlierGenre.id, earlierEdition.id, {
      isPublished: true,
    });

    const emptyGenre = await service.createGenre({
      title: 'No Published Years',
      description: 'hidden',
    });
    await service.createEdition(emptyGenre.id, { year: 2026 });

    const genres = await service.findPublicGenres();
    expect(genres).toEqual([
      {
        id: earlierGenre.id,
        title: 'Aardvark Award',
        description: 'listed first',
        years: [2026],
      },
      {
        id: genreId,
        title: 'Riff Valley Award',
        description: '',
        years: [2026, 2025],
      },
    ]);
    expect(Object.keys(genres[0]).sort()).toEqual([
      'description',
      'id',
      'title',
      'years',
    ]);
  });

  it('publishes the selected year with an explicit disc, artist, and country projection', async () => {
    await service.replaceEditionDiscs(genreId, editionId, {
      discIds: discIds.slice(0, 10),
    });
    await service.updateEdition(genreId, editionId, { isPublished: true });
    const otherYear = await service.createEdition(genreId, { year: 2025 });
    await service.replaceEditionDiscs(genreId, otherYear.id, {
      discIds: discIds.slice(1, 11),
    });
    await service.updateEdition(genreId, otherYear.id, { isPublished: true });

    const current = await service.findPublicGenreEdition(genreId, 2026);
    const previous = await service.findPublicGenreEdition(genreId, 2025);
    expect(current.year).toBe(2026);
    expect(current.discs.map(({ id, position }) => [id, position])).toEqual(
      discIds.slice(0, 10).map((id, index) => [id, index + 1]),
    );
    expect(previous.discs.map(({ id }) => id)).toEqual(discIds.slice(1, 11));
    expect(current.discs[0]).toEqual({
      id: discIds[0],
      position: 1,
      name: 'Album 1',
      image: null,
      link: null,
      artist: {
        id: expect.any(String),
        name: 'Artist',
        country: {
          id: expect.any(String),
          name: 'Spain',
          isoCode: 'ES',
        },
      },
    });
    expect(Object.keys(current).sort()).toEqual([
      'description',
      'discs',
      'id',
      'title',
      'year',
    ]);
    expect(Object.keys(current.discs[0]).sort()).toEqual([
      'artist',
      'id',
      'image',
      'link',
      'name',
      'position',
    ]);
  });

  it('hides drafts with the same not-found response and reflects publish or withdrawal', async () => {
    await expect(
      service.findPublicGenreEdition(genreId, 2026),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      service.findPublicGenreEdition(randomUUID(), 2026),
    ).rejects.toMatchObject({ status: 404 });

    await service.replaceEditionDiscs(genreId, editionId, {
      discIds: discIds.slice(0, 10),
    });
    await service.updateEdition(genreId, editionId, { isPublished: true });
    expect(await service.findPublicGenres()).toEqual([
      {
        id: genreId,
        title: 'Riff Valley Award',
        description: '',
        years: [2026],
      },
    ]);

    await service.updateEdition(genreId, editionId, { isPublished: false });
    expect(await service.findPublicGenres()).toEqual([]);
    await expect(
      service.findPublicGenreEdition(genreId, 2026),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('reads one consistent published selection while a replacement transaction is uncommitted', async () => {
    const original = discIds.slice(0, 10);
    const replacement = discIds.slice(1, 11);
    await service.replaceEditionDiscs(genreId, editionId, {
      discIds: original,
    });
    await service.updateEdition(genreId, editionId, { isPublished: true });

    const queryRunner = dataSource?.createQueryRunner();
    if (!queryRunner) throw new Error('PostgreSQL connection required');
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      await queryRunner.query(
        'SELECT "id" FROM "award_genre_editions" WHERE "id" = $1 FOR UPDATE',
        [editionId],
      );
      await queryRunner.query(
        'DELETE FROM "award_genre_edition_discs" WHERE "editionId" = $1',
        [editionId],
      );
      for (const [index, discId] of replacement.entries()) {
        await queryRunner.query(
          'INSERT INTO "award_genre_edition_discs" ("editionId", "discId", "position") VALUES ($1, $2, $3)',
          [editionId, discId, index + 1],
        );
      }

      const duringWrite = await service.findPublicGenreEdition(genreId, 2026);
      expect(duringWrite.discs.map(({ id }) => id)).toEqual(original);
      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }

    const afterCommit = await service.findPublicGenreEdition(genreId, 2026);
    expect(afterCommit.discs.map(({ id }) => id)).toEqual(replacement);
  });

  it('serializes two full replacements on independent PostgreSQL transactions', async () => {
    const firstSelection = discIds.slice(0, 10);
    const secondSelection = discIds.slice(1, 11);

    const results = await runWithEditionRowLocked([
      () =>
        service.replaceEditionDiscs(genreId, editionId, {
          discIds: firstSelection,
        }),
      () =>
        service.replaceEditionDiscs(genreId, editionId, {
          discIds: secondSelection,
        }),
    ]);
    expect(results.map(({ status }) => status)).toEqual([
      'fulfilled',
      'fulfilled',
    ]);

    const saved = await service.findEdition(genreId, editionId);
    const persistedSelection = saved.discs.map(({ id }) => id);
    expect([firstSelection, secondSelection]).toContainEqual(
      persistedSelection,
    );
    expect(saved.discs.map(({ position }) => position)).toEqual(
      Array.from({ length: 10 }, (_value, index) => index + 1),
    );
  });

  it('serializes publication with replacement so published rows always remain complete', async () => {
    await service.replaceEditionDiscs(genreId, editionId, {
      discIds: discIds.slice(0, 9),
    });

    const results = await runWithEditionRowLocked([
      () => service.updateEdition(genreId, editionId, { isPublished: true }),
      () =>
        service.replaceEditionDiscs(genreId, editionId, {
          discIds: discIds.slice(0, 10),
        }),
    ]);
    expect(results[1].status).toBe('fulfilled');

    const saved = await service.findEdition(genreId, editionId);
    expect(saved.discs).toHaveLength(10);
    if (results[0].status === 'fulfilled') {
      expect(saved.isPublished).toBe(true);
      expect(saved.discs).toHaveLength(10);
    } else {
      expect(results[0].reason).toMatchObject({ status: 400 });
      expect(saved.isPublished).toBe(false);
    }
  });

  it('enforces per-award year uniqueness and cascades award deletion without deleting catalog discs', async () => {
    await expect(
      service.createEdition(genreId, { year: 2026 }),
    ).rejects.toMatchObject({ status: 409 });
    const independent = await service.createGenre({
      title: 'Independent Award',
      description: '',
    } as CreateAwardGenreDto);
    await expect(
      service.createEdition(independent.id, { year: 2026 }),
    ).resolves.toMatchObject({ year: 2026 });

    await service.replaceEditionDiscs(genreId, editionId, {
      discIds: [discIds[0]],
    });
    await service.removeGenre(genreId);
    const survivingDiscs =
      (await dataSource?.query('SELECT "id" FROM "disc" WHERE "id" = $1', [
        discIds[0],
      ])) ?? [];
    expect(survivingDiscs).toHaveLength(1);
    expect(
      await dataSource
        ?.getRepository(AwardGenreEdition)
        .countBy({ id: editionId }),
    ).toBe(0);
  });

  async function runWithEditionRowLocked(
    operations: Array<() => Promise<unknown>>,
  ): Promise<PromiseSettledResult<unknown>[]> {
    if (!dataSource) throw new Error('Awards test datasource is unavailable');
    const blocker = dataSource.createQueryRunner();
    await blocker.connect();
    await blocker.startTransaction();
    await blocker.query(
      'SELECT "id" FROM "award_genre_editions" WHERE "id" = $1 FOR UPDATE',
      [editionId],
    );

    try {
      const resultsPromise = Promise.allSettled(
        operations.map((operation) => operation()),
      );
      const backendPids = await waitForEditionLockWaiters(operations.length);
      expect(new Set(backendPids).size).toBe(operations.length);
      await blocker.commitTransaction();
      return resultsPromise;
    } finally {
      if (blocker.isTransactionActive) await blocker.rollbackTransaction();
      await blocker.release();
    }
  }

  async function waitForEditionLockWaiters(count: number): Promise<number[]> {
    if (!admin) throw new Error('Awards admin datasource is unavailable');
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const rows = await admin.query<LockWaiter[]>(`
        SELECT pid
        FROM pg_stat_activity
        WHERE datname = current_database()
          AND usename = current_user
          AND pid <> pg_backend_pid()
          AND wait_event_type = 'Lock'
          AND query ILIKE '%FOR UPDATE%'
      `);
      const pids = [...new Set(rows.map(({ pid }) => pid))];
      if (pids.length >= count) return pids.slice(0, count);
      await new Promise<void>((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`Expected ${count} independent award row-lock waiters`);
  }
});
