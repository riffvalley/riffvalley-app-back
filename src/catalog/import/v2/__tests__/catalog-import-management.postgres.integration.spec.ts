import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { AsyncJobsService } from 'src/async-jobs/async-jobs.service';
import { AsyncJobHandlerRegistry } from 'src/async-jobs/registry/async-job-handler-registry.service';
import { AsyncJobsWorker } from 'src/async-jobs/workers/async-jobs.worker';
import { CreateAsyncJobs1798200000000 } from '../../../../migrations/1798200000000-CreateAsyncJobs';
import { CreateCatalogImports1798300000000 } from '../../../../migrations/1798300000000-CreateCatalogImports';
import { CreateEventSources1798500000000 } from '../../../../migrations/1798500000000-CreateEventSources';
import { CatalogImportAdvancedManagement1798600000000 } from '../../../../migrations/1798600000000-CatalogImportAdvancedManagement';
import { CatalogImportsService } from '../../persistence/catalog-imports.service';
import { ImportRowReceiptsService } from '../../receipts/import-row-receipts.service';
import { CatalogImportExecutionService } from '../execution/catalog-import-execution.service';
import { CatalogImportExecutionHandler } from '../execution/catalog-import-execution.handler';
import { CatalogImportManagementService } from '../management/catalog-import-management.service';
import { ImportValidationService } from '../import-validation.service';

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
      'Catalog import management PostgreSQL integration requires loopback PostgreSQL and a DB_NAME starting with i1_11b_.',
    );
  }
}

function concertRow(
  clientRowId: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    clientRowId,
    raw: {
      type: 'concert',
      lineup: [{ name: 'Band' }],
      startDate: '2026-06-01',
      city: 'Bilbao',
      ...overrides,
    },
  };
}

