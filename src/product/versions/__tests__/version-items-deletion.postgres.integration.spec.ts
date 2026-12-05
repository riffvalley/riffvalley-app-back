import { DataSource, EntitySchema, QueryRunner } from 'typeorm';
import { Audience } from '../../audience/audience';
import {
  Suggestion,
  SuggestionStatus,
} from '../../suggestions/entities/suggestion.entity';
import { User } from '../../../identity/auth/entities/user.entity';
import { Version, VersionStatus } from '../entities/version.entity';
import {
  ChangeType,
  DevState,
  Priority,
  VersionItem,
} from '../entities/version-item.entity';
import { VersionsService } from '../versions.service';

const databaseUrl = process.env.VER_B03D_POSTGRES_TEST_URL;
const describePostgres = databaseUrl ? describe : describe.skip;
const developmentVersionId = '00000000-0000-4000-8000-000000000001';
const productionVersionId = '00000000-0000-4000-8000-000000000002';
const publicItemId = '00000000-0000-4000-8000-000000000003';
const internalItemId = '00000000-0000-4000-8000-000000000004';
const publishedPublicItemId = '00000000-0000-4000-8000-000000000005';
const firstSuggestionId = '00000000-0000-4000-8000-000000000006';
const secondSuggestionId = '00000000-0000-4000-8000-000000000007';
const thirdSuggestionId = '00000000-0000-4000-8000-000000000008';
const internalSuggestionId = '00000000-0000-4000-8000-000000000009';

const userSchema = new EntitySchema<User>({
  name: 'User',
  target: User,
  tableName: 'users',
  columns: { id: { type: 'uuid', primary: true } },
});

const versionSchema = new EntitySchema<Version>({
  name: 'Version',
  target: Version,
  tableName: 'version',
  columns: {
    id: { type: 'uuid', primary: true },
    version: { type: 'varchar', length: 50 },
    releaseDate: { type: 'date', nullable: true },
    notes: { type: 'text', nullable: true },
    link: { type: 'varchar', length: 500, nullable: true },
    createdAt: { type: 'timestamptz' },
    updatedAt: { type: 'timestamptz' },
    isActive: { type: 'boolean' },
    publishedAt: { type: 'timestamptz', nullable: true },
    status: { type: 'varchar', length: 30 },
  },
});

const versionItemSchema = new EntitySchema<VersionItem>({
  name: 'VersionItem',
  target: VersionItem,
  tableName: 'version_item',
  columns: {
    id: { type: 'uuid', primary: true },
    type: { type: 'varchar', length: 20 },
    description: { type: 'text' },
    audience: { type: 'varchar', length: 8 },
    internalArea: { type: 'varchar', length: 30, nullable: true },
    scope: { type: 'varchar', length: 100, nullable: true },
    priority: { type: 'varchar', length: 20 },
    branch: { type: 'varchar', length: 200, nullable: true },
    state: { type: 'varchar', length: 20 },
  },
  relations: {
    version: {
      type: 'many-to-one',
      target: () => Version,
      joinColumn: { name: 'versionId' },
      nullable: true,
    },
  },
});

const suggestionSchema = new EntitySchema<Suggestion>({
  name: 'Suggestion',
  target: Suggestion,
  tableName: 'suggestion',
  columns: {
    id: { type: 'uuid', primary: true },
    title: { type: 'varchar', length: 200 },
    description: { type: 'text' },
    audience: { type: 'varchar', length: 8 },
    status: { type: 'varchar', length: 20 },
    rejectionReason: { type: 'text', nullable: true },
    versionItemId: { type: 'uuid', nullable: true },
  },
});

function createDataSource(): DataSource {
  if (!databaseUrl) {
    throw new Error('VER_B03D_POSTGRES_TEST_URL is required');
  }
  const url = new URL(databaseUrl);
  if (
    !['localhost', '127.0.0.1', '::1'].includes(url.hostname) ||
    url.pathname !== '/ver_b03d_test'
  ) {
    throw new Error(
      'VER_B03D_POSTGRES_TEST_URL must target the local ver_b03d_test database',
    );
  }
  return new DataSource({
    type: 'postgres',
    url: databaseUrl,
    entities: [userSchema, versionSchema, versionItemSchema, suggestionSchema],
    migrations: [],
    synchronize: false,
    migrationsRun: false,
    extra: { max: 1 },
    logging: false,
  });
}

