import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { AsyncJobsService } from 'src/async-jobs/async-jobs.service';
import { AsyncJobHandlerRegistry } from 'src/async-jobs/registry/async-job-handler-registry.service';
import { AsyncJobsWorker } from 'src/async-jobs/workers/async-jobs.worker';
import { CreateAsyncJobs1798200000000 } from '../../../../migrations/1798200000000-CreateAsyncJobs';
import { CreateCatalogImports1798300000000 } from '../../../../migrations/1798300000000-CreateCatalogImports';
import { CreateCatalogImportGeo1798400000000 } from '../../../../migrations/1798400000000-CreateCatalogImportGeo';
import { CreateEventSources1798500000000 } from '../../../../migrations/1798500000000-CreateEventSources';
import { CatalogImportAdvancedManagement1798600000000 } from '../../../../migrations/1798600000000-CatalogImportAdvancedManagement';
import { AddReconcileCatalogImportAction1798700000000 } from '../../../../migrations/1798700000000-AddReconcileCatalogImportAction';
import { CatalogImportsService } from '../../persistence/catalog-imports.service';
import { ImportRowReceiptsService } from '../../receipts/import-row-receipts.service';
import { ImportValidationService } from '../import-validation.service';
import { CatalogImportExecutionService } from '../execution/catalog-import-execution.service';
import { CatalogImportExecutionHandler } from '../execution/catalog-import-execution.handler';
import { CatalogImportGeoService } from '../geography/catalog-import-geo.service';
import { CatalogImportGeoHandler } from '../geography/catalog-import-geo.handler';
import { CatalogImportMetricsService } from '../metrics/catalog-import-metrics.service';
import { NominatimGeocoderService } from '../../../venues/localities/nominatim-geocoder.service';

const enabled = process.env.CATALOG_IMPORT_PG_INTEGRATION === '1';
const integrationSuite = enabled ? describe : describe.skip;

jest.setTimeout(1_200_000);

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
      'Catalog import load PostgreSQL requires loopback PostgreSQL and a DB_NAME starting with i1_11b_.',
    );
  }
}

const VENUE_COUNT = 100;
const ADD_ROWS_CHUNK = 500;
const BASE_DATE_MS = new Date('2027-01-01T00:00:00.000Z').getTime();

function isoDate(days: number): string {
  return new Date(BASE_DATE_MS + days * 86_400_000).toISOString().slice(0, 10);
}

