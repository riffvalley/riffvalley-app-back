import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';
import { Top } from '../../editorial/tops/entities/top.entity';
import { CreateTops1797224206234 } from '../1797224206234-CreateTops';
import { AddTopEditionYear1797300000000 } from '../1797300000000-AddTopEditionYear';

const integrationUrl = process.env.TOPS_B02_PG_INTEGRATION_TEST_URL;
const describePostgres = integrationUrl ? describe : describe.skip;

function validatedConnectionUrl(): string {
  if (!integrationUrl) {
    throw new Error('TOPS_B02_PG_INTEGRATION_TEST_URL is required');
  }

  const url = new URL(integrationUrl);
  if (
    process.env.STAGE === 'prod' ||
    !['127.0.0.1', 'localhost', '::1'].includes(url.hostname) ||
    url.pathname !== '/tops_b02_test' ||
    !url.username ||
    !url.password
  ) {
    throw new Error(
      'TOPS_B02_PG_INTEGRATION_TEST_URL must target the local tops_b02_test database with credentials.',
    );
  }

  return integrationUrl;
}

function requiredQueryRunner(
  queryRunner: QueryRunner | undefined,
): QueryRunner {
  if (!queryRunner) throw new Error('PostgreSQL query runner is unavailable');
  return queryRunner;
}

function requiredDataSource(dataSource: DataSource | undefined): DataSource {
  if (!dataSource) throw new Error('PostgreSQL data source is unavailable');
  return dataSource;
}

