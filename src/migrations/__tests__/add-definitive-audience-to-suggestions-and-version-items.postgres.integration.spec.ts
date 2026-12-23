import { DataSource, QueryRunner } from 'typeorm';
import { AddDefinitiveAudienceToSuggestionsAndVersionItems1796154011858 } from '../1796154011858-AddDefinitiveAudienceToSuggestionsAndVersionItems';

const databaseUrl = process.env.VER_B02C_POSTGRES_TEST_URL;
const describePostgres = databaseUrl ? describe : describe.skip;
const testSchema = 'ver_b02c_audience_test';
const suggestionId = '00000000-0000-0000-0000-000000000001';
const versionItemId = '00000000-0000-0000-0000-000000000002';

function createDataSource(): DataSource {
  if (!databaseUrl) {
    throw new Error('VER_B02C_POSTGRES_TEST_URL is required');
  }

  const url = new URL(databaseUrl);
  if (
    !['localhost', '127.0.0.1', '::1'].includes(url.hostname) ||
    url.pathname !== '/ver_b02c_test'
  ) {
    throw new Error(
      'VER_B02C_POSTGRES_TEST_URL must target the local ver_b02c_test database',
    );
  }

  return new DataSource({
    type: 'postgres',
    url: databaseUrl,
    entities: [],
    migrations: [],
    logging: false,
  });
}