integrationSuite('Catalog import load PostgreSQL', () => {
  let adminDataSource: DataSource;
  let dataSource: DataSource;
  let schemaName: string;
  const ownerId = randomUUID();

  let importsService: CatalogImportsService;
  let executionService: CatalogImportExecutionService;
  let validationService: ImportValidationService;
  let metricsService: CatalogImportMetricsService;
  let geoService: CatalogImportGeoService;
  let jobsService: AsyncJobsService;
  let executionHandler: CatalogImportExecutionHandler;
  let geoHandler: CatalogImportGeoHandler;
  let fetchSpy: jest.SpyInstance;

  let venueIds: string[] = [];
  let geoRegionId = '';

  function workers(count: number, geo: boolean): AsyncJobsWorker[] {
    return Array.from({ length: count }, () => {
      const registry = new AsyncJobHandlerRegistry();
      registry.register(geo ? geoHandler : executionHandler);
      return new AsyncJobsWorker(new ConfigService({}), jobsService, registry);
    });
  }

  async function countEvents(): Promise<number> {
    const rows = (await dataSource.query(
      `SELECT COUNT(*)::integer AS count FROM events`,
    )) as Array<{ count: number }>;
    return rows[0]?.count ?? 0;
  }

  async function countDuplicateSlots(): Promise<number> {
    const rows = (await dataSource.query(
      `SELECT COUNT(*)::integer AS count FROM (
         SELECT venue_id, start_date
         FROM events
         GROUP BY venue_id, start_date
         HAVING COUNT(*) > 1
       ) AS dup`,
    )) as Array<{ count: number }>;
    return rows[0]?.count ?? 0;
  }

  async function bulkInsert(
    table: string,
    columns: string,
    values: string[],
  ): Promise<void> {
    for (let start = 0; start < values.length; start += ADD_ROWS_CHUNK) {
      const chunk = values.slice(start, start + ADD_ROWS_CHUNK);
      await dataSource.query(
        `INSERT INTO ${table} (${columns}) VALUES ${chunk.join(', ')}`,
      );
    }
  }

  async function runLoadScenario(
    label: string,
    size: number,
    dateOffsetDays: number,
    workerCount: number,
  ): Promise<void> {
    const eventsBefore = await countEvents();
    const scenarioTag = `${label}-${size}`;

    let mark = Date.now();
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });

    const rows: Array<{ clientRowId: string; raw: Record<string, unknown> }> =
      [];
    for (let index = 0; index < size; index += 1) {
      rows.push({
        clientRowId: randomUUID(),
        raw: {
          type: 'concert',
          lineup: [{ name: 'Load Band' }],
          startDate: isoDate(dateOffsetDays + Math.floor(index / VENUE_COUNT)),
          city: 'Load City',
          venueId: venueIds[index % VENUE_COUNT],
        },
      });
    }
    for (let start = 0; start < rows.length; start += ADD_ROWS_CHUNK) {
      await importsService.addRows(
        created.id,
        ownerId,
        rows.slice(start, start + ADD_ROWS_CHUNK),
      );
    }
    const appendMs = Date.now() - mark;

    mark = Date.now();
    const summary = await validationService.validateImport(created.id, ownerId);
    const validateMs = Date.now() - mark;
    expect(summary).toMatchObject({ status: 'ready', validRows: size });

    mark = Date.now();
    const prepared = await geoService.prepareGeo(created.id, ownerId);
    const geoPrepareMs = Date.now() - mark;
    expect(prepared.reusedKeys).toBe(VENUE_COUNT);
    expect(prepared.enqueuedKeys).toBe(0);

    mark = Date.now();
    const started = await executionService.startExecution(created.id, ownerId);
    const enqueueMs = Date.now() - mark;
    expect(started).toMatchObject({ status: 'queued', totalItems: size });

    mark = Date.now();
    const pool = workers(workerCount, false);
    let rounds = 0;
    for (;;) {
      rounds += 1;
      const worker = pool[(rounds - 1) % pool.length];
      if (!worker) throw new Error('unreachable');
      await worker.processBatch();
      const stored = await importsService.getImport(created.id, ownerId);
      if (
        stored.status === 'succeeded' ||
        stored.status === 'partially_succeeded' ||
        stored.status === 'failed' ||
        stored.status === 'cancelled'
      ) {
        break;
      }
      if (rounds > 50) throw new Error(`${scenarioTag} did not finish`);
    }
    const executionMs = Date.now() - mark;

    const stored = await importsService.getImport(created.id, ownerId);
    expect(stored.status).toBe('succeeded');
    expect(stored.progress).toMatchObject({
      total: size,
      created: size,
      processed: size,
    });
    expect(await countEvents()).toBe(eventsBefore + size);
    expect(await countDuplicateSlots()).toBe(0);
    const reconciled = await importsService.reconcileCounters(
      created.id,
      ownerId,
    );
    expect(reconciled.fixed).toBe(false);

    const metrics = await metricsService.getMetrics(created.id, ownerId);
    expect(metrics.rates.processed).toBe(size);
    expect(metrics.outcomes).toEqual([
      { status: 'created', reasonCode: null, rows: size },
    ]);

    console.log(
      JSON.stringify({
        scenario: scenarioTag,
        appendMs,
        validateMs,
        geoPrepareMs,
        enqueueMs,
        executionMs,
        rounds,
        rowsPerSecond: executionMs > 0 ? size / (executionMs / 1000) : null,
      }),
    );
  }

  beforeAll(async () => {
    assertIsolatedTarget();
    schemaName = `i1_11b_load_${randomUUID().replaceAll('-', '')}`;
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
        `CREATE TABLE country (id uuid PRIMARY KEY, name varchar(255) NOT NULL, "isoCode" varchar(50))`,
      );
      await runner.query(
        `CREATE TABLE administrative_regions (
           id uuid PRIMARY KEY,
           name varchar(150) NOT NULL,
           name_normalized varchar(180) NOT NULL DEFAULT '',
           code varchar(32),
           country_id uuid NOT NULL,
           created_at timestamptz NOT NULL DEFAULT now(),
           updated_at timestamptz NOT NULL DEFAULT now()
         )`,
      );
      await runner.query(
        `CREATE TABLE localities (
           id uuid PRIMARY KEY,
           name varchar(150) NOT NULL,
           name_normalized varchar(180) NOT NULL DEFAULT '',
           province varchar(150),
           province_normalized varchar(180) NOT NULL DEFAULT '',
           administrative_region_id uuid NOT NULL,
           latitude double precision,
           longitude double precision,
           osm_type varchar(16),
           osm_id varchar(32),
           created_at timestamptz NOT NULL DEFAULT now(),
           updated_at timestamptz NOT NULL DEFAULT now()
         )`,
      );
      await runner.query(
        `CREATE TABLE venues (id uuid PRIMARY KEY, locality_id uuid)`,
      );
      await runner.query(
        `CREATE TABLE locality_geocoding_rate_limit (
           id smallint NOT NULL PRIMARY KEY,
           last_request_at timestamptz
         )`,
      );
      await runner.query(
        `INSERT INTO locality_geocoding_rate_limit (id, last_request_at) VALUES (1, NULL)`,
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
      await new CreateCatalogImportGeo1798400000000().up(runner);
      await new CreateEventSources1798500000000().up(runner);
      await new CatalogImportAdvancedManagement1798600000000().up(runner);
      await new AddReconcileCatalogImportAction1798700000000().up(runner);
      await runner.commitTransaction();
    } catch (error) {
      await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }

    const countryId = randomUUID();
    const regionId = randomUUID();
    geoRegionId = regionId;
    await dataSource.query(
      `INSERT INTO country (id, name) VALUES ('${countryId}', 'Spain')`,
    );
    await dataSource.query(
      `INSERT INTO administrative_regions (id, name, name_normalized, country_id)
       VALUES ('${regionId}', 'Basque Country', 'basque country', '${countryId}')`,
    );
    const localityValues: string[] = [];
    const localityIds: string[] = [];
    for (let index = 0; index < VENUE_COUNT; index += 1) {
      const id = randomUUID();
      localityIds.push(id);
      localityValues.push(
        `('${id}', 'Load Town ${index}', 'load town ${index}', '${regionId}', 43.26, -2.93)`,
      );
    }
    await bulkInsert(
      'localities',
      'id, name, name_normalized, administrative_region_id, latitude, longitude',
      localityValues,
    );
    const generatedVenueIds = localityIds.map(() => randomUUID());
    await bulkInsert(
      'venues',
      'id, locality_id',
      generatedVenueIds.map(
        (venueId, index) => `('${venueId}', '${localityIds[index]}')`,
      ),
    );
    venueIds = generatedVenueIds;
    expect(venueIds).toHaveLength(VENUE_COUNT);

    importsService = new CatalogImportsService(dataSource);
    const receiptsService = new ImportRowReceiptsService(dataSource);
    jobsService = new AsyncJobsService(dataSource);
    executionService = new CatalogImportExecutionService(
      importsService,
      jobsService,
    );
    validationService = new ImportValidationService(importsService);
    geoService = new CatalogImportGeoService(
      dataSource,
      importsService,
      jobsService,
    );
    metricsService = new CatalogImportMetricsService(
      dataSource,
      importsService,
      executionService,
      geoService,
    );
    executionHandler = new CatalogImportExecutionHandler(
      new AsyncJobHandlerRegistry(),
      importsService,
      receiptsService,
      executionService,
    );
    geoHandler = new CatalogImportGeoHandler(
      new AsyncJobHandlerRegistry(),
      dataSource,
      new NominatimGeocoderService(dataSource, new ConfigService({})),
      geoService,
    );
    fetchSpy = jest.spyOn(globalThis, 'fetch');
  });

  afterAll(async () => {
    fetchSpy?.mockRestore();
    await dataSource?.destroy();
    if (adminDataSource?.isInitialized) {
      await adminDataSource.query(
        `DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`,
      );
      await adminDataSource.destroy();
    }
  });

  it('imports 1,000 rows with one worker', async () => {
    await runLoadScenario('single-worker', 1_000, 0, 1);
  });

  it('imports 5,000 rows with two workers', async () => {
    await runLoadScenario('two-workers', 5_000, 1_000, 2);
  });

  it('imports 10,000 rows with one worker', async () => {
    await runLoadScenario('single-worker', 10_000, 6_000, 1);
  });

  it('geocodes new localities without repeating provider requests', async () => {
    const keyCount = 30;
    const rowsPerKey = 10;
    fetchSpy.mockImplementation(async (url: URL) => {
      const queryText = new URL(url).searchParams.get('q') ?? 'place';
      const parts = queryText.split(',').map((part) => part.trim());
      const slug = parts[0] || 'place';
      return {
        ok: true,
        json: async () => [
          {
            name: slug,
            lat: '43.100',
            lon: '-2.100',
            osm_type: 'relation',
            osm_id: 9000,
            address: {
              city: slug,
              county: parts[1] || slug,
              country: 'Spain',
            },
            namedetails: { name: slug },
          },
        ],
      } as Response;
    });

    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const rows: Array<{ clientRowId: string; raw: Record<string, unknown> }> =
      [];
    for (let key = 0; key < keyCount; key += 1) {
      for (let copy = 0; copy < rowsPerKey; copy += 1) {
        rows.push({
          clientRowId: randomUUID(),
          raw: {
            city: `GeoCity${key}`,
            province: `GeoProv${key}`,
            administrativeRegionId: geoRegionId,
          },
        });
      }
    }
    for (let start = 0; start < rows.length; start += ADD_ROWS_CHUNK) {
      await importsService.addRows(
        created.id,
        ownerId,
        rows.slice(start, start + ADD_ROWS_CHUNK),
      );
    }

    const mark = Date.now();
    const prepared = await geoService.prepareGeo(created.id, ownerId);
    const prepareMs = Date.now() - mark;
    expect(prepared.totalKeys).toBe(keyCount);

    const [worker] = workers(1, true);
    if (!worker) throw new Error('unreachable');
    const runMark = Date.now();
    await worker.processBatch();
    const runMs = Date.now() - runMark;

    const status = await geoService.getGeoStatus(created.id, ownerId);
    expect(status?.finished).toBe(true);
    expect(status?.outcomes['resolved']).toBe(keyCount);
    expect(fetchSpy).toHaveBeenCalledTimes(keyCount);

    console.log(
      JSON.stringify({
        scenario: 'geo-new-keys',
        keys: keyCount,
        rows: rows.length,
        prepareMs,
        runMs,
      }),
    );
  });
});
