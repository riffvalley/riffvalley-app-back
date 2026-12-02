import { DataSource, EntitySchema, QueryRunner } from 'typeorm';
import { Audience } from '../../audience/audience';
import { User } from '../../../identity/auth/entities/user.entity';
import { Version, VersionStatus } from '../entities/version.entity';
import {
  ChangeType,
  DevState,
  Priority,
  VersionItem,
} from '../entities/version-item.entity';
import { VersionsService } from '../versions.service';

const databaseUrl = process.env.VER_B03B_POSTGRES_TEST_URL;
const describePostgres = databaseUrl ? describe : describe.skip;
const developmentVersionId = '00000000-0000-4000-8000-000000000001';
const publishedVersionId = '00000000-0000-4000-8000-000000000002';
const publicBacklogId = '00000000-0000-4000-8000-000000000003';
const publicMovingId = '00000000-0000-4000-8000-000000000004';
const internalPublishedId = '00000000-0000-4000-8000-000000000005';
const backUserId = '00000000-0000-4000-8000-000000000006';
const frontUserId = '00000000-0000-4000-8000-000000000007';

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
  relations: {
    items: {
      type: 'one-to-many',
      target: () => VersionItem,
      inverseSide: 'version',
    },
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
      inverseSide: 'items',
      joinColumn: { name: 'versionId' },
      nullable: true,
    },
    backUser: {
      type: 'many-to-one',
      target: () => User,
      joinColumn: { name: 'backUserId' },
      nullable: true,
    },
    frontUser: {
      type: 'many-to-one',
      target: () => User,
      joinColumn: { name: 'frontUserId' },
      nullable: true,
    },
  },
});

function createDataSource(): DataSource {
  if (!databaseUrl) {
    throw new Error('VER_B03B_POSTGRES_TEST_URL is required');
  }
  const url = new URL(databaseUrl);
  if (
    !['localhost', '127.0.0.1', '::1'].includes(url.hostname) ||
    url.pathname !== '/ver_b03b_test'
  ) {
    throw new Error(
      'VER_B03B_POSTGRES_TEST_URL must target the local ver_b03b_test database',
    );
  }
  return new DataSource({
    type: 'postgres',
    url: databaseUrl,
    entities: [userSchema, versionSchema, versionItemSchema],
    migrations: [],
    synchronize: false,
    migrationsRun: false,
    extra: { max: 1 },
    logging: false,
  });
}

