import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import type { ImportReceiptJsonValue } from '../../receipts/entities/import-row-receipt.entity';
import { AsyncJobsService } from 'src/async-jobs/async-jobs.service';
import { AsyncJobHandlerRegistry } from 'src/async-jobs/registry/async-job-handler-registry.service';
import { AsyncJobsWorker } from 'src/async-jobs/workers/async-jobs.worker';
import { CreateAsyncJobs1798200000000 } from '../../../../migrations/1798200000000-CreateAsyncJobs';
import { CreateCatalogImports1798300000000 } from '../../../../migrations/1798300000000-CreateCatalogImports';
import { CreateEventSources1798500000000 } from '../../../../migrations/1798500000000-CreateEventSources';
import { CatalogImportAdvancedManagement1798600000000 } from '../../../../migrations/1798600000000-CatalogImportAdvancedManagement';
import { CatalogImportsService } from '../../persistence/catalog-imports.service';
import { ImportRowReceiptsService } from '../../receipts/import-row-receipts.service';
import { ImportValidationService } from '../import-validation.service';
import { CatalogImportExecutionService } from '../execution/catalog-import-execution.service';
import { CatalogImportExecutionHandler } from '../execution/catalog-import-execution.handler';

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
      'Catalog import execution PostgreSQL integration requires loopback PostgreSQL and a DB_NAME starting with i1_11b_.',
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