describePostgres('definitive audience PostgreSQL migration', () => {
  let dataSource: DataSource;
  let queryRunner: QueryRunner;

  beforeEach(async () => {
    dataSource = createDataSource();
    await dataSource.initialize();
    queryRunner = dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.query(
      'DROP SCHEMA IF EXISTS "' + testSchema + '" CASCADE',
    );
    await queryRunner.query('CREATE SCHEMA "' + testSchema + '"');
    await queryRunner.query('SET search_path TO "' + testSchema + '"');
    await queryRunner.query('CREATE TABLE "version" ("id" uuid PRIMARY KEY)');
    await queryRunner.query(
      'CREATE TABLE "version_item" ("id" uuid PRIMARY KEY, "description" text NOT NULL, "scope" varchar(100), "versionId" uuid REFERENCES "version"("id") ON DELETE CASCADE)',
    );
    await queryRunner.query(
      'CREATE TABLE "suggestion" ("id" uuid PRIMARY KEY, "title" varchar(200) NOT NULL, "description" text NOT NULL, "category" varchar(20), "versionItemId" uuid REFERENCES "version_item"("id") ON DELETE SET NULL)',
    );
    await queryRunner.query(
      'INSERT INTO "version" ("id") VALUES (\'00000000-0000-0000-0000-000000000003\')',
    );
    await queryRunner.query(
      'INSERT INTO "version_item" ("id", "description", "scope", "versionId") VALUES ($1, $2, $3, $4)',
      [
        versionItemId,
        'Existing item',
        'legacy-scope',
        '00000000-0000-0000-0000-000000000003',
      ],
    );
    await queryRunner.query(
      'INSERT INTO "suggestion" ("id", "title", "description", "category", "versionItemId") VALUES ($1, $2, $3, $4, $5), ($6, $7, $8, NULL, NULL)',
      [
        suggestionId,
        'Existing report',
        'Original content',
        'events',
        versionItemId,
        '00000000-0000-0000-0000-000000000004',
        'Uncategorized report',
        'Still original',
      ],
    );
  });

  afterEach(async () => {
    if (dataSource?.isInitialized) {
      await queryRunner.query(
        'DROP SCHEMA IF EXISTS "' + testSchema + '" CASCADE',
      );
      await queryRunner.release();
      await dataSource.destroy();
    }
  });

  it('backfills historical rows and enforces the final schema without defaults', async () => {
    const migration =
      new AddDefinitiveAudienceToSuggestionsAndVersionItems1796154011858();
    await migration.up(queryRunner);

    expect(
      await queryRunner.query(
        'SELECT "id", "title", "description", "category", "versionItemId", "audience", "internalArea" FROM "suggestion" ORDER BY "id"',
      ),
    ).toEqual([
      {
        id: suggestionId,
        title: 'Existing report',
        description: 'Original content',
        category: 'events',
        versionItemId,
        audience: 'public',
        internalArea: null,
      },
      {
        id: '00000000-0000-0000-0000-000000000004',
        title: 'Uncategorized report',
        description: 'Still original',
        category: null,
        versionItemId: null,
        audience: 'public',
        internalArea: null,
      },
    ]);
    expect(
      await queryRunner.query(
        'SELECT "id", "description", "scope", "versionId", "audience", "internalArea" FROM "version_item"',
      ),
    ).toEqual([
      {
        id: versionItemId,
        description: 'Existing item',
        scope: 'legacy-scope',
        versionId: '00000000-0000-0000-0000-000000000003',
        audience: 'public',
        internalArea: null,
      },
    ]);

    expect(
      await queryRunner.query(
        "SELECT table_name, column_name, is_nullable, column_default FROM information_schema.columns WHERE table_schema = $1 AND column_name IN ('audience', 'internalArea') ORDER BY table_name, column_name",
        [testSchema],
      ),
    ).toEqual([
      {
        table_name: 'suggestion',
        column_name: 'audience',
        is_nullable: 'NO',
        column_default: null,
      },
      {
        table_name: 'suggestion',
        column_name: 'internalArea',
        is_nullable: 'YES',
        column_default: null,
      },
      {
        table_name: 'version_item',
        column_name: 'audience',
        is_nullable: 'NO',
        column_default: null,
      },
      {
        table_name: 'version_item',
        column_name: 'internalArea',
        is_nullable: 'YES',
        column_default: null,
      },
    ]);

    await expect(
      queryRunner.query(
        'UPDATE "suggestion" SET "audience" = \'private\' WHERE "id" = $1',
        [suggestionId],
      ),
    ).rejects.toThrow();
    await expect(
      queryRunner.query(
        'UPDATE "suggestion" SET "audience" = \'internal\', "category" = \'events\' WHERE "id" = $1',
        [suggestionId],
      ),
    ).rejects.toThrow();
    await expect(
      queryRunner.query(
        'UPDATE "version_item" SET "internalArea" = \'wiki\' WHERE "id" = $1',
        [versionItemId],
      ),
    ).rejects.toThrow();
    await expect(
      queryRunner.query(
        'UPDATE "suggestion" SET "audience" = \'internal\', "internalArea" = \'unknown\' WHERE "id" = $1',
        [suggestionId],
      ),
    ).rejects.toThrow();
    await expect(
      queryRunner.query(
        'UPDATE "suggestion" SET "audience" = NULL WHERE "id" = $1',
        [suggestionId],
      ),
    ).rejects.toThrow();
    await expect(
      queryRunner.query(
        'INSERT INTO "version_item" ("id", "description") VALUES ($1, $2)',
        ['00000000-0000-0000-0000-000000000005', 'Missing audience'],
      ),
    ).rejects.toThrow();
    await expect(
      queryRunner.query(
        'UPDATE "suggestion" SET "category" = \'not-a-public-category\' WHERE "id" = $1',
        [suggestionId],
      ),
    ).rejects.toThrow();

    await queryRunner.query(
      'UPDATE "suggestion" SET "audience" = \'internal\', "category" = NULL, "internalArea" = \'other\' WHERE "id" = $1',
      [suggestionId],
    );
    await queryRunner.query(
      'UPDATE "version_item" SET "audience" = \'internal\', "internalArea" = \'wiki\' WHERE "id" = $1',
      [versionItemId],
    );
    await expect(migration.down(queryRunner)).rejects.toThrow(
      'Cannot revert audience migration while internal audience data exists',
    );

    await queryRunner.query(
      'UPDATE "suggestion" SET "audience" = \'public\', "internalArea" = NULL WHERE "id" = $1',
      [suggestionId],
    );
    await queryRunner.query(
      'UPDATE "version_item" SET "audience" = \'public\', "internalArea" = NULL WHERE "id" = $1',
      [versionItemId],
    );
    await migration.down(queryRunner);

    expect(
      await queryRunner.query(
        "SELECT COUNT(*)::int AS count FROM information_schema.columns WHERE table_schema = $1 AND column_name IN ('audience', 'internalArea')",
        [testSchema],
      ),
    ).toEqual([{ count: 0 }]);
    expect(
      await queryRunner.query(
        'SELECT "category", "versionItemId" FROM "suggestion" WHERE "id" = $1',
        [suggestionId],
      ),
    ).toEqual([{ category: null, versionItemId }]);
  });
});