describePostgres('VersionItem deletion PostgreSQL integration', () => {
  let dataSource: DataSource;
  let queryRunner: QueryRunner;
  let service: VersionsService;

  beforeEach(async () => {
    dataSource = createDataSource();
    await dataSource.initialize();
    queryRunner = dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    await queryRunner.query(`
      CREATE TEMP TABLE "version" (
        "id" uuid PRIMARY KEY,
        "version" varchar(50) NOT NULL,
        "releaseDate" date,
        "notes" text,
        "link" varchar(500),
        "createdAt" timestamptz NOT NULL,
        "updatedAt" timestamptz NOT NULL,
        "isActive" boolean NOT NULL,
        "publishedAt" timestamptz,
        "status" varchar(30) NOT NULL
      );
      CREATE TEMP TABLE "version_item" (
        "id" uuid PRIMARY KEY,
        "type" varchar(20) NOT NULL,
        "description" text NOT NULL,
        "audience" varchar(8) NOT NULL,
        "internalArea" varchar(30),
        "scope" varchar(100),
        "priority" varchar(20) NOT NULL,
        "branch" varchar(200),
        "state" varchar(20) NOT NULL,
        "versionId" uuid REFERENCES "version"("id") ON DELETE CASCADE
      );
      CREATE TEMP TABLE "suggestion" (
        "id" uuid PRIMARY KEY,
        "title" varchar(200) NOT NULL,
        "description" text NOT NULL,
        "audience" varchar(8) NOT NULL,
        "status" varchar(20) NOT NULL,
        "rejectionReason" text,
        "versionItemId" uuid REFERENCES "version_item"("id") ON DELETE SET NULL
      );
    `);
    await queryRunner.query(
      `INSERT INTO "version" ("id", "version", "createdAt", "updatedAt", "isActive", "status")
       VALUES ($1, '1.0.0', NOW(), NOW(), FALSE, $2),
              ($3, '0.9.0', NOW(), NOW(), TRUE, $4)`,
      [
        developmentVersionId,
        VersionStatus.EN_DESARROLLO,
        productionVersionId,
        VersionStatus.EN_PRODUCCION,
      ],
    );
    await queryRunner.query(
      `INSERT INTO "version_item" (
        "id", "type", "description", "audience", "priority", "branch", "state", "versionId"
       ) VALUES
        ($1, $2, 'Public work', $3, $4, NULL, $5, $6),
        ($7, $2, 'Internal work', $8, $4, NULL, $5, $9),
        ($10, $2, 'Published public work', $3, $4, 'release/0.9', $11, $9)`,
      [
        publicItemId,
        ChangeType.FEAT,
        Audience.PUBLIC,
        Priority.MEDIUM,
        DevState.TODO,
        developmentVersionId,
        internalItemId,
        Audience.INTERNAL,
        productionVersionId,
        publishedPublicItemId,
        DevState.DONE,
      ],
    );
    await queryRunner.query(
      `INSERT INTO "suggestion" (
        "id", "title", "description", "audience", "status", "rejectionReason", "versionItemId"
       ) VALUES
        ($1, 'First title', 'First original content', $2, $3, NULL, $4),
        ($5, 'Second title', 'Second original content', $2, $6, 'Keep this reason', $4),
        ($7, 'Third title', 'Third original content', $2, $3, NULL, $4),
        ($8, 'Internal title', 'Internal original content', $9, $6, 'Preserve too', $10)`,
      [
        firstSuggestionId,
        Audience.PUBLIC,
        SuggestionStatus.IN_PROGRESS,
        publicItemId,
        secondSuggestionId,
        SuggestionStatus.REJECTED,
        thirdSuggestionId,
        internalSuggestionId,
        Audience.INTERNAL,
        internalItemId,
      ],
    );
    await queryRunner.query(
      `UPDATE "suggestion" SET "status" = $1 WHERE "id" = $2`,
      [SuggestionStatus.DONE, firstSuggestionId],
    );
    service = new VersionsService(
      queryRunner.manager.getRepository(Version),
      queryRunner.manager.getRepository(VersionItem),
    );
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

  it('deletes an unpublished public item and resets every linked suggestion while preserving content', async () => {
    await service.removeItem(publicItemId);

    const item = await queryRunner.query(
      'SELECT "id" FROM "version_item" WHERE "id" = $1',
      [publicItemId],
    );
    const suggestions = await queryRunner.query(
      `SELECT "id", "title", "description", "audience", "status", "rejectionReason", "versionItemId"
       FROM "suggestion" WHERE "versionItemId" IS NULL AND "id" = ANY($1::uuid[]) ORDER BY "id"`,
      [[firstSuggestionId, secondSuggestionId, thirdSuggestionId]],
    );

    expect(item).toEqual([]);
    expect(suggestions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: firstSuggestionId,
          title: 'First title',
          description: 'First original content',
          audience: Audience.PUBLIC,
          status: SuggestionStatus.IN_PROGRESS,
          rejectionReason: null,
          versionItemId: null,
        }),
        expect.objectContaining({
          id: secondSuggestionId,
          title: 'Second title',
          description: 'Second original content',
          audience: Audience.PUBLIC,
          status: SuggestionStatus.IN_PROGRESS,
          rejectionReason: 'Keep this reason',
          versionItemId: null,
        }),
        expect.objectContaining({
          id: thirdSuggestionId,
          title: 'Third title',
          description: 'Third original content',
          audience: Audience.PUBLIC,
          status: SuggestionStatus.IN_PROGRESS,
          rejectionReason: null,
          versionItemId: null,
        }),
      ]),
    );
  });

  it('deletes an internal item from a published version and resets its linked suggestion', async () => {
    await service.removeInternalItem(internalItemId);

    const rows = await queryRunner.query(
      'SELECT "id" FROM "version_item" WHERE "id" = $1',
      [internalItemId],
    );
    const suggestions = await queryRunner.query(
      `SELECT "audience", "status", "rejectionReason", "versionItemId"
       FROM "suggestion" WHERE "id" = $1`,
      [internalSuggestionId],
    );

    expect(rows).toEqual([]);
    expect(suggestions).toEqual([
      {
        audience: Audience.INTERNAL,
        status: SuggestionStatus.IN_PROGRESS,
        rejectionReason: 'Preserve too',
        versionItemId: null,
      },
    ]);
  });

  it('rejects deleting a public item in a published version without changing its suggestions', async () => {
    await expect(service.removeItem(publishedPublicItemId)).rejects.toThrow(
      'Public items in a production version cannot be changed.',
    );

    const rows = await queryRunner.query(
      'SELECT "id" FROM "version_item" WHERE "id" = $1',
      [publishedPublicItemId],
    );
    expect(rows).toHaveLength(1);
  });

  it('rolls back suggestion changes if deleting the item fails', async () => {
    await queryRunner.query(`
      CREATE FUNCTION pg_temp.fail_version_item_delete() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'forced item delete failure';
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER fail_version_item_delete
      BEFORE DELETE ON "version_item"
      FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_version_item_delete();
    `);

    await expect(service.removeItem(publicItemId)).rejects.toThrow(
      'forced item delete failure',
    );

    const itemRows = await queryRunner.query(
      'SELECT "id" FROM "version_item" WHERE "id" = $1',
      [publicItemId],
    );
    const suggestionRows = await queryRunner.query(
      `SELECT "id", "status", "versionItemId" FROM "suggestion"
       WHERE "id" = ANY($1::uuid[]) ORDER BY "id"`,
      [[firstSuggestionId, secondSuggestionId, thirdSuggestionId]],
    );

    expect(itemRows).toHaveLength(1);
    expect(suggestionRows).toHaveLength(3);
    expect(
      suggestionRows.every((row) => row.versionItemId === publicItemId),
    ).toBe(true);
    expect(suggestionRows.map((row) => row.status).sort()).toEqual(
      [
        SuggestionStatus.DONE,
        SuggestionStatus.IN_PROGRESS,
        SuggestionStatus.REJECTED,
      ].sort(),
    );
  });
});
