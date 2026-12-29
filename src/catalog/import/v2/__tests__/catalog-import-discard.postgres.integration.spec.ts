import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { CreateAsyncJobs1798200000000 } from '../../../../migrations/1798200000000-CreateAsyncJobs';
import { CreateCatalogImports1798300000000 } from '../../../../migrations/1798300000000-CreateCatalogImports';
import { CreateEventSources1798500000000 } from '../../../../migrations/1798500000000-CreateEventSources';
import { CatalogImportAdvancedManagement1798600000000 } from '../../../../migrations/1798600000000-CatalogImportAdvancedManagement';
import {
  CatalogImportNotFoundError,
  CatalogImportsService,
  CatalogImportTransitionError,
} from '../../persistence/catalog-imports.service';
import { CatalogImportManagementService } from '../management/catalog-import-management.service';

const enabled = process.env.CATALOG_IMPORT_PG_INTEGRATION === '1';
const integrationSuite = enabled ? describe : describe.skip;

function assertIsolatedTarget(): void {
  const host = process.env.DB_HOST;
  const database = process.env.DB_NAME;
  if (
    process.env.STAGE === 'prod' ||
    !['127.0.0.1', 'localhost', '::1'].includes(host ?? '') ||
    !database?.startsWith('i1_11b_') ||
    !process.env.DB_USERNAME ||
    !process.env.DB_PASSWORD
  ) {
    throw new Error(
      'Catalog import discard PostgreSQL integration requires loopback PostgreSQL and a DB_NAME starting with i1_11b_.',
    );
  }
}

