import { BadRequestException, ConflictException } from '@nestjs/common';
import { DataSource, EntitySchema, QueryRunner } from 'typeorm';
import { User } from '../../../identity/auth/entities/user.entity';
import { Audience } from '../../audience/audience';
import { InternalArea } from '../../audience/internal-area';
import {
  Suggestion,
  SuggestionStatus,
} from '../../suggestions/entities/suggestion.entity';
import { Version, VersionStatus } from '../entities/version.entity';
import {
  ChangeType,
  DevState,
  Priority,
  VersionItem,
} from '../entities/version-item.entity';
import { CreateInternalVersionItemDto } from '../dto/create-internal-version-item.dto';
import { CreateVersionItemFromSuggestionDto } from '../dto/create-version-item-from-suggestion.dto';
import { VersionsService } from '../versions.service';

const databaseUrl = process.env.VER_B04A_POSTGRES_TEST_URL;
const describePostgres = databaseUrl ? describe : describe.skip;
const developmentVersionId = '00000000-0000-4000-8000-000000000001';
const productionVersionId = '00000000-0000-4000-8000-000000000002';
const publicSuggestionId = '00000000-0000-4000-8000-000000000003';
const internalSuggestionId = '00000000-0000-4000-8000-000000000004';
const linkedSuggestionId = '00000000-0000-4000-8000-000000000005';
const existingItemId = '00000000-0000-4000-8000-000000000006';
const versionedInternalSuggestionId = '00000000-0000-4000-8000-000000000007';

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
    id: { type: 'uuid', primary: true, generated: 'uuid' },
    version: { type: 'varchar', length: 50 },
    status: { type: 'varchar', length: 30 },
  },
});

const versionItemSchema = new EntitySchema<VersionItem>({
  name: 'VersionItem',
  target: VersionItem,
  tableName: 'version_item',
  columns: {
    id: { type: 'uuid', primary: true, generated: 'uuid' },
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
    audience: { type: 'varchar', length: 8 },
    status: { type: 'varchar', length: 20 },
    versionItemId: { type: 'uuid', nullable: true },
  },
});

