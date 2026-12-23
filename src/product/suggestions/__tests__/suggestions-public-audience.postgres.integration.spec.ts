import { DataSource, EntitySchema, QueryRunner } from 'typeorm';
import { User } from '../../../identity/auth/entities/user.entity';
import { Audience } from '../../audience/audience';
import { InternalArea } from '../../audience/internal-area';
import { Suggestion } from '../entities/suggestion.entity';
import {
  ChangeType,
  VersionItem,
} from '../../versions/entities/version-item.entity';
import { SuggestionsService } from '../suggestions.service';

const databaseUrl = process.env.VER_B02E_POSTGRES_TEST_URL;
const describePostgres = databaseUrl ? describe : describe.skip;
const ownerId = '00000000-0000-4000-8000-000000000001';
const otherUserId = '00000000-0000-4000-8000-000000000002';
const publicItemId = '00000000-0000-4000-8000-000000000003';
const internalItemId = '00000000-0000-4000-8000-000000000004';
const publicReportId = '00000000-0000-4000-8000-000000000005';
const secondPublicReportId = '00000000-0000-4000-8000-000000000006';
const crossAudienceReportId = '00000000-0000-4000-8000-000000000007';
const internalReportId = '00000000-0000-4000-8000-000000000008';
const otherUserReportId = '00000000-0000-4000-8000-000000000009';
const otherUserInternalReportId = '00000000-0000-4000-8000-000000000010';

const userSchema = new EntitySchema<User>({
  name: 'User',
  target: User,
  tableName: 'users',
  columns: {
    id: { type: 'uuid', primary: true },
    username: { type: 'varchar', length: 60 },
    image: { type: 'varchar', nullable: true },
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
    internalArea: { type: 'varchar', length: 32, nullable: true },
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
    internalArea: { type: 'varchar', length: 32, nullable: true },
    type: { type: 'varchar', length: 20 },
    category: { type: 'varchar', length: 20, nullable: true },
    status: { type: 'varchar', length: 20 },
    priority: { type: 'varchar', length: 20 },
    isRead: { type: 'boolean' },
    rejectionReason: { type: 'text', nullable: true },
    userId: { type: 'uuid', nullable: true },
    versionItemId: { type: 'uuid', nullable: true },
    createdAt: { type: 'timestamptz' },
    updatedAt: { type: 'timestamptz' },
  },
  relations: {
    user: {
      type: 'many-to-one',
      target: () => User,
      joinColumn: { name: 'userId' },
      nullable: true,
      eager: true,
    },
    versionItem: {
      type: 'many-to-one',
      target: () => VersionItem,
      joinColumn: { name: 'versionItemId' },
      nullable: true,
    },
  },
});

function createDataSource(): DataSource {
  if (!databaseUrl) {
    throw new Error('VER_B02E_POSTGRES_TEST_URL is required');
  }

  const url = new URL(databaseUrl);
  if (
    !['localhost', '127.0.0.1', '::1'].includes(url.hostname) ||
    url.pathname !== '/ver_b02e_test'
  ) {
    throw new Error(
      'VER_B02E_POSTGRES_TEST_URL must target the local ver_b02e_test database',
    );
  }

  return new DataSource({
    type: 'postgres',
    url: databaseUrl,
    entities: [userSchema, versionItemSchema, suggestionSchema],
    migrations: [],
    synchronize: false,
    migrationsRun: false,
    extra: { max: 1 },
    logging: false,
  });
}