describePostgres('VersionItem transitions PostgreSQL integration', () => {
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
      CREATE TEMP TABLE "users" ("id" uuid PRIMARY KEY);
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
        "versionId" uuid REFERENCES "version"("id"),
        "backUserId" uuid REFERENCES "users"("id"),
        "frontUserId" uuid REFERENCES "users"("id")
      );
      CREATE TEMP TABLE "suggestions" (
        "id" uuid PRIMARY KEY,
        "versionItemId" uuid REFERENCES "version_item"("id"),
        "title" text NOT NULL
      );
    `);
    await queryRunner.query(`INSERT INTO "users" ("id") VALUES ($1), ($2)`, [
      backUserId,
      frontUserId,
    ]);
    await queryRunner.query(
      `INSERT INTO "version" (
        "id", "version", "createdAt", "updatedAt", "isActive", "status"
      ) VALUES
        ($1, '1.0.0', NOW(), NOW(), FALSE, $2),
        ($3, '0.9.0', NOW(), NOW(), TRUE, $4)`,
      [
        developmentVersionId,
        VersionStatus.EN_DESARROLLO,
        publishedVersionId,
        VersionStatus.EN_PRODUCCION,
      ],
    );
    await queryRunner.query(
      `INSERT INTO "version_item" (
        "id", "type", "description", "audience", "priority", "branch",
        "state", "versionId", "backUserId", "frontUserId", "scope"
      ) VALUES
        ($1, $2, 'Backlog work', $3, $4, NULL, $5, NULL, $6, $7, 'scope preserved'),
        ($8, $2, 'Move back work', $3, $9, 'feature/keep-branch', $10, $11, $6, $7, 'move scope'),
        ($12, $2, 'Internal released work', $13, $4, NULL, $14, $15, NULL, NULL, NULL)`,
      [
        publicBacklogId,
        ChangeType.FEAT,
        Audience.PUBLIC,
        Priority.HIGH,
        DevState.TODO,
        backUserId,
        frontUserId,
        publicMovingId,
        Priority.SUGGESTION,
        DevState.IN_PROGRESS,
        developmentVersionId,
        internalPublishedId,
        Audience.INTERNAL,
        DevState.IN_PROGRESS,
        publishedVersionId,
      ],
    );
    await queryRunner.query(
      `INSERT INTO "suggestions" ("id", "versionItemId", "title") VALUES
        ('00000000-0000-4000-8000-000000000008', $1, 'First contribution'),
        ('00000000-0000-4000-8000-000000000009', $1, 'Second contribution')`,
      [publicMovingId],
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

  it('assigns a backlog item and its requested state in one persisted row', async () => {
    await service.updateItem(publicBacklogId, {
      version: developmentVersionId,
      state: DevState.IN_PROGRESS,
      branch: 'feature/start-work',
    });

    const rows = await queryRunner.query(
      'SELECT "id", "versionId", "state", "branch" FROM "version_item" WHERE "id" = $1',
      [publicBacklogId],
    );
    expect(rows).toEqual([
      {
        id: publicBacklogId,
        versionId: developmentVersionId,
        state: DevState.IN_PROGRESS,
        branch: 'feature/start-work',
      },
    ]);
    const count = await queryRunner.query(
      'SELECT COUNT(*)::int AS "count" FROM "version_item" WHERE "id" = $1',
      [publicBacklogId],
    );
    expect(count[0]?.count).toBe(1);
  });

  it('returns a public item to backlog while preserving its identity, metadata, assignees, and suggestions', async () => {
    await service.updateItem(publicMovingId, { version: null });

    const rows = await queryRunner.query(
      `SELECT "id", "description", "scope", "priority", "branch", "state",
              "versionId", "backUserId", "frontUserId"
       FROM "version_item" WHERE "id" = $1`,
      [publicMovingId],
    );
    expect(rows).toEqual([
      {
        id: publicMovingId,
        description: 'Move back work',
        scope: 'move scope',
        priority: Priority.SUGGESTION,
        branch: 'feature/keep-branch',
        state: DevState.TODO,
        versionId: null,
        backUserId,
        frontUserId,
      },
    ]);
    const suggestions = await queryRunner.query(
      'SELECT "id", "versionItemId", "title" FROM "suggestions" ORDER BY "id"',
    );
    expect(suggestions).toEqual([
      {
        id: '00000000-0000-4000-8000-000000000008',
        versionItemId: publicMovingId,
        title: 'First contribution',
      },
      {
        id: '00000000-0000-4000-8000-000000000009',
        versionItemId: publicMovingId,
        title: 'Second contribution',
      },
    ]);
  });

  it('lets internal items progress without a version and detach from published versions without resetting implicitly', async () => {
    await service.updateInternalItem(internalPublishedId, {
      state: DevState.DONE,
    });
    await service.updateInternalItem(internalPublishedId, {
      versionId: null,
    });

    const rows = await queryRunner.query(
      'SELECT "id", "audience", "state", "versionId" FROM "version_item" WHERE "id" = $1',
      [internalPublishedId],
    );
    expect(rows).toEqual([
      {
        id: internalPublishedId,
        audience: Audience.INTERNAL,
        state: DevState.DONE,
        versionId: null,
      },
    ]);
  });

  it('rejects mutation of public items in published versions before persistence', async () => {
    await queryRunner.query(
      'UPDATE "version_item" SET "versionId" = $1 WHERE "id" = $2',
      [publishedVersionId, publicMovingId],
    );

    await expect(
      service.updateItem(publicMovingId, { state: DevState.DONE }),
    ).rejects.toThrow(
      'Public items in a production version cannot be changed.',
    );
    const rows = await queryRunner.query(
      'SELECT "versionId", "state" FROM "version_item" WHERE "id" = $1',
      [publicMovingId],
    );
    expect(rows).toEqual([
      { versionId: publishedVersionId, state: DevState.IN_PROGRESS },
    ]);
  });
});
