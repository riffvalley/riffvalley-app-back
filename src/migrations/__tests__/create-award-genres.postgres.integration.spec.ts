import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';
import { CreateAwardGenres1797506085000 } from '../1797506085000-CreateAwardGenres';

const integrationUrl = process.env.AWARDS_B02_PG_INTEGRATION_TEST_URL;
const describePostgres = integrationUrl ? describe : describe.skip;

interface DatabaseIdentity {
  database_name: string;
  user_name: string;
  is_standby: boolean;
}

function safeIntegrationUrl(): string {
  if (!integrationUrl) {
    throw new Error('Awards PostgreSQL integration URL required');
  }
  const url = new URL(integrationUrl);
  if (
    process.env.STAGE === 'prod' ||
    !['127.0.0.1', 'localhost', '::1'].includes(url.hostname) ||
    url.pathname !== '/awards_b02_test' ||
    !url.username ||
    !url.password
  ) {
    throw new Error(
      'Awards integration tests require the isolated local awards_b02_test database.',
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

async function expectSqlState(
  operation: Promise<unknown>,
  expectedCode: string,
): Promise<void> {
  let caught: unknown;
  try {
    await operation;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeDefined();
  if (
    typeof caught !== 'object' ||
    caught === null ||
    !('driverError' in caught)
  ) {
    throw new Error('Expected a PostgreSQL constraint violation');
  }
  const driverError = caught.driverError;
  if (
    typeof driverError !== 'object' ||
    driverError === null ||
    !('code' in driverError)
  ) {
    throw new Error('PostgreSQL error did not contain a SQLSTATE code');
  }
  expect(driverError.code).toBe(expectedCode);
}

describePostgres('CreateAwardGenres PostgreSQL migration', () => {
  let admin: DataSource | undefined;
  let dataSource: DataSource | undefined;
  let queryRunner: QueryRunner | undefined;
  let schema = '';
  const migration = new CreateAwardGenres1797506085000();

  function source(): DataSource {
    if (!dataSource?.isInitialized) {
      throw new Error('Awards PostgreSQL test datasource is unavailable');
    }
    return dataSource;
  }

  async function insertGenre(title: string): Promise<string> {
    const id = randomUUID();
    await source().query(
      'INSERT INTO "award_genres" ("id", "title") VALUES ($1, $2)',
      [id, title],
    );
    return id;
  }

  async function insertEdition(
    awardGenreId: string,
    year: number,
  ): Promise<string> {
    const id = randomUUID();
    await source().query(
      'INSERT INTO "award_genre_editions" ("id", "awardGenreId", "year") VALUES ($1, $2, $3)',
      [id, awardGenreId, year],
    );
    return id;
  }

  async function insertDisc(id = randomUUID()): Promise<string> {
    await source().query('INSERT INTO "disc" ("id") VALUES ($1)', [id]);
    return id;
  }

  async function insertEditionDisc(
    editionId: string,
    discId: string,
    position: number,
  ): Promise<void> {
    await source().query(
      'INSERT INTO "award_genre_edition_discs" ("editionId", "discId", "position") VALUES ($1, $2, $3)',
      [editionId, discId, position],
    );
  }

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
    schema = `awards_b02_${randomUUID().replaceAll('-', '')}`;
    await admin.query(`CREATE SCHEMA "${schema}"`);
    await admin.query(
      `CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "${schema}"`,
    );

    dataSource = new DataSource({
      ...options,
      extra: { options: `-c search_path=${schema},public` },
    });
    await dataSource.initialize();
    await assertDatabaseIdentity(dataSource, databaseName, parsedUrl.username);
    await dataSource.query(
      'CREATE TABLE "disc" ("id" uuid NOT NULL PRIMARY KEY)',
    );
    queryRunner = dataSource.createQueryRunner();
    await queryRunner.connect();
    await migration.up(queryRunner);
  }, 30000);

  beforeEach(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(
        'TRUNCATE TABLE "award_genre_edition_discs", "award_genre_editions", "award_genres"',
      );
      await dataSource.query('DELETE FROM "disc"');
    }
  });

  afterAll(async () => {
    if (queryRunner?.isReleased === false) await queryRunner.release();
    if (dataSource?.isInitialized) await dataSource.destroy();
    if (admin?.isInitialized) {
      if (schema)
        await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.destroy();
    }
  }, 30000);

  it('creates awards and editions with defaults and enforces year uniqueness and bounds', async () => {
    const firstAwardId = randomUUID();
    const secondAwardId = randomUUID();
    await source().query(
      'INSERT INTO "award_genres" ("id", "title") VALUES ($1, $2), ($3, $4)',
      [firstAwardId, 'Award one', secondAwardId, 'Award two'],
    );
    const defaults: { description: string }[] = await source().query(
      'SELECT "description" FROM "award_genres" WHERE "id" = $1',
      [firstAwardId],
    );
    expect(defaults).toEqual([{ description: '' }]);

    const firstEditionId = randomUUID();
    const secondEditionId = randomUUID();
    const otherAwardEditionId = randomUUID();
    await source().query(
      'INSERT INTO "award_genre_editions" ("id", "awardGenreId", "year") VALUES ($1, $2, 2026), ($3, $2, 2027), ($4, $5, 2026)',
      [
        firstEditionId,
        firstAwardId,
        secondEditionId,
        otherAwardEditionId,
        secondAwardId,
      ],
    );
    const drafts: { isPublished: boolean }[] = await source().query(
      'SELECT "isPublished" FROM "award_genre_editions" WHERE "id" IN ($1, $2, $3) ORDER BY "year"',
      [firstEditionId, secondEditionId, otherAwardEditionId],
    );
    expect(drafts).toEqual([
      { isPublished: false },
      { isPublished: false },
      { isPublished: false },
    ]);

    await expectSqlState(
      source().query(
        'INSERT INTO "award_genre_editions" ("awardGenreId", "year") VALUES ($1, 2026)',
        [firstAwardId],
      ),
      '23505',
    );
    await expectSqlState(
      source().query(
        'INSERT INTO "award_genre_editions" ("awardGenreId", "year") VALUES ($1, 0)',
        [firstAwardId],
      ),
      '23514',
    );
    await expectSqlState(
      source().query(
        'INSERT INTO "award_genre_editions" ("awardGenreId", "year") VALUES ($1, 10000)',
        [firstAwardId],
      ),
      '23514',
    );
    await expectSqlState(
      source().query(
        'INSERT INTO "award_genre_editions" ("awardGenreId", "year") VALUES ($1, 2026)',
        [randomUUID()],
      ),
      '23503',
    );
  });

  it('prevents duplicate discs and positions and enforces position bounds and disc references', async () => {
    const awardGenreId = await insertGenre('Award');
    const editionId = await insertEdition(awardGenreId, 2026);
    const firstDiscId = await insertDisc();
    const secondDiscId = await insertDisc();
    await insertEditionDisc(editionId, firstDiscId, 1);

    await expectSqlState(insertEditionDisc(editionId, firstDiscId, 2), '23505');
    await expectSqlState(
      insertEditionDisc(editionId, secondDiscId, 1),
      '23505',
    );
    await expectSqlState(
      insertEditionDisc(editionId, randomUUID(), 2),
      '23503',
    );
    await expectSqlState(
      insertEditionDisc(randomUUID(), secondDiscId, 2),
      '23503',
    );
    await expectSqlState(
      insertEditionDisc(editionId, secondDiscId, 0),
      '23514',
    );
    await expectSqlState(
      insertEditionDisc(editionId, secondDiscId, 11),
      '23514',
    );
  });

  it('cascades edition and award deletes but protects selected catalogue discs', async () => {
    const awardGenreId = await insertGenre('Award');
    const firstEditionId = await insertEdition(awardGenreId, 2025);
    const secondEditionId = await insertEdition(awardGenreId, 2026);
    const firstDiscId = await insertDisc();
    const secondDiscId = await insertDisc();
    await insertEditionDisc(firstEditionId, firstDiscId, 1);
    await insertEditionDisc(secondEditionId, secondDiscId, 1);

    await expectSqlState(
      source().query('DELETE FROM "disc" WHERE "id" = $1', [firstDiscId]),
      '23503',
    );
    await source().query('DELETE FROM "award_genre_editions" WHERE "id" = $1', [
      firstEditionId,
    ]);
    const firstEditionRows: { count: string }[] = await source().query(
      'SELECT COUNT(*)::text AS "count" FROM "award_genre_edition_discs" WHERE "editionId" = $1',
      [firstEditionId],
    );
    expect(firstEditionRows).toEqual([{ count: '0' }]);

    await source().query('DELETE FROM "award_genres" WHERE "id" = $1', [
      awardGenreId,
    ]);
    const remaining = await source().query(
      'SELECT (SELECT COUNT(*) FROM "award_genre_editions")::int AS editions, (SELECT COUNT(*) FROM "award_genre_edition_discs")::int AS selections',
    );
    expect(remaining).toEqual([{ editions: 0, selections: 0 }]);
  });

  it('reverts only the three Awards tables and can apply the migration again', async () => {
    if (!queryRunner)
      throw new Error('Awards migration query runner unavailable');
    await migration.down(queryRunner);
    const removed: { awards: string | null; disc: string | null }[] =
      await source().query(
        "SELECT to_regclass('award_genres')::text AS awards, to_regclass('disc')::text AS disc",
      );
    expect(removed).toEqual([{ awards: null, disc: 'disc' }]);

    await migration.up(queryRunner);
    const restored: { awards: string | null; editions: string | null }[] =
      await source().query(
        "SELECT to_regclass('award_genres')::text AS awards, to_regclass('award_genre_editions')::text AS editions",
      );
    expect(restored).toEqual([
      { awards: 'award_genres', editions: 'award_genre_editions' },
    ]);
  });
});