describePostgres('Suggestions audience PostgreSQL integration', () => {
  let dataSource: DataSource;
  let queryRunner: QueryRunner;

  beforeEach(async () => {
    dataSource = createDataSource();
    await dataSource.initialize();
    queryRunner = dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    await queryRunner.query(`
      CREATE TEMP TABLE "users" (
        "id" uuid PRIMARY KEY,
        "username" varchar(60) NOT NULL,
        "image" varchar(500)
      );
      CREATE TEMP TABLE "version_item" (
        "id" uuid PRIMARY KEY,
        "type" varchar(20) NOT NULL,
        "description" text NOT NULL,
        "audience" varchar(8) NOT NULL,
        "internalArea" varchar(32)
      );
      CREATE TEMP TABLE "suggestion" (
        "id" uuid PRIMARY KEY,
        "title" varchar(200) NOT NULL,
        "description" text NOT NULL,
        "audience" varchar(8) NOT NULL,
        "internalArea" varchar(32),
        "type" varchar(20) NOT NULL,
        "category" varchar(20),
        "status" varchar(20) NOT NULL,
        "priority" varchar(20) NOT NULL,
        "isRead" boolean NOT NULL,
        "rejectionReason" text,
        "userId" uuid REFERENCES "users"("id"),
        "versionItemId" uuid REFERENCES "version_item"("id"),
        "createdAt" timestamptz NOT NULL,
        "updatedAt" timestamptz NOT NULL
      );
    `);
    await queryRunner.query(
      'INSERT INTO "users" ("id", "username", "image") VALUES ($1, $2, $3), ($4, $5, $6)',
      [ownerId, 'owner', null, otherUserId, 'other-user', null],
    );
    await queryRunner.query(
      'INSERT INTO "version_item" ("id", "type", "description", "audience", "internalArea") VALUES ($1, $2, $3, $4, NULL), ($5, $2, $6, $7, $8)',
      [
        publicItemId,
        ChangeType.FEAT,
        'Public item content',
        Audience.PUBLIC,
        internalItemId,
        'Private internal item content',
        Audience.INTERNAL,
        InternalArea.WIKI,
      ],
    );
    await queryRunner.query(
      `INSERT INTO "suggestion" (
        "id", "title", "description", "audience", "internalArea", "type",
        "category", "status", "priority", "isRead", "rejectionReason",
        "userId", "versionItemId", "createdAt", "updatedAt"
      ) VALUES
        ($1, 'Public report', 'Public report content', 'public', NULL, 'bug', 'events', 'done', 'medium', TRUE, NULL, $5, $6, NOW() - INTERVAL '4 minutes', NOW()),
        ($2, 'Second public report', 'Second public content', 'public', NULL, 'suggestion', NULL, 'in_progress', 'low', FALSE, NULL, $5, $6, NOW() - INTERVAL '3 minutes', NOW()),
        ($3, 'Cross audience relation fixture', 'Public report with invalid internal link', 'public', NULL, 'suggestion', 'other', 'done', 'medium', FALSE, NULL, $5, $7, NOW() - INTERVAL '2 minutes', NOW()),
        ($4, 'Private internal report', 'Confidential report payload', 'internal', 'wiki', 'bug', NULL, 'rejected', 'high', FALSE, 'Confidential rejection', $5, $7, NOW() - INTERVAL '1 minute', NOW()),
        ($8, 'Other user report', 'Other user content', 'public', NULL, 'bug', 'home', 'in_progress', 'medium', FALSE, NULL, $9, $6, NOW(), NOW()),
        ($10, 'Other user private report', 'Other user private content', 'internal', 'wiki', 'bug', NULL, 'in_progress', 'high', FALSE, NULL, $9, $7, NOW(), NOW())`,
      [
        publicReportId,
        secondPublicReportId,
        crossAudienceReportId,
        internalReportId,
        ownerId,
        publicItemId,
        internalItemId,
        otherUserReportId,
        otherUserId,
        otherUserInternalReportId,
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

  it('returns only own public reports, public counts, and sanitized relations at runtime', async () => {
    const service = new SuggestionsService(
      queryRunner.manager.getRepository(Suggestion),
      queryRunner.manager.getRepository(VersionItem),
    );
    const owner = Object.assign(new User(), { id: ownerId });

    const result = await service.findByUser(owner, {});
    const payload = JSON.stringify(result);

    expect(result.data.map((suggestion) => suggestion.id)).toEqual([
      crossAudienceReportId,
      secondPublicReportId,
      publicReportId,
    ]);
    expect(result.data.map((suggestion) => suggestion.versionItemId)).toEqual([
      null,
      publicItemId,
      publicItemId,
    ]);
    expect(result.counts).toEqual({ in_progress: 1, done: 2, rejected: 0 });
    expect(payload).not.toContain('Private internal report');
    expect(payload).not.toContain('Confidential report payload');
    expect(payload).not.toContain('Confidential rejection');
    expect(payload).not.toContain('Private internal item content');
    expect(payload).not.toContain('internalArea');
    expect(
      result.data.every(
        (suggestion) =>
          !('audience' in suggestion) && !('internalArea' in suggestion),
      ),
    ).toBe(true);
    expect(
      result.data.every(
        (suggestion) =>
          !suggestion.versionItem ||
          (!('audience' in suggestion.versionItem) &&
            !('internalArea' in suggestion.versionItem)),
      ),
    ).toBe(true);
    expect(payload).not.toContain('Other user report');
    expect(payload).not.toContain('other-user');
  });

  it('isolates internal own and global queries, filters, counts, and runtime projections', async () => {
    const service = new SuggestionsService(
      queryRunner.manager.getRepository(Suggestion),
      queryRunner.manager.getRepository(VersionItem),
    );
    const owner = Object.assign(new User(), { id: ownerId });

    const ownResult = await service.findInternalByUser(owner, {
      internalArea: InternalArea.WIKI,
    });
    expect(ownResult.data.map((suggestion) => suggestion.id)).toEqual([
      internalReportId,
    ]);
    expect(ownResult.counts).toEqual({ in_progress: 0, done: 0, rejected: 1 });
    expect(JSON.stringify(ownResult)).not.toContain(
      'Other user private report',
    );
    expect(JSON.stringify(ownResult)).not.toContain('Confidential rejection');
    expect(JSON.stringify(ownResult)).not.toContain(
      'Private internal item content',
    );
    expect(ownResult.data[0]).not.toHaveProperty('versionItem');
    expect(ownResult.data[0]).not.toHaveProperty('user');
    expect(ownResult.data[0]).not.toHaveProperty('rejectionReason');

    const globalResult = await service.findAllInternal({
      internalArea: InternalArea.WIKI,
    });
    expect(globalResult.data.map((suggestion) => suggestion.id)).toEqual([
      otherUserInternalReportId,
      internalReportId,
    ]);
    expect(globalResult.counts).toEqual({
      in_progress: 1,
      done: 0,
      rejected: 1,
    });
    expect(JSON.stringify(globalResult)).not.toContain('Public report content');
    expect(JSON.stringify(globalResult)).not.toContain('privateItemContent');
  });

  it('preserves multiple public reports linked to the same public item', async () => {
    const service = new SuggestionsService(
      queryRunner.manager.getRepository(Suggestion),
      queryRunner.manager.getRepository(VersionItem),
    );
    const owner = Object.assign(new User(), { id: ownerId });

    const result = await service.findByUser(owner, {});
    const linkedReports = result.data.filter(
      (suggestion) => suggestion.versionItemId === publicItemId,
    );

    expect(linkedReports.map((suggestion) => suggestion.id)).toEqual([
      secondPublicReportId,
      publicReportId,
    ]);
    expect(
      linkedReports.every(
        (suggestion) => suggestion.versionItem?.id === publicItemId,
      ),
    ).toBe(true);
    expect(linkedReports[0]?.versionItem).toEqual({
      id: publicItemId,
      type: ChangeType.FEAT,
      description: 'Public item content',
    });
  });
});
