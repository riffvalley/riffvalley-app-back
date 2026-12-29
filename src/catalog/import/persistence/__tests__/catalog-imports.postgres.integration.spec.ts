import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { CreateAsyncJobs1798200000000 } from '../../../../migrations/1798200000000-CreateAsyncJobs';
import { CreateCatalogImports1798300000000 } from '../../../../migrations/1798300000000-CreateCatalogImports';
import { CatalogImportAdvancedManagement1798600000000 } from '../../../../migrations/1798600000000-CatalogImportAdvancedManagement';
import {
  CatalogImportNotFoundError,
  CatalogImportsService,
} from '../catalog-imports.service';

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
      'Catalog import PostgreSQL integration requires loopback PostgreSQL and a DB_NAME starting with i1_11b_.',
    );
  }
}

integrationSuite('Catalog imports PostgreSQL integration', () => {
  let adminDataSource: DataSource;
  let dataSource: DataSource;
  let peerDataSource: DataSource;
  let service: CatalogImportsService;
  let schemaName: string;
  const ownerId = randomUUID();
  const foreignOwnerId = randomUUID();

  async function migrate(): Promise<void> {
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query(`CREATE TABLE "users" ("id" uuid PRIMARY KEY)`);
      await runner.query(`CREATE TABLE "events" ("id" uuid PRIMARY KEY)`);
      await runner.query(
        `INSERT INTO "users" ("id") VALUES ('${ownerId}'), ('${foreignOwnerId}')`,
      );
      await new CreateAsyncJobs1798200000000().up(runner);
      await new CreateCatalogImports1798300000000().up(runner);
      await new CatalogImportAdvancedManagement1798600000000().up(runner);
      await runner.commitTransaction();
    } catch (error) {
      await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
  }

  beforeAll(async () => {
    assertIsolatedTarget();
    schemaName = `i1_11b_${randomUUID().replaceAll('-', '')}`;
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
      extra: { max: 4, options: `-c search_path=${schemaName},public` },
    };
    dataSource = new DataSource(schemaOptions);
    peerDataSource = new DataSource(schemaOptions);
    await dataSource.initialize();
    await peerDataSource.initialize();
    await migrate();
    service = new CatalogImportsService(dataSource);
  });

  afterAll(async () => {
    await dataSource?.destroy();
    await peerDataSource?.destroy();
    if (adminDataSource?.isInitialized) {
      await adminDataSource.query(
        `DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`,
      );
      await adminDataSource.destroy();
    }
  });

  it('creates imports with zeroed counters and adds rows idempotently', async () => {
    const created = await service.createImport({
      ownerId,
      source: 'manual',
      title: 'Tour 2026',
    });
    expect(created.progress).toMatchObject({ total: 0, processed: 0 });
    expect(created.progress.progressPct).toBe(0);

    const rows = [
      { clientRowId: randomUUID(), raw: { title: 'A' } },
      { clientRowId: randomUUID(), raw: { title: 'B' } },
    ];
    const registered = await service.addRows(created.id, ownerId, rows);
    expect(registered.every((row) => !row.replayed)).toBe(true);

    const replayed = await service.addRows(created.id, ownerId, rows);
    expect(replayed.every((row) => row.replayed)).toBe(true);

    const snapshot = await service.getImport(created.id, ownerId);
    expect(snapshot.progress).toMatchObject({ total: 2, pending: 2 });
  });

  it('keeps counters consistent through processing, conflict, retry and explicit update', async () => {
    const created = await service.createImport({ ownerId, source: 'api' });
    const clientRowId = randomUUID();
    await service.addRows(created.id, ownerId, [
      { clientRowId, raw: { title: 'Show' } },
    ]);
    const eventId = randomUUID();
    await dataSource.query(`INSERT INTO "events" ("id") VALUES ('${eventId}')`);

    await service.transitionRow(created.id, clientRowId, ownerId, 'processing');
    let snapshot = await service.getImport(created.id, ownerId);
    expect(snapshot.progress).toMatchObject({ pending: 0, processing: 1 });

    await service.transitionRow(created.id, clientRowId, ownerId, 'conflict', {
      reasonCode: 'CONCERT_ARTIST_DATE_LOCALITY_CONFLICT',
    });
    snapshot = await service.getImport(created.id, ownerId);
    expect(snapshot.progress).toMatchObject({
      processing: 0,
      conflict: 1,
      processed: 1,
    });
    expect(snapshot.progress.progressPct).toBe(100);

    await service.transitionRow(created.id, clientRowId, ownerId, 'pending');
    snapshot = await service.getImport(created.id, ownerId);
    expect(snapshot.progress).toMatchObject({
      pending: 1,
      conflict: 0,
      processed: 0,
    });

    await service.transitionRow(created.id, clientRowId, ownerId, 'processing');
    await service.transitionRow(created.id, clientRowId, ownerId, 'created', {
      eventId,
    });
    snapshot = await service.getImport(created.id, ownerId);
    expect(snapshot.progress).toMatchObject({ created: 1, processed: 1 });

    await service.applyAuthorizedUpdate(created.id, clientRowId, ownerId, {
      eventId,
      authorizedBy: ownerId,
      authorizationNote: 'Venue corrected by editor',
    });
    snapshot = await service.getImport(created.id, ownerId);
    expect(snapshot.progress).toMatchObject({
      created: 0,
      updated: 1,
      processed: 1,
    });

    const row = await service.getRow(created.id, clientRowId, ownerId);
    expect(row).toMatchObject({
      status: 'updated',
      eventId,
      authorizedBy: ownerId,
    });

    const reconciled = await service.reconcileCounters(created.id, ownerId);
    expect(reconciled.fixed).toBe(false);
  });

  it('prevents duplicate execution units and isolates owners', async () => {
    const first = await service.createImport({ ownerId, source: 'manual' });
    const second = await service.createImport({ ownerId, source: 'manual' });
    await service.transitionImport(first.id, ownerId, 'validating');
    await service.transitionImport(first.id, ownerId, 'ready');
    await service.transitionImport(second.id, ownerId, 'validating');
    await service.transitionImport(second.id, ownerId, 'ready');

    const jobId = randomUUID();
    await service.linkExecution(first.id, ownerId, jobId);
    await expect(
      service.linkExecution(second.id, ownerId, jobId),
    ).rejects.toThrow();

    await expect(
      service.getImport(first.id, foreignOwnerId),
    ).rejects.toBeInstanceOf(CatalogImportNotFoundError);
    await expect(
      service.transitionImport(first.id, foreignOwnerId, 'queued'),
    ).rejects.toBeInstanceOf(CatalogImportNotFoundError);
  });

  it('serializes concurrent registrations of the same row', async () => {
    const created = await service.createImport({ ownerId, source: 'excel' });
    const clientRowId = randomUUID();
    const peerService = new CatalogImportsService(peerDataSource);

    const [left, right] = await Promise.all([
      service.addRows(created.id, ownerId, [
        { clientRowId, raw: { title: 'Same' } },
      ]),
      peerService.addRows(created.id, ownerId, [
        { clientRowId, raw: { title: 'Same' } },
      ]),
    ]);
    const replayedFlags = [left[0]?.replayed, right[0]?.replayed].sort();
    expect(replayedFlags).toEqual([false, true]);

    const snapshot = await service.getImport(created.id, ownerId);
    expect(snapshot.progress.total).toBe(1);
  });

  it('reconciles counters drifted by out-of-band writes', async () => {
    const created = await service.createImport({ ownerId, source: 'api' });
    await service.addRows(created.id, ownerId, [
      { clientRowId: randomUUID(), raw: {} },
    ]);
    await dataSource.query(
      `UPDATE catalog_imports SET total_rows = 99, pending_rows = 99 WHERE id = '${created.id}'`,
    );

    const result = await service.reconcileCounters(created.id, ownerId);
    expect(result.fixed).toBe(true);
    expect(result.actual).toMatchObject({ total: 1, pending: 1 });
    expect(result.stored).toMatchObject({ total: 99 });

    const clean = await service.reconcileCounters(created.id, ownerId);
    expect(clean.fixed).toBe(false);
  });

  it('rejects unknown statuses at the database boundary', async () => {
    await expect(
      dataSource.query(
        `INSERT INTO catalog_import_rows (id, import_id, client_row_id, row_index, status, raw, content_hash)
         VALUES ('${randomUUID()}', '${randomUUID()}', '${randomUUID()}', 0, 'archived', '{}', '${'a'.repeat(64)}')`,
      ),
    ).rejects.toThrow();
  });
});