integrationSuite('Catalog import execution PostgreSQL', () => {
  let adminDataSource: DataSource;
  let dataSource: DataSource;
  let schemaName: string;
  const ownerId = randomUUID();

  let importsService: CatalogImportsService;
  let receiptsService: ImportRowReceiptsService;
  let executionService: CatalogImportExecutionService;
  let validationService: ImportValidationService;
  let jobsService: AsyncJobsService;
  let handler: CatalogImportExecutionHandler;

  function workers(count: number): AsyncJobsWorker[] {
    return Array.from({ length: count }, () => {
      const registry = new AsyncJobHandlerRegistry();
      registry.register(handler);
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
           CONSTRAINT CHK_event_artists_position_positive CHECK (position >= 1),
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
    receiptsService = new ImportRowReceiptsService(dataSource);
    jobsService = new AsyncJobsService(dataSource);
    executionService = new CatalogImportExecutionService(
      importsService,
      jobsService,
    );
    validationService = new ImportValidationService(importsService);
    handler = new CatalogImportExecutionHandler(
      new AsyncJobHandlerRegistry(),
      importsService,
      receiptsService,
      executionService,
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

  it('executes a validated import end to end', async () => {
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
      concertRow(randomUUID()),
      concertRow(randomUUID(), { endDate: '2020-01-01', venueId }),
    ]);

    const summary = await validationService.validateImport(created.id, ownerId);
    expect(summary).toMatchObject({ status: 'ready', validRows: 2 });

    const started = await executionService.startExecution(created.id, ownerId);
    expect(started).toMatchObject({ status: 'queued', totalItems: 2 });

    const [worker] = workers(1);
    if (!worker) throw new Error('unreachable');
    await worker.processBatch();

    const stored = await importsService.getImport(created.id, ownerId);
    expect(stored.status).toBe('partially_succeeded');
    expect(stored.progress).toMatchObject({
      total: 3,
      created: 1,
      conflict: 1,
      invalid: 1,
    });
    expect(await countEvents()).toBe(1);
    const execution = await executionService.getExecution(created.id, ownerId);
    expect(execution.job?.status).toBe('succeeded');
  });

  it('replays a completed execution without duplicating events', async () => {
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

    const [worker] = workers(1);
    if (!worker) throw new Error('unreachable');
    await worker.processBatch();
    const before = await countEvents();
    await worker.processBatch();

    expect(await countEvents()).toBe(before);
    const stored = await importsService.getImport(created.id, ownerId);
    expect(stored.status).toBe('succeeded');
  });

  it('recovers a committed attempt that never completed its item', async () => {
    const venueId = randomUUID();
    await dataSource.query(
      `INSERT INTO venues (id, locality_id) VALUES ('${venueId}', '${randomUUID()}')`,
    );
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const clientRowId = randomUUID();
    await importsService.addRows(created.id, ownerId, [
      concertRow(clientRowId, { venueId }),
    ]);
    await validationService.validateImport(created.id, ownerId);
    const started = await executionService.startExecution(created.id, ownerId);

    const row = await importsService.getRow(created.id, clientRowId, ownerId);
    const prior = await receiptsService.execute(
      {
        editorId: ownerId,
        batchId: created.id,
        rowId: clientRowId,
        operation: 'create-event',
      },
      JSON.parse(JSON.stringify(row.raw)) as ImportReceiptJsonValue,
      async (manager: EntityManager) => {
        const eventId = randomUUID();
        await manager.query(
          `INSERT INTO events (id, type, name, start_date, venue_id)
           VALUES ('${eventId}', 'concert', 'Band', '2026-06-01', '${venueId}')`,
        );
        await manager.query(
          `INSERT INTO event_artists (id, event_id, artist_id, name, position)
           VALUES ('${randomUUID()}', '${eventId}', NULL, 'Band', 1)`,
        );
        return { eventId };
      },
    );
    expect(prior.replayed).toBe(false);
    const eventId = prior.result['eventId'];
    expect(typeof eventId).toBe('string');

    const [worker] = workers(1);
    if (!worker) throw new Error('unreachable');
    await worker.processBatch();

    const stored = await importsService.getImport(created.id, ownerId);
    expect(stored.status).toBe('succeeded');
    expect(stored.progress.created).toBe(1);
    const finished = await importsService.getRow(
      created.id,
      clientRowId,
      ownerId,
    );
    expect(finished.eventId).toBe(eventId);
    expect(started.jobId).toBeTruthy();
  });

  it('serializes concurrent workers on the same row', async () => {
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

    const [first, second] = workers(2);
    if (!first || !second) throw new Error('unreachable');
    await Promise.all([first.processBatch(), second.processBatch()]);

    expect(await countEvents()).toBe(before + 1);
  });

  it('ignores a stale lease after another worker completed the row', async () => {
    const venueId = randomUUID();
    await dataSource.query(
      `INSERT INTO venues (id, locality_id) VALUES ('${venueId}', '${randomUUID()}')`,
    );
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const clientRowId = randomUUID();
    await importsService.addRows(created.id, ownerId, [
      concertRow(clientRowId, { venueId }),
    ]);
    await validationService.validateImport(created.id, ownerId);
    const started = await executionService.startExecution(created.id, ownerId);

    const stale = await jobsService.claimJobs(10, 60, 'worker-stale');
    const staleClaim = stale.find((claim) => claim.jobId === started.jobId);
    if (!staleClaim) throw new Error('Expected a stale claim');
    const staleItems = await jobsService.claimItems(
      started.jobId,
      10,
      60,
      'worker-stale',
    );
    const staleItem = staleItems[0];
    if (!staleItem) throw new Error('Expected a stale item');
    await dataSource.query(
      `UPDATE async_job_items SET locked_until = clock_timestamp() - INTERVAL '1 second' WHERE id = '${staleItem.itemId}'`,
    );
    await dataSource.query(
      `UPDATE async_jobs SET locked_until = clock_timestamp() - INTERVAL '1 second' WHERE id = '${started.jobId}'`,
    );

    const fresh = await jobsService.claimJobs(10, 60, 'worker-fresh');
    const freshClaim = fresh.find((claim) => claim.jobId === started.jobId);
    if (!freshClaim) throw new Error('Expected a fresh claim');
    const freshItems = await jobsService.claimItems(
      started.jobId,
      10,
      60,
      'worker-fresh',
    );
    const freshItem = freshItems[0];
    if (!freshItem) throw new Error('Expected a fresh item');

    await handler.handleItem({
      jobId: started.jobId,
      kind: 'catalog-import',
      jobPayload: {},
      itemId: freshItem.itemId,
      inputIndex: 0,
      itemPayload: {
        importId: created.id,
        clientRowId,
        ownerId,
        maxAttempts: 5,
      },
      attemptCount: freshItem.attemptCount,
      workerId: 'worker-fresh',
    });
    const before = await countEvents();

    await handler.handleItem({
      jobId: started.jobId,
      kind: 'catalog-import',
      jobPayload: {},
      itemId: staleItem.itemId,
      inputIndex: 0,
      itemPayload: {
        importId: created.id,
        clientRowId,
        ownerId,
        maxAttempts: 5,
      },
      attemptCount: staleItem.attemptCount,
      workerId: 'worker-stale',
    });

    expect(await countEvents()).toBe(before);
    const row = await importsService.getRow(created.id, clientRowId, ownerId);
    expect(row.status).toBe('created');
  });

  it('registers provenance on creation and recognizes it unchanged', async () => {
    const venueId = randomUUID();
    await dataSource.query(
      `INSERT INTO venues (id, locality_id) VALUES ('${venueId}', '${randomUUID()}')`,
    );
    const provenance = {
      source: 'TicketMaster',
      url: 'https://example.test/e/42',
      externalId: 'tm-42',
    };
    const first = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const rowId = randomUUID();
    await importsService.addRows(first.id, ownerId, [
      concertRow(rowId, { venueId, name: 'Provenance Night', provenance }),
    ]);
    await validationService.validateImport(first.id, ownerId);
    await executionService.startExecution(first.id, ownerId);

    const [worker] = workers(1);
    if (!worker) throw new Error('unreachable');
    await worker.processBatch();

    const createdRow = await importsService.getRow(first.id, rowId, ownerId);
    expect(createdRow.status).toBe('created');
    const sources = (await dataSource.query(
      `SELECT source, external_id, url, metadata FROM event_sources WHERE event_id = '${createdRow.eventId}'`,
    )) as Array<{
      source: string;
      external_id: string;
      url: string;
      metadata: { importId: string; clientRowId: string };
    }>;
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({
      source: 'ticketmaster',
      external_id: 'tm-42',
      url: 'https://example.test/e/42',
    });
    expect(sources[0]?.metadata).toMatchObject({
      importId: first.id,
      clientRowId: rowId,
    });

    const second = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const replayRowId = randomUUID();
    await importsService.addRows(second.id, ownerId, [
      concertRow(replayRowId, {
        venueId,
        name: 'Provenance Night',
        provenance,
      }),
    ]);
    await validationService.validateImport(second.id, ownerId);
    const before = await countEvents();
    await executionService.startExecution(second.id, ownerId);
    await worker.processBatch();

    expect(await countEvents()).toBe(before);
    const replayed = await importsService.getRow(
      second.id,
      replayRowId,
      ownerId,
    );
    expect(replayed.status).toBe('unchanged');
    expect(replayed.eventId).toBe(createdRow.eventId);
    const relinked = (await dataSource.query(
      `SELECT COUNT(*)::integer AS total FROM event_sources WHERE event_id = '${createdRow.eventId}'`,
    )) as Array<{ total: number }>;
    expect(relinked[0]?.total).toBe(1);
  });

  it('attaches a second source to the same event', async () => {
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
      concertRow(firstRowId, {
        venueId,
        name: 'Shared Night',
        provenance: { source: 'SourceA', externalId: 'a-1' },
      }),
      concertRow(secondRowId, {
        venueId,
        name: 'Shared Night',
        provenance: { source: 'SourceB', externalId: 'b-1' },
      }),
    ]);
    await validationService.validateImport(created.id, ownerId);
    const before = await countEvents();
    await executionService.startExecution(created.id, ownerId);

    const [worker] = workers(1);
    if (!worker) throw new Error('unreachable');
    await worker.processBatch();

    expect(await countEvents()).toBe(before + 1);
    const first = await importsService.getRow(created.id, firstRowId, ownerId);
    const second = await importsService.getRow(
      created.id,
      secondRowId,
      ownerId,
    );
    expect(first.status).toBe('created');
    expect(second.status).toBe('unchanged');
    expect(second.eventId).toBe(first.eventId);
    const attached = (await dataSource.query(
      `SELECT source FROM event_sources WHERE event_id = '${first.eventId}' ORDER BY source`,
    )) as Array<{ source: string }>;
    expect(attached.map((row) => row.source)).toEqual(['sourcea', 'sourceb']);
  });

  it('conflicts when an external identity points to another event', async () => {
    const venueId = randomUUID();
    await dataSource.query(
      `INSERT INTO venues (id, locality_id) VALUES ('${venueId}', '${randomUUID()}')`,
    );
    const otherId = randomUUID();
    await dataSource.query(
      `INSERT INTO events (id, type, name, start_date, venue_id)
       VALUES ('${otherId}', 'concert', 'Elsewhere', '2026-06-01', '${venueId}')`,
    );
    await dataSource.query(
      `INSERT INTO event_sources (id, event_id, source, external_id)
       VALUES ('${randomUUID()}', '${otherId}', 'ticketmaster', 'tm-9')`,
    );
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const rowId = randomUUID();
    await importsService.addRows(created.id, ownerId, [
      concertRow(rowId, {
        venueId,
        name: 'Provenance Night',
        provenance: { source: 'TicketMaster', externalId: 'tm-9' },
      }),
    ]);
    await validationService.validateImport(created.id, ownerId);
    const before = await countEvents();
    await executionService.startExecution(created.id, ownerId);

    const [worker] = workers(1);
    if (!worker) throw new Error('unreachable');
    await worker.processBatch();

    expect(await countEvents()).toBe(before);
    const row = await importsService.getRow(created.id, rowId, ownerId);
    expect(row.status).toBe('conflict');
    expect(row.reasonCode).toBe('EXTERNAL_IDENTITY_CONFLICT');
  });

  it('rejects duplicate external identities at the database level', async () => {
    const eventId = randomUUID();
    const venueId = randomUUID();
    await dataSource.query(
      `INSERT INTO venues (id, locality_id) VALUES ('${venueId}', '${randomUUID()}')`,
    );
    await dataSource.query(
      `INSERT INTO events (id, type, name, start_date, venue_id)
       VALUES ('${eventId}', 'concert', 'Guarded', '2026-06-01', '${venueId}')`,
    );
    await dataSource.query(
      `INSERT INTO event_sources (id, event_id, source, external_id)
       VALUES ('${randomUUID()}', '${eventId}', 'ticketmaster', 'tm-dup')`,
    );

    await expect(
      dataSource.query(
        `INSERT INTO event_sources (id, event_id, source, external_id)
         VALUES ('${randomUUID()}', '${eventId}', 'ticketmaster', 'tm-dup')`,
      ),
    ).rejects.toThrow();
    const counted = (await dataSource.query(
      `SELECT COUNT(*)::integer AS total FROM event_sources
       WHERE source = 'ticketmaster' AND external_id = 'tm-dup'`,
    )) as Array<{ total: number }>;
    expect(counted[0]?.total).toBe(1);
  });

  it('enqueues thousands of rows in batched inserts without losing order', async () => {
    const venueId = randomUUID();
    await dataSource.query(
      `INSERT INTO venues (id, locality_id) VALUES ('${venueId}', '${randomUUID()}')`,
    );
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const rows = Array.from({ length: 1050 }, (_, index) => {
      const day = String((index % 28) + 1).padStart(2, '0');
      return concertRow(randomUUID(), {
        venueId,
        name: `Bulk ${index}`,
        startDate: `2027-01-${day}`,
        endDate: null,
      });
    });
    await importsService.addRows(created.id, ownerId, rows);
    await validationService.validateImport(created.id, ownerId);

    const started = await executionService.startExecution(created.id, ownerId);
    expect(started.totalItems).toBe(1050);

    const counted = (await dataSource.query(
      `SELECT COUNT(*)::integer AS total,
              COUNT(DISTINCT input_index)::integer AS distinct_indexes,
              MIN(input_index)::integer AS first_index,
              MAX(input_index)::integer AS last_index
       FROM async_job_items WHERE job_id = '${started.jobId}'`,
    )) as Array<{
      total: number;
      distinct_indexes: number;
      first_index: number;
      last_index: number;
    }>;
    expect(counted[0]).toMatchObject({
      total: 1050,
      distinct_indexes: 1050,
      first_index: 0,
      last_index: 1049,
    });
    await jobsService.cancelJob(started.jobId);
  });

  it('reconciles a stuck import whose job can no longer run', async () => {
    const venueId = randomUUID();
    await dataSource.query(
      `INSERT INTO venues (id, locality_id) VALUES ('${venueId}', '${randomUUID()}')`,
    );
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const clientRowId = randomUUID();
    await importsService.addRows(created.id, ownerId, [
      concertRow(clientRowId, { venueId }),
    ]);
    await validationService.validateImport(created.id, ownerId);
    const started = await executionService.startExecution(created.id, ownerId);
    await dataSource.query(
      `UPDATE async_jobs
       SET attempt_count = max_attempts,
           locked_until = clock_timestamp() - INTERVAL '1 second'
       WHERE id = '${started.jobId}'`,
    );

    const report = await executionService.reconcileImport(created.id, ownerId);

    expect(report.jobStatus).toBe('failed');
    expect(report.importStatusAfter).toBe('failed');
    expect(report.actions).toEqual(
      expect.arrayContaining(['exhausted-failed', 'failed-stuck']),
    );
    const stored = await importsService.getImport(created.id, ownerId);
    expect(stored.status).toBe('failed');
    const row = await importsService.getRow(created.id, clientRowId, ownerId);
    expect(row.status).toBe('pending');
  });

  it('distinguishes exact duplicates from venue-date conflicts', async () => {
    const venueId = randomUUID();
    const localityId = randomUUID();
    const artistId = randomUUID();
    const existingEventId = randomUUID();
    await dataSource.query(
      `INSERT INTO venues (id, locality_id) VALUES ('${venueId}', '${localityId}')`,
    );
    await dataSource.query(`INSERT INTO artists (id) VALUES ('${artistId}')`);
    await dataSource.query(
      `INSERT INTO events (id, type, name, start_date, venue_id)
       VALUES ('${existingEventId}', 'concert', 'Same Night', '2026-06-01', '${venueId}')`,
    );
    await dataSource.query(
      `INSERT INTO event_artists (id, event_id, artist_id, name, position)
       VALUES ('${randomUUID()}', '${existingEventId}', '${artistId}', 'Band', 1)`,
    );
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const duplicateRowId = randomUUID();
    const conflictRowId = randomUUID();
    await importsService.addRows(created.id, ownerId, [
      concertRow(duplicateRowId, {
        venueId,
        name: 'Same Night',
        lineup: [{ name: 'Band', artistId }],
      }),
      concertRow(conflictRowId, {
        venueId,
        name: 'Same Night',
        lineup: [{ name: 'Band' }],
      }),
    ]);
    await validationService.validateImport(created.id, ownerId);
    await executionService.startExecution(created.id, ownerId);

    const before = await countEvents();
    const [worker] = workers(1);
    if (!worker) throw new Error('unreachable');
    await worker.processBatch();

    const duplicate = await importsService.getRow(
      created.id,
      duplicateRowId,
      ownerId,
    );
    expect(duplicate.status).toBe('conflict');
    expect(duplicate.reasonCode).toBe('DUPLICATE_CONCERT');
    const conflict = await importsService.getRow(
      created.id,
      conflictRowId,
      ownerId,
    );
    expect(conflict.status).toBe('conflict');
    expect(conflict.reasonCode).toBe('VENUE_DATE_CONFLICT');
    expect(await countEvents()).toBe(before);
  });
});