integrationSuite('Catalog import management PostgreSQL', () => {
  let adminDataSource: DataSource;
  let dataSource: DataSource;
  let schemaName: string;
  const ownerId = randomUUID();

  let importsService: CatalogImportsService;
  let jobsService: AsyncJobsService;
  let executionService: CatalogImportExecutionService;
  let managementService: CatalogImportManagementService;
  let validationService: ImportValidationService;

  function workers(count: number): AsyncJobsWorker[] {
    return Array.from({ length: count }, () => {
      const registry = new AsyncJobHandlerRegistry();
      registry.register(
        new CatalogImportExecutionHandler(
          new AsyncJobHandlerRegistry(),
          importsService,
          new ImportRowReceiptsService(dataSource),
          executionService,
        ),
      );
      return new AsyncJobsWorker(new ConfigService({}), jobsService, registry);
    });
  }

  async function countEvents(): Promise<number> {
    const rows = (await dataSource.query(
      `SELECT COUNT(*)::integer AS count FROM events`,
    )) as Array<{ count: number }>;
    return rows[0]?.count ?? 0;
  }

  beforeAll(async () => {
    assertIsolatedTarget();
    schemaName = `i1_11b_mgmt_${randomUUID().replaceAll('-', '')}`;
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

    dataSource = new DataSource({
      ...connectionOptions,
      schema: schemaName,
      entities: ['src/**/*.entity.ts'],
      extra: { max: 8, options: `-c search_path=${schemaName},public` },
    });
    await dataSource.initialize();
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
      await runner.query(`CREATE TABLE users (id uuid PRIMARY KEY)`);
      await runner.query(
        `CREATE TABLE venues (id uuid PRIMARY KEY, locality_id uuid)`,
      );
      await runner.query(`CREATE TABLE artists (id uuid PRIMARY KEY)`);
      await runner.query(
        `CREATE TABLE events (
           id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
           type text NOT NULL,
           name varchar(240),
           start_date date NOT NULL,
           end_date date,
           venue_id uuid NOT NULL REFERENCES venues(id),
           tour_id uuid,
           price text,
           other_info text,
           created_at timestamptz NOT NULL DEFAULT now(),
           updated_at timestamptz NOT NULL DEFAULT now()
         )`,
      );
      await runner.query(
        `CREATE TABLE event_artists (
           id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
           event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
           artist_id uuid REFERENCES artists(id) ON DELETE SET NULL,
           tour_id uuid,
           name varchar(100) NOT NULL,
           position integer NOT NULL,
           CONSTRAINT UQ_event_artists_event_position UNIQUE (event_id, position),
           CONSTRAINT CHK_event_artists_event_position_positive CHECK (position >= 1),
           CONSTRAINT CHK_event_artists_name_nonempty CHECK (length(btrim(name)) > 0)
         )`,
      );
      await runner.query(
        `CREATE TABLE catalog_import_row_receipts (
           id uuid PRIMARY KEY DEFAULT (md5(random()::text || clock_timestamp()::text)::uuid),
           editor_id uuid NOT NULL,
           batch_id uuid NOT NULL,
           row_id uuid NOT NULL,
           operation varchar(30) NOT NULL,
           payload_hash char(64) NOT NULL,
           status varchar(20) NOT NULL,
           result jsonb,
           created_at timestamptz NOT NULL DEFAULT now(),
           updated_at timestamptz NOT NULL DEFAULT now(),
           CONSTRAINT UQ_receipts_identity UNIQUE (editor_id, batch_id, row_id, operation)
         )`,
      );
      await runner.query(`INSERT INTO users (id) VALUES ('${ownerId}')`);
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
    jobsService = new AsyncJobsService(dataSource);
    executionService = new CatalogImportExecutionService(
      importsService,
      jobsService,
    );
    validationService = new ImportValidationService(importsService);
    managementService = new CatalogImportManagementService(
      dataSource,
      importsService,
    );
  });

  afterAll(async () => {
    await dataSource?.destroy();
    if (adminDataSource?.isInitialized) {
      await adminDataSource.query(
        `DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`,
      );
      await adminDataSource.destroy();
    }
  });

  it('pauses and resumes an import without losing rows', async () => {
    const venueId = randomUUID();
    await dataSource.query(
      `INSERT INTO venues (id, locality_id) VALUES ('${venueId}', '${randomUUID()}')`,
    );
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const firstRowId = randomUUID();
    const secondRowId = randomUUID();
    await importsService.addRows(created.id, ownerId, [
      concertRow(firstRowId, { venueId }),
      concertRow(secondRowId, { venueId, name: 'Second Night' }),
    ]);
    await validationService.validateImport(created.id, ownerId);
    await executionService.startExecution(created.id, ownerId);

    const paused = await executionService.pauseExecution(created.id, ownerId);
    expect(paused.status).toBe('paused');

    const [worker] = workers(1);
    if (!worker) throw new Error('unreachable');
    await worker.processBatch();

    const untouched = await importsService.getImport(created.id, ownerId);
    expect(untouched.status).toBe('paused');
    expect(untouched.progress.pending).toBe(2);

    const resumed = await executionService.resumeExecution(created.id, ownerId);
    expect(resumed.status).toBe('running');
    const beforeResume = await countEvents();
    await worker.processBatch();

    const finished = await importsService.getImport(created.id, ownerId);
    expect(finished.status).toBe('succeeded');
    expect(finished.progress.created).toBe(2);
    expect(await countEvents()).toBe(beforeResume + 2);
  });

  it('cancels an import without claiming rows and keeps the catalog intact', async () => {
    const venueId = randomUUID();
    await dataSource.query(
      `INSERT INTO venues (id, locality_id) VALUES ('${venueId}', '${randomUUID()}')`,
    );
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    await importsService.addRows(created.id, ownerId, [
      concertRow(randomUUID(), { venueId }),
    ]);
    await validationService.validateImport(created.id, ownerId);
    await executionService.startExecution(created.id, ownerId);

    const before = await countEvents();
    const cancelled = await executionService.cancelExecution(
      created.id,
      ownerId,
    );
    expect(cancelled.status).toBe('cancelled');

    const [worker] = workers(1);
    if (!worker) throw new Error('unreachable');
    await worker.processBatch();

    expect(await countEvents()).toBe(before);
    const stored = await importsService.getImport(created.id, ownerId);
    expect(stored.status).toBe('cancelled');
    expect(stored.progress.pending).toBe(1);
  });

  it('cancels after a partial persist and keeps created events', async () => {
    const venueId = randomUUID();
    await dataSource.query(
      `INSERT INTO venues (id, locality_id) VALUES ('${venueId}', '${randomUUID()}')`,
    );
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const firstRowId = randomUUID();
    const secondRowId = randomUUID();
    await importsService.addRows(created.id, ownerId, [
      concertRow(firstRowId, { venueId }),
      concertRow(secondRowId, { venueId, name: 'Later Night' }),
    ]);
    await validationService.validateImport(created.id, ownerId);
    const started = await executionService.startExecution(created.id, ownerId);
    if (!started.jobId) throw new Error('Expected an execution job');
    const items = await jobsService.listJobItems(started.jobId);
    const firstItem = items.find(
      (item) =>
        (item.payload as { clientRowId?: string }).clientRowId === firstRowId,
    );
    if (!firstItem) throw new Error('Expected the first job item');
    const registry = new AsyncJobHandlerRegistry();
    const handler = new CatalogImportExecutionHandler(
      registry,
      importsService,
      new ImportRowReceiptsService(dataSource),
      executionService,
    );
    const before = await countEvents();
    await handler.handleItem({
      jobId: started.jobId,
      kind: 'catalog-import',
      jobPayload: {},
      itemId: firstItem.id,
      inputIndex: firstItem.inputIndex,
      itemPayload: firstItem.payload,
      attemptCount: 1,
      workerId: 'worker-a',
    });

    const cancelled = await executionService.cancelExecution(
      created.id,
      ownerId,
    );
    expect(cancelled.status).toBe('cancelled');

    const first = await importsService.getRow(created.id, firstRowId, ownerId);
    const second = await importsService.getRow(
      created.id,
      secondRowId,
      ownerId,
    );
    expect(first.status).toBe('created');
    expect(second.status).toBe('pending');
    expect(await countEvents()).toBe(before + 1);
  });

  it('retries failed rows into a new round without duplicating events', async () => {
    const venueId = randomUUID();
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const rowId = randomUUID();
    await importsService.addRows(created.id, ownerId, [
      concertRow(rowId, { venueId }),
    ]);
    await validationService.validateImport(created.id, ownerId);
    await executionService.startExecution(created.id, ownerId);

    const [worker] = workers(1);
    if (!worker) throw new Error('unreachable');
    await worker.processBatch();

    const failed = await importsService.getRow(created.id, rowId, ownerId);
    expect(failed.status).toBe('invalid');
    expect(failed.reasonCode).toBe('VENUE_UNKNOWN');
    await dataSource.query(
      `INSERT INTO venues (id, locality_id) VALUES ('${venueId}', '${randomUUID()}')`,
    );

    const retried = await executionService.retryImportRows(
      created.id,
      ownerId,
      [rowId],
    );
    expect(retried.round).toBe(1);
    expect(retried.retried).toEqual([rowId]);
    const beforeRetry = await countEvents();
    await worker.processBatch();

    const createdRow = await importsService.getRow(created.id, rowId, ownerId);
    expect(createdRow.status).toBe('created');
    expect(await countEvents()).toBe(beforeRetry + 1);
    const finished = await importsService.getImport(created.id, ownerId);
    expect(finished.status).toBe('succeeded');
  });

  it('resolves and discards conflicted rows with audit', async () => {
    const venueId = randomUUID();
    await dataSource.query(
      `INSERT INTO venues (id, locality_id) VALUES ('${venueId}', '${randomUUID()}')`,
    );
    const existingId = randomUUID();
    await dataSource.query(
      `INSERT INTO events (id, type, name, start_date, venue_id)
       VALUES ('${existingId}', 'concert', 'Same Night', '2026-06-01', '${venueId}')`,
    );
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const resolveRowId = randomUUID();
    const discardRowId = randomUUID();
    await importsService.addRows(created.id, ownerId, [
      concertRow(resolveRowId, { venueId, name: 'Same Night' }),
      concertRow(discardRowId, { venueId, name: 'Same Night' }),
    ]);
    await validationService.validateImport(created.id, ownerId);
    await executionService.startExecution(created.id, ownerId);

    const [worker] = workers(1);
    if (!worker) throw new Error('unreachable');
    await worker.processBatch();

    const conflicted = await importsService.getRow(
      created.id,
      resolveRowId,
      ownerId,
    );
    expect(conflicted.status).toBe('conflict');
    const resolved = await managementService.resolveRow(
      created.id,
      resolveRowId,
      ownerId,
      {
        expectedContentHash: conflicted.contentHash,
        eventId: existingId,
        authorizationNote: 'Same concert confirmed',
        authorizedBy: ownerId,
      },
    );
    expect(resolved.status).toBe('updated');

    const toDiscard = await importsService.getRow(
      created.id,
      discardRowId,
      ownerId,
    );
    const discarded = await managementService.discardRow(
      created.id,
      discardRowId,
      ownerId,
      {
        expectedContentHash: toDiscard.contentHash,
        authorizedBy: ownerId,
      },
    );
    expect(discarded.status).toBe('discarded');

    const filtered = await importsService.listRows(created.id, ownerId, {
      reasonCode: 'VENUE_DATE_CONFLICT',
    });
    expect(filtered.map((row) => row.clientRowId)).toEqual([resolveRowId]);
    const discardedRow = await importsService.getRow(
      created.id,
      discardRowId,
      ownerId,
    );
    expect(discardedRow.reasonCode).toBe('DISCARDED_BY_OPERATOR');
    const actions = await managementService.listActions(created.id, ownerId);
    expect(actions.map((action) => action.action)).toEqual(
      expect.arrayContaining(['resolve', 'discard']),
    );
    const finished = await importsService.getImport(created.id, ownerId);
    expect(finished.progress.discarded).toBe(1);
  });
});
