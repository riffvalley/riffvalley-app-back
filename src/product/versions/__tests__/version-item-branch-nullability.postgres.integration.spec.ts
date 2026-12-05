import { DataSource, QueryRunner } from 'typeorm';
import { AllowNullableVersionItemBranch1796155000000 } from '../../../migrations/1796155000000-AllowNullableVersionItemBranch';

const databaseUrl = process.env.VER_B03A_POSTGRES_TEST_URL;
const describePostgres = databaseUrl ? describe : describe.skip;

function createDataSource(): DataSource {
  if (!databaseUrl) {
    throw new Error('VER_B03A_POSTGRES_TEST_URL is required');
  }
  const url = new URL(databaseUrl);
  if (
    !['localhost', '127.0.0.1', '::1'].includes(url.hostname) ||
    url.pathname !== '/ver_b03a_test'
  ) {
    throw new Error(
      'VER_B03A_POSTGRES_TEST_URL must target the local ver_b03a_test database',
    );
  }
  return new DataSource({
    type: 'postgres',
    url: databaseUrl,
    entities: [],
    migrations: [],
    synchronize: false,
    migrationsRun: false,
    extra: { max: 1 },
    logging: false,
  });
}

describePostgres(
  'nullable VersionItem branch migration PostgreSQL integration',
  () => {
    let dataSource: DataSource;
    let queryRunner: QueryRunner;

    beforeEach(async () => {
      dataSource = createDataSource();
      await dataSource.initialize();
      queryRunner = dataSource.createQueryRunner();
      await queryRunner.connect();
      await queryRunner.startTransaction();
      await queryRunner.query(`
      CREATE TEMP TABLE "version_item" (
        "id" uuid PRIMARY KEY,
        "branch" varchar(200) NOT NULL
      )
    `);
    });

    afterEach(async () => {
      if (queryRunner?.isTransactionActive) {
        await queryRunner.rollbackTransaction();
      }
      if (queryRunner?.isReleased === false) {
        await queryRunner.release();
      }
      if (dataSource?.isInitialized) {
        await dataSource.destroy();
      }
    });

    it('allows NULL without rewriting existing branches and guards its rollback', async () => {
      const migration = new AllowNullableVersionItemBranch1796155000000();
      await migration.up(queryRunner);
      await queryRunner.query(
        `INSERT INTO "version_item" ("id", "branch") VALUES
        ('00000000-0000-4000-8000-000000000001', 'feature/existing'),
        ('00000000-0000-4000-8000-000000000002', NULL)`,
      );

      const rows = (await queryRunner.query(
        'SELECT "branch" FROM "version_item" ORDER BY "id"',
      )) as Array<{ branch: string | null }>;
      expect(rows).toEqual([{ branch: 'feature/existing' }, { branch: null }]);
      await expect(migration.down(queryRunner)).rejects.toThrow(
        'Cannot restore NOT NULL on version_item.branch',
      );
      await queryRunner.query(
        'DELETE FROM "version_item" WHERE "branch" IS NULL',
      );
      await expect(migration.down(queryRunner)).resolves.toBeUndefined();
    });
  },
);