integrationSuite('Catalog import discard PostgreSQL', () => {
  let adminDataSource: DataSource;
  let dataSource: DataSource;
  let peerDataSource: DataSource;
  let schemaName: string;
  const ownerId = randomUUID();
  const foreignOwnerId = randomUUID();

  let importsService: CatalogImportsService;
  let managementService: CatalogImportManagementService;

  async function countActions(importId: string): Promise<number> {
    const rows = (await dataSource.query(
      `SELECT COUNT(*)::integer AS count FROM catalog_import_actions WHERE import_id = $1`,
      [importId],
    )) as Array<{ count: number }>;
    return rows[0]?.count ?? 0;
  }

  async function createRowIn(
    status: 'pending' | 'conflict' = 'conflict',
  ): Promise<{ importId: string; clientRowId: string; contentHash: string }> {
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const clientRowId = randomUUID();
    await importsService.addRows(created.id, ownerId, [
      {
        clientRowId,
        raw: {
          type: 'concert',
          lineup: [{ name: 'Band' }],
          startDate: '2026-06-01',
          city: 'Bilbao',
        },
      },
    ]);
    if (status !== 'pending') {
      await importsService.transitionRow(
        created.id,
        clientRowId,
        ownerId,
        'processing',
      );
      await importsService.transitionRow(
        created.id,
        clientRowId,
        ownerId,
        status,
        { reasonCode: 'VENUE_DATE_CONFLICT' },
      );
    }
    const row = await importsService.getRow(created.id, clientRowId, ownerId);
    return { importId: created.id, clientRowId, contentHash: row.contentHash };
  }

  async function captureRejection(attempt: Promise<unknown>): Promise<unknown> {
    try {
      await attempt;
    } catch (error: unknown) {
      return error;
    }
    throw new Error('Expected the discard to be rejected');
  }

  beforeAll(async () => {
    assertIsolatedTarget();
    schemaName = `i1_11b_discard_${randomUUID().replaceAll('-', '')}`;
    const connectionOptions = {
      type: 'postgres' as const,
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT),
      database: process.env.DB_NAME,
      username: process.env.DB_USERNAME,
      password: process.env.DB_PASSWORD,
      synchronize: false,
      migrationsRun: false,
    };
    adminDataSource = new DataSource(connectionOptions);
    await adminDataSource.initialize();
    await adminDataSource.query(`CREATE SCHEMA "${schemaName}"`);

    const schemaOptions = {
      ...connectionOptions,
      schema: schemaName,
      extra: { max: 8, options: `-c search_path=${schemaName},public` },
    };
    dataSource = new DataSource(schemaOptions);
    peerDataSource = new DataSource({
      ...schemaOptions,
      extra: { max: 2, options: `-c search_path=${schemaName},public` },
    });
    await dataSource.initialize();
    await peerDataSource.initialize();
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query(`CREATE TABLE users (id uuid PRIMARY KEY)`);
      await runner.query(
        `CREATE TABLE venues (id uuid PRIMARY KEY, locality_id uuid)`,
      );
      await runner.query(
        `CREATE TABLE events (
           id uuid PRIMARY KEY,
           type text NOT NULL,
           name varchar(240),
           start_date date NOT NULL,
           venue_id uuid NOT NULL REFERENCES venues(id)
         )`,
      );
      await runner.query(
        `INSERT INTO users (id) VALUES ('${ownerId}'), ('${foreignOwnerId}')`,
      );
      await new CreateAsyncJobs1798200000000().up(runner);
      await new CreateCatalogImports1798300000000().up(runner);
      await new CreateEventSources1798500000000().up(runner);
      await new CatalogImportAdvancedManagement1798600000000().up(runner);
      await runner.commitTransaction();
    } catch (error) {
      await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }

    importsService = new CatalogImportsService(dataSource);
    managementService = new CatalogImportManagementService(
      dataSource,
      importsService,
    );
  });

  afterAll(async () => {
    await peerDataSource?.destroy();
    await dataSource?.destroy();
    if (adminDataSource?.isInitialized) {
      await adminDataSource.query(
        `DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`,
      );
      await adminDataSource.destroy();
    }
  });

  it('discards a conflicted row with row, counters and audit in one transaction', async () => {
    const { importId, clientRowId, contentHash } =
      await createRowIn('conflict');

    const result = await managementService.discardRow(
      importId,
      clientRowId,
      ownerId,
      { expectedContentHash: contentHash, authorizedBy: ownerId },
    );

    expect(result).toEqual({
      clientRowId,
      status: 'discarded',
      reasonCode: 'DISCARDED_BY_OPERATOR',
    });

    const row = await importsService.getRow(importId, clientRowId, ownerId);
    expect(row.status).toBe('discarded');
    expect(row.reasonCode).toBe('DISCARDED_BY_OPERATOR');
    expect(row.message).toBe('Row discarded by operator');
    expect(row.authorizedBy).toBe(ownerId);
    expect(row.authorizedAt).toBeInstanceOf(Date);
    expect(row.authorizationNote).toBe('Row discarded by operator');
    expect(row.eventId).toBeNull();

    const stored = await importsService.getImport(importId, ownerId);
    expect(stored.progress).toMatchObject({
      total: 1,
      conflict: 0,
      discarded: 1,
      processed: 1,
    });

    const actions = await managementService.listActions(importId, ownerId);
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      action: 'discard',
      actorId: ownerId,
      note: null,
    });

    const reconciled = await importsService.reconcileCounters(
      importId,
      ownerId,
    );
    expect(reconciled.fixed).toBe(false);
  });

  it('discards a pending row keeping the operator note everywhere', async () => {
    const { importId, clientRowId, contentHash } = await createRowIn('pending');

    await managementService.discardRow(importId, clientRowId, ownerId, {
      expectedContentHash: contentHash,
      note: 'Duplicate submission',
      authorizedBy: ownerId,
    });

    const row = await importsService.getRow(importId, clientRowId, ownerId);
    expect(row).toMatchObject({
      status: 'discarded',
      message: 'Duplicate submission',
      authorizationNote: 'Duplicate submission',
    });

    const stored = await importsService.getImport(importId, ownerId);
    expect(stored.progress).toMatchObject({
      total: 1,
      pending: 0,
      discarded: 1,
      processed: 1,
    });

    const actions = await managementService.listActions(importId, ownerId);
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      action: 'discard',
      note: 'Duplicate submission',
    });
  });

  it('rejects rows that cannot be discarded without applying any change', async () => {
    const venueId = randomUUID();
    await dataSource.query(
      `INSERT INTO venues (id, locality_id) VALUES ('${venueId}', '${randomUUID()}')`,
    );
    const eventId = randomUUID();
    await dataSource.query(
      `INSERT INTO events (id, type, name, start_date, venue_id)
       VALUES ('${eventId}', 'concert', 'Created', '2026-06-01', '${venueId}')`,
    );
    const { importId, clientRowId, contentHash } =
      await createRowIn('conflict');
    await importsService.transitionRow(
      importId,
      clientRowId,
      ownerId,
      'pending',
    );
    await importsService.transitionRow(
      importId,
      clientRowId,
      ownerId,
      'processing',
    );
    await importsService.transitionRow(
      importId,
      clientRowId,
      ownerId,
      'created',
      { eventId },
    );
    const before = await importsService.getImport(importId, ownerId);

    const error = await captureRejection(
      managementService.discardRow(importId, clientRowId, ownerId, {
        expectedContentHash: contentHash,
        authorizedBy: ownerId,
      }),
    );
    expect(error).toBeInstanceOf(CatalogImportTransitionError);
    if (error instanceof Error) {
      expect(error.message).toMatch('Only open or reviewable rows');
    }

    const row = await importsService.getRow(importId, clientRowId, ownerId);
    expect(row.status).toBe('created');
    const after = await importsService.getImport(importId, ownerId);
    expect(after.progress).toEqual(before.progress);
    expect(await countActions(importId)).toBe(0);
  });

  it('rejects stale hashes and foreign owners without applying any change', async () => {
    const { importId, clientRowId } = await createRowIn('conflict');
    const before = await importsService.getImport(importId, ownerId);

    const stale = await captureRejection(
      managementService.discardRow(importId, clientRowId, ownerId, {
        expectedContentHash: 'b'.repeat(64),
        authorizedBy: ownerId,
      }),
    );
    expect(stale).toBeInstanceOf(CatalogImportTransitionError);
    if (stale instanceof Error) {
      expect(stale.message).toMatch('changed since the conflict was presented');
    }

    await expect(
      managementService.discardRow(importId, clientRowId, foreignOwnerId, {
        expectedContentHash: 'b'.repeat(64),
        authorizedBy: foreignOwnerId,
      }),
    ).rejects.toBeInstanceOf(CatalogImportNotFoundError);

    const row = await importsService.getRow(importId, clientRowId, ownerId);
    expect(row.status).toBe('conflict');
    const after = await importsService.getImport(importId, ownerId);
    expect(after.progress).toEqual(before.progress);
    expect(await countActions(importId)).toBe(0);
  });

  it('serializes concurrent discards of the same row', async () => {
    const peerImports = new CatalogImportsService(peerDataSource);
    const peerManagement = new CatalogImportManagementService(
      peerDataSource,
      peerImports,
    );
    const { importId, clientRowId, contentHash } =
      await createRowIn('conflict');
    const options = {
      expectedContentHash: contentHash,
      note: 'Race discard',
      authorizedBy: ownerId,
    };

    const outcomes = await Promise.allSettled([
      managementService.discardRow(importId, clientRowId, ownerId, options),
      peerManagement.discardRow(importId, clientRowId, ownerId, options),
    ]);

    expect(
      outcomes.filter((outcome) => outcome.status === 'fulfilled'),
    ).toHaveLength(1);
    const loser = outcomes.find((outcome) => outcome.status === 'rejected');
    expect(loser?.status).toBe('rejected');
    if (loser?.status === 'rejected') {
      expect(loser.reason).toBeInstanceOf(CatalogImportTransitionError);
    }

    const row = await importsService.getRow(importId, clientRowId, ownerId);
    expect(row).toMatchObject({
      status: 'discarded',
      authorizationNote: 'Race discard',
    });
    expect(await countActions(importId)).toBe(1);
    const stored = await importsService.getImport(importId, ownerId);
    expect(stored.progress).toMatchObject({ conflict: 0, discarded: 1 });
    const reconciled = await importsService.reconcileCounters(
      importId,
      ownerId,
    );
    expect(reconciled.fixed).toBe(false);
  });

  it('rolls back the whole discard when the audit write fails', async () => {
    const { importId, clientRowId, contentHash } =
      await createRowIn('conflict');
    const before = await importsService.getImport(importId, ownerId);

    await dataSource.query(`DROP TABLE catalog_import_actions`);

    const error = await captureRejection(
      managementService.discardRow(importId, clientRowId, ownerId, {
        expectedContentHash: contentHash,
        authorizedBy: ownerId,
      }),
    );
    expect(error).toBeInstanceOf(Error);
    if (error instanceof Error) {
      expect(error.message).toMatch('catalog_import_actions');
    }

    const row = await importsService.getRow(importId, clientRowId, ownerId);
    expect(row).toMatchObject({
      status: 'conflict',
      authorizedBy: null,
      authorizationNote: null,
    });
    const after = await importsService.getImport(importId, ownerId);
    expect(after.progress).toEqual(before.progress);

    await dataSource.query(`
      CREATE TABLE "catalog_import_actions" (
        "id" uuid NOT NULL,
        "import_id" uuid NOT NULL,
        "action" text NOT NULL,
        "actor_id" uuid NOT NULL,
        "note" text,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_catalog_import_actions" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_catalog_import_actions_action"
          CHECK ("action" IN ('pause', 'resume', 'cancel', 'retry', 'resolve', 'discard')),
        CONSTRAINT "FK_catalog_import_actions_import"
          FOREIGN KEY ("import_id") REFERENCES "catalog_imports"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await dataSource.query(`
      CREATE INDEX "IDX_catalog_import_actions_import_created"
      ON "catalog_import_actions" ("import_id", "created_at" DESC)
    `);

    expect(await managementService.listActions(importId, ownerId)).toHaveLength(
      0,
    );
    const reconciled = await importsService.reconcileCounters(
      importId,
      ownerId,
    );
    expect(reconciled.fixed).toBe(false);
  });
});
