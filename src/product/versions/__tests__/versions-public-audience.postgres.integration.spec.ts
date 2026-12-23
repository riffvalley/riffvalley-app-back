import { DataSource, EntitySchema, QueryRunner } from 'typeorm';
import { Version, VersionStatus } from '../entities/version.entity';
import { ChangeType, VersionItem } from '../entities/version-item.entity';
import { Audience } from '../../audience/audience';
import { VersionsService } from '../versions.service';

const databaseUrl = process.env.VER_B02D_POSTGRES_TEST_URL;
const describePostgres = databaseUrl ? describe : describe.skip;
const publicVersionId = '00000000-0000-4000-8000-000000000001';
const publicItemId = '00000000-0000-4000-8000-000000000002';
const internalItemId = '00000000-0000-4000-8000-000000000003';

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
  },
  relations: {
    version: {
      type: 'many-to-one',
      target: () => Version,
      inverseSide: 'items',
      joinColumn: { name: 'versionId' },
      nullable: true,
    },
  },
});

function createDataSource(): DataSource {
  if (!databaseUrl) {
    throw new Error('VER_B02D_POSTGRES_TEST_URL is required');
  }

  const url = new URL(databaseUrl);
  if (
    !['localhost', '127.0.0.1', '::1'].includes(url.hostname) ||
    url.pathname !== '/ver_b02d_test'
  ) {
    throw new Error(
      'VER_B02D_POSTGRES_TEST_URL must target the local ver_b02d_test database',
    );
  }

  return new DataSource({
    type: 'postgres',
    url: databaseUrl,
    entities: [versionSchema, versionItemSchema],
    migrations: [],
    synchronize: false,
    migrationsRun: false,
    extra: { max: 1 },
    logging: false,
  });
}

describePostgres('public Versions audience PostgreSQL integration', () => {
  let dataSource: DataSource;
  let queryRunner: QueryRunner;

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
        "versionId" uuid REFERENCES "version"("id") ON DELETE CASCADE
      );
    `);
    await queryRunner.query(
      `INSERT INTO "version" (
        "id", "version", "releaseDate", "notes", "link", "createdAt",
        "updatedAt", "isActive", "publishedAt", "status"
      ) VALUES ($1, '1.2.3', '2026-12-01', 'Public notes', NULL, NOW(), NOW(), TRUE, NOW(), $2)`,
      [publicVersionId, VersionStatus.EN_PRODUCCION],
    );
    await queryRunner.query(
      `INSERT INTO "version_item" ("id", "type", "description", "audience", "versionId")
       VALUES ($1, $2, 'Public release item', $3, $4),
              ($5, $2, 'Private internal item', $6, $4)`,
      [
        publicItemId,
        ChangeType.FEAT,
        Audience.PUBLIC,
        publicVersionId,
        internalItemId,
        Audience.INTERNAL,
      ],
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

  it('excludes internal rows from both public Version queries with the real TypeORM join', async () => {
    const service = new VersionsService(
      queryRunner.manager.getRepository(Version),
      queryRunner.manager.getRepository(VersionItem),
    );

    await expect(service.findPublic()).resolves.toEqual([
      expect.objectContaining({
        id: publicVersionId,
        items: [
          {
            id: publicItemId,
            type: ChangeType.FEAT,
            description: 'Public release item',
          },
        ],
      }),
    ]);

    const paginated = await service.findProductionPaginated();
    expect(paginated.total).toBe(1);
    expect(paginated.data[0]?.items).toEqual([
      {
        id: publicItemId,
        type: ChangeType.FEAT,
        description: 'Public release item',
      },
    ]);
    expect(JSON.stringify(paginated)).not.toContain('Private internal item');
  });
});
