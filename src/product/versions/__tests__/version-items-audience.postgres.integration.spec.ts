import { DataSource, EntitySchema, QueryRunner } from 'typeorm';
import { Audience } from '../../audience/audience';
import { InternalArea } from '../../audience/internal-area';
import { User } from '../../../identity/auth/entities/user.entity';
import { Version, VersionStatus } from '../entities/version.entity';
import {
  ChangeType,
  DevState,
  Priority,
  VersionItem,
} from '../entities/version-item.entity';
import { VersionsService } from '../versions.service';
import { InternalItemBoardState } from '../dto/internal-version-items-query.dto';

const databaseUrl = process.env.VER_B03A_POSTGRES_TEST_URL;
const describePostgres = databaseUrl ? describe : describe.skip;
const versionId = '00000000-0000-4000-8000-000000000001';
const publicBacklogId = '00000000-0000-4000-8000-000000000002';
const internalBacklogId = '00000000-0000-4000-8000-000000000003';
const publicVersionItemId = '00000000-0000-4000-8000-000000000004';
const internalVersionItemId = '00000000-0000-4000-8000-000000000005';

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
      eager: true,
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
    entities: [userSchema, versionSchema, versionItemSchema],
    migrations: [],
    synchronize: false,
    migrationsRun: false,
    extra: { max: 1 },
    logging: false,
  });
}

describePostgres('VersionItem audience queries PostgreSQL integration', () => {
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
    `);
    await queryRunner.query(
      `INSERT INTO "version" (
        "id", "version", "createdAt", "updatedAt", "isActive", "status"
      ) VALUES ($1, '1.0.0', NOW(), NOW(), TRUE, $2)`,
      [versionId, VersionStatus.EN_PRODUCCION],
    );
    await queryRunner.query(
      `INSERT INTO "version_item" (
        "id", "type", "description", "audience", "internalArea", "priority",
        "branch", "state", "versionId"
      ) VALUES
        ($1, $2, 'Public backlog', $3, NULL, $4, NULL, $5, NULL),
        ($6, $2, 'Internal backlog', $7, $8, $9, NULL, $5, NULL),
        ($10, $2, 'Public released item', $3, NULL, $4, 'release/public', $11, $12),
        ($13, $2, 'Internal released item', $7, $8, $9, NULL, $14, $12)`,
      [
        publicBacklogId,
        ChangeType.FEAT,
        Audience.PUBLIC,
        Priority.MEDIUM,
        DevState.TODO,
        internalBacklogId,
        Audience.INTERNAL,
        InternalArea.WIKI,
        Priority.HIGH,
        publicVersionItemId,
        DevState.DONE,
        versionId,
        internalVersionItemId,
        DevState.DONE,
      ],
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

  it('keeps the public backlog and released-item reads separate from internal work', async () => {
    const backlog = await service.listIndependentItems();
    const versionItems = await service.listItems(versionId);
    const devStatus = await service.findDevStatus();

    expect(backlog.map((item) => item.id)).toEqual([publicBacklogId]);
    expect(versionItems.map((item) => item.id)).toEqual([publicVersionItemId]);
    expect(devStatus.version).toBeNull();
    expect(devStatus.backlog.map((item) => item.id)).toEqual([publicBacklogId]);
  });

  it('queries the internal board independently and maps its board states', async () => {
    const allInternal = await service.listInternalItems({});
    const pending = await service.listInternalItems({
      state: InternalItemBoardState.PENDING,
    });
    const completed = await service.listInternalItems({
      state: InternalItemBoardState.COMPLETED,
    });

    expect(allInternal.map((item) => item.id).sort()).toEqual(
      [internalBacklogId, internalVersionItemId].sort(),
    );
    expect(pending.map((item) => item.id)).toEqual([internalBacklogId]);
    expect(completed.map((item) => item.id)).toEqual([internalVersionItemId]);
    expect(
      allInternal.find((item) => item.id === internalVersionItemId)?.version,
    ).toMatchObject({ status: VersionStatus.EN_PRODUCCION });
  });
});