describePostgres('Create Tops PostgreSQL migration integration', () => {
  let adminDataSource: DataSource | undefined;
  let dataSource: DataSource | undefined;
  let queryRunner: QueryRunner | undefined;
  let schemaName: string | undefined;

  beforeAll(async () => {
    const url = validatedConnectionUrl();
    const baseOptions = {
      type: 'postgres' as const,
      url,
      synchronize: false,
      migrationsRun: false,
      logging: false,
    };

    adminDataSource = new DataSource(baseOptions);
    await adminDataSource.initialize();
    await adminDataSource.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');

    schemaName = `tops_b02_${randomUUID().replaceAll('-', '')}`;
    await adminDataSource.query(`CREATE SCHEMA "${schemaName}"`);

    dataSource = new DataSource({
      ...baseOptions,
      entities: ['src/**/*.entity.ts'],
      extra: { options: `-c search_path=${schemaName},public` },
    });
    await dataSource.initialize();

    queryRunner = dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.query(
      'CREATE TABLE "disc" ("id" uuid NOT NULL, CONSTRAINT "PK_test_disc" PRIMARY KEY ("id"))',
    );
    await new CreateTops1797224206234().up(queryRunner);

    const runner = requiredQueryRunner(queryRunner);
    const legacyDiscId = randomUUID();
    await runner.query('INSERT INTO "disc" ("id") VALUES ($1)', [legacyDiscId]);
    await runner.query(
      'INSERT INTO "tops" ("title", "discId", "date") VALUES ($1, $2, $3)',
      ['Legacy annual record', legacyDiscId, '2025-03-08'],
    );

    const migratedColumns = (await runner.query(
      `SELECT column_name, data_type, is_nullable, character_maximum_length
       FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = 'tops'
       ORDER BY ordinal_position`,
      [schemaName],
    )) as Array<{
      column_name: string;
      data_type: string;
      is_nullable: 'YES' | 'NO';
      character_maximum_length: number | null;
    }>;
    expect(migratedColumns).toEqual([
      {
        column_name: 'id',
        data_type: 'uuid',
        is_nullable: 'NO',
        character_maximum_length: null,
      },
      {
        column_name: 'title',
        data_type: 'text',
        is_nullable: 'NO',
        character_maximum_length: null,
      },
      {
        column_name: 'discId',
        data_type: 'uuid',
        is_nullable: 'NO',
        character_maximum_length: null,
      },
      {
        column_name: 'articleUrl',
        data_type: 'character varying',
        is_nullable: 'YES',
        character_maximum_length: 500,
      },
      {
        column_name: 'date',
        data_type: 'date',
        is_nullable: 'NO',
        character_maximum_length: null,
      },
      {
        column_name: 'instagramUrl',
        data_type: 'character varying',
        is_nullable: 'YES',
        character_maximum_length: 500,
      },
      {
        column_name: 'coverKey',
        data_type: 'character varying',
        is_nullable: 'YES',
        character_maximum_length: 1024,
      },
      {
        column_name: 'isPublished',
        data_type: 'boolean',
        is_nullable: 'NO',
        character_maximum_length: null,
      },
      {
        column_name: 'createdAt',
        data_type: 'timestamp with time zone',
        is_nullable: 'NO',
        character_maximum_length: null,
      },
      {
        column_name: 'updatedAt',
        data_type: 'timestamp with time zone',
        is_nullable: 'NO',
        character_maximum_length: null,
      },
    ]);

    await new AddTopEditionYear1797300000000().up(runner);
    const backfilledYear = (await runner.query(
      'SELECT "editionYear" FROM "tops" WHERE "title" = $1',
      ['Legacy annual record'],
    )) as Array<{ editionYear: number }>;
    expect(backfilledYear).toEqual([{ editionYear: 2025 }]);

    const defaults = (await runner.query(
      `SELECT column_name, column_default
       FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = 'tops'
         AND column_name IN ('id', 'isPublished')
       ORDER BY column_name`,
      [schemaName],
    )) as Array<{ column_name: string; column_default: string | null }>;
    expect(defaults).toEqual([
      { column_name: 'id', column_default: 'uuid_generate_v4()' },
      { column_name: 'isPublished', column_default: 'false' },
    ]);

    const foreignKeyRules = (await runner.query(
      `SELECT delete_rule, update_rule
       FROM information_schema.referential_constraints
       WHERE constraint_schema = $1 AND constraint_name = 'FK_tops_disc'`,
      [schemaName],
    )) as Array<{ delete_rule: string; update_rule: string }>;
    expect(foreignKeyRules).toEqual([
      { delete_rule: 'NO ACTION', update_rule: 'NO ACTION' },
    ]);
  });

  afterAll(async () => {
    if (queryRunner?.isReleased === false) await queryRunner.release();
    if (dataSource?.isInitialized) await dataSource.destroy();
    if (adminDataSource?.isInitialized) {
      if (schemaName) {
        await adminDataSource.query(
          `DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`,
        );
      }
      await adminDataSource.destroy();
    }
  });

  it('persists calendar dates and defaults, enforces the Disc FK, and rolls back/reapplies safely', async () => {
    const runner = requiredQueryRunner(queryRunner);
    const migration = new CreateTops1797224206234();
    const discId = randomUUID();

    await runner.query('INSERT INTO "disc" ("id") VALUES ($1)', [discId]);

    const repository = requiredDataSource(dataSource).getRepository(Top);
    const savedTop = await repository.save(
      repository.create({
        title: 'Annual record',
        discId,
        date: '2026-03-08',
        editionYear: 2026,
      }),
    );

    expect(savedTop.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(savedTop.date).toBe('2026-03-08');
    expect(savedTop.isPublished).toBe(false);

    const hydratedTop = await repository.findOneBy({ id: savedTop.id });
    expect(hydratedTop).toMatchObject({
      date: '2026-03-08',
      editionYear: 2026,
      isPublished: false,
    });

    const topRows = (await runner.query(
      `SELECT "id", "title", "discId", "editionYear",
         to_char("date", 'YYYY-MM-DD') AS "date",
         "articleUrl", "instagramUrl", "coverKey", "isPublished"
       FROM "tops" WHERE "id" = $1`,
      [savedTop.id],
    )) as Array<{
      id: string;
      title: string;
      discId: string;
      editionYear: number;
      date: string;
      articleUrl: string | null;
      instagramUrl: string | null;
      coverKey: string | null;
      isPublished: boolean;
    }>;

    expect(topRows).toEqual([
      {
        id: savedTop.id,
        title: 'Annual record',
        discId,
        editionYear: 2026,
        date: '2026-03-08',
        articleUrl: null,
        instagramUrl: null,
        coverKey: null,
        isPublished: false,
      },
    ]);

    await expect(
      runner.query(
        `INSERT INTO "tops" ("id", "title", "discId", "date", "editionYear")
         VALUES ($1, $2, $3, $4, $5)`,
        [randomUUID(), 'Missing disc', randomUUID(), '2026-03-08', 2026],
      ),
    ).rejects.toMatchObject({ code: '23503' });

    await expect(
      runner.query('DELETE FROM "disc" WHERE "id" = $1', [discId]),
    ).rejects.toMatchObject({ code: '23503' });

    await runner.query('DELETE FROM "tops" WHERE "id" = $1', [savedTop.id]);
    const survivingDiscs = (await runner.query(
      'SELECT "id" FROM "disc" WHERE "id" = $1',
      [discId],
    )) as Array<{ id: string }>;
    expect(survivingDiscs).toEqual([{ id: discId }]);

    await new AddTopEditionYear1797300000000().down(runner);
    await migration.down(runner);
    const afterRollback = (await runner.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = $1 AND table_name = 'tops'`,
      [schemaName],
    )) as Array<{ table_name: string }>;
    expect(afterRollback).toHaveLength(0);

    const preservedDiscs = (await runner.query(
      'SELECT "id" FROM "disc" WHERE "id" = $1',
      [discId],
    )) as Array<{ id: string }>;
    expect(preservedDiscs).toEqual([{ id: discId }]);

    await migration.up(runner);
    await new AddTopEditionYear1797300000000().up(runner);
    const afterReapply = (await runner.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = $1 AND table_name = 'tops'`,
      [schemaName],
    )) as Array<{ table_name: string }>;
    expect(afterReapply).toEqual([{ table_name: 'tops' }]);
  });
});