function createDataSource(): DataSource {
  if (!databaseUrl) {
    throw new Error('VER_B04A_POSTGRES_TEST_URL is required');
  }
  const url = new URL(databaseUrl);
  if (
    !['localhost', '127.0.0.1', '::1'].includes(url.hostname) ||
    url.pathname !== '/ver_b04a_test'
  ) {
    throw new Error(
      'VER_B04A_POSTGRES_TEST_URL must target the local ver_b04a_test database',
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

describePostgres(
  'create VersionItem from Suggestion PostgreSQL integration',
  () => {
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
        "status" varchar(30) NOT NULL
      );
      CREATE TEMP TABLE "version_item" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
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
        "audience" varchar(8) NOT NULL,
        "status" varchar(20) NOT NULL,
        "versionItemId" uuid REFERENCES "version_item"("id") ON DELETE SET NULL
      );
    `);
      await queryRunner.query(
        `INSERT INTO "version" ("id", "version", "status") VALUES ($1, '2.0.0', $2), ($3, '1.0.0', $4)`,
        [
          developmentVersionId,
          VersionStatus.EN_DESARROLLO,
          productionVersionId,
          VersionStatus.EN_PRODUCCION,
        ],
      );
      await queryRunner.query(
        `INSERT INTO "version_item" ("id", "type", "description", "audience", "priority", "branch", "state") VALUES ($1, $2, 'Existing public item', $3, $4, NULL, $5)`,
        [
          existingItemId,
          ChangeType.FIX,
          Audience.PUBLIC,
          Priority.MEDIUM,
          DevState.TODO,
        ],
      );
      await queryRunner.query(
        `INSERT INTO "suggestion" ("id", "audience", "status", "versionItemId") VALUES ($1, $2, $3, NULL), ($4, $5, $3, NULL), ($6, $2, $3, $7), ($8, $5, $3, NULL)`,
        [
          publicSuggestionId,
          Audience.PUBLIC,
          SuggestionStatus.IN_PROGRESS,
          internalSuggestionId,
          Audience.INTERNAL,
          linkedSuggestionId,
          existingItemId,
          versionedInternalSuggestionId,
        ],
      );
      const repositoryManager = queryRunner.manager;
      service = new VersionsService(
        repositoryManager.getRepository(Version),
        repositoryManager.getRepository(VersionItem),
      );
    });

    afterEach(async () => {
      if (queryRunner?.isTransactionActive) {
        await queryRunner.rollbackTransaction();
      }
      if (queryRunner?.isReleased === false) await queryRunner.release();
      if (dataSource?.isInitialized) await dataSource.destroy();
    });

    it('creates a public backlog item and links without resolving the report', async () => {
      const item = await service.createPublicItemFromSuggestion(
        publicSuggestionId,
        publicItemDto(),
      );

      expect(item.audience).toBe(Audience.PUBLIC);
      expect(item.version).toBeNull();
      expect(item.state).toBe(DevState.TODO);
      expect(
        await queryRunner.query(
          `SELECT "versionItemId", "status" FROM "suggestion" WHERE "id" = $1`,
          [publicSuggestionId],
        ),
      ).toEqual([
        {
          versionItemId: item.id,
          status: SuggestionStatus.IN_PROGRESS,
        },
      ]);
    });

    it('creates a public item in the development version', async () => {
      const item = await service.createPublicItemFromSuggestion(
        publicSuggestionId,
        { ...publicItemDto(), versionId: developmentVersionId },
      );

      expect(item.version?.id).toBe(developmentVersionId);
      expect(item.audience).toBe(Audience.PUBLIC);
    });

    it('creates an internal item with an optional version', async () => {
      const dto: CreateInternalVersionItemDto = {
        type: ChangeType.FEAT,
        description: 'Internal work',
        internalArea: InternalArea.EDITORIAL,
      };

      const backlogItem = await service.createInternalItemFromSuggestion(
        internalSuggestionId,
        dto,
      );
      expect(backlogItem.audience).toBe(Audience.INTERNAL);
      expect(backlogItem.version).toBeNull();

      const versionedItem = await service.createInternalItemFromSuggestion(
        versionedInternalSuggestionId,
        { ...dto, versionId: productionVersionId },
      );
      expect(versionedItem.version?.id).toBe(productionVersionId);
    });

    it('rejects audience mismatch and attempts to replace an existing link', async () => {
      await expect(
        service.createPublicItemFromSuggestion(
          internalSuggestionId,
          publicItemDto(),
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createPublicItemFromSuggestion(
          linkedSuggestionId,
          publicItemDto(),
        ),
      ).rejects.toThrow(ConflictException);

      const [{ count }] = await queryRunner.query(
        `SELECT COUNT(*)::text AS count FROM "version_item"`,
      );
      expect(count).toBe('1');
    });

    it('rolls back item creation when linking the report fails', async () => {
      await queryRunner.query(`
      CREATE FUNCTION reject_suggestion_link() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'injected suggestion link failure';
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER reject_suggestion_link BEFORE UPDATE ON "suggestion"
      FOR EACH ROW EXECUTE FUNCTION reject_suggestion_link();
    `);

      await expect(
        service.createPublicItemFromSuggestion(
          publicSuggestionId,
          publicItemDto(),
        ),
      ).rejects.toThrow('injected suggestion link failure');

      const [{ count }] = await queryRunner.query(
        `SELECT COUNT(*)::text AS count FROM "version_item"`,
      );
      const [suggestion] = await queryRunner.query(
        `SELECT "versionItemId" FROM "suggestion" WHERE "id" = $1`,
        [publicSuggestionId],
      );
      expect(count).toBe('1');
      expect(suggestion.versionItemId).toBeNull();
    });
  },
);

function publicItemDto(): CreateVersionItemFromSuggestionDto {
  return {
    type: ChangeType.FEAT,
    description: 'Public work',
    priority: Priority.HIGH,
  };
}
