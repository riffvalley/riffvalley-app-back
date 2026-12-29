import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { AsyncJobsService } from 'src/async-jobs/async-jobs.service';
import { AsyncJobHandlerRegistry } from 'src/async-jobs/registry/async-job-handler-registry.service';
import { AsyncJobsWorker } from 'src/async-jobs/workers/async-jobs.worker';
import { CreateAsyncJobs1798200000000 } from '../../../../migrations/1798200000000-CreateAsyncJobs';
import { CreateCatalogImports1798300000000 } from '../../../../migrations/1798300000000-CreateCatalogImports';
import { CreateCatalogImportGeo1798400000000 } from '../../../../migrations/1798400000000-CreateCatalogImportGeo';
import { NominatimGeocoderService } from '../../../venues/localities/nominatim-geocoder.service';
import { CatalogImportsService } from '../../persistence/catalog-imports.service';
import { CatalogImportGeoService } from '../geography/catalog-import-geo.service';
import { CatalogImportGeoHandler } from '../geography/catalog-import-geo.handler';

const enabled = process.env.CATALOG_IMPORT_GEO_PG_INTEGRATION === '1';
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
      'Catalog import geo PostgreSQL integration requires loopback PostgreSQL and a DB_NAME starting with i1_11b_.',
    );
  }
}

function transientvilleResult() {
  return [
    {
      name: 'Transientville',
      lat: '43.100',
      lon: '-2.100',
      osm_type: 'node',
      osm_id: 999,
      address: {
        city: 'Transientville',
        county: 'Bizkaia',
        state: 'Basque Country',
        country: 'Spain',
      },
      namedetails: { name: 'Transientville' },
    },
  ];
}

function bilbaoResult() {
  return [
    {
      name: 'Bilbao',
      lat: '43.263',
      lon: '-2.935',
      osm_type: 'relation',
      osm_id: 123,
      address: {
        city: 'Bilbao',
        province: 'Bizkaia',
        state: 'Basque Country',
        country: 'Spain',
      },
      namedetails: { name: 'Bilbao' },
    },
  ];
}

integrationSuite('Catalog import geography PostgreSQL', () => {
  let adminDataSource: DataSource;
  let dataSource: DataSource;
  let schemaName: string;
  const ownerId = randomUUID();

  let importsService: CatalogImportsService;
  let jobsService: AsyncJobsService;
  let geoService: CatalogImportGeoService;
  let geoHandler: CatalogImportGeoHandler;
  let fetchSpy: jest.SpyInstance;

  let countryId: string;
  let regionId: string;
  let bilbaoId: string;
  let madridId: string;
  let venueId: string;

  async function localityCount(): Promise<number> {
    const rows = (await dataSource.query(
      `SELECT COUNT(*)::integer AS count FROM localities`,
    )) as Array<{ count: number }>;
    return rows[0]?.count ?? 0;
  }

  async function cacheStatus(key: string): Promise<string | null> {
    const rows = (await dataSource.query(
      `SELECT status FROM geo_lookup_cache WHERE key = $1`,
      [key],
    )) as Array<{ status: string }>;
    return rows[0]?.status ?? null;
  }

  function workers(count: number): AsyncJobsWorker[] {
    return Array.from({ length: count }, () => {
      const registry = new AsyncJobHandlerRegistry();
      registry.register(geoHandler);
      return new AsyncJobsWorker(new ConfigService({}), jobsService, registry);
    });
  }

  beforeAll(async () => {
    assertIsolatedTarget();
    schemaName = `i1_11b_geo_${randomUUID().replaceAll('-', '')}`;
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
        `CREATE TABLE locality_geocoding_rate_limit (
           id smallint NOT NULL PRIMARY KEY,
           last_request_at timestamptz
         )`,
      );
      await runner.query(
        `INSERT INTO locality_geocoding_rate_limit (id, last_request_at) VALUES (1, NULL)`,
      );
      await runner.query(`INSERT INTO users (id) VALUES ('${ownerId}')`);
      await new CreateAsyncJobs1798200000000().up(runner);
      await new CreateCatalogImports1798300000000().up(runner);
      await new CreateCatalogImportGeo1798400000000().up(runner);
      await runner.commitTransaction();
    } catch (error) {
      await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }

    countryId = randomUUID();
    regionId = randomUUID();
    bilbaoId = randomUUID();
    madridId = randomUUID();
    venueId = randomUUID();
    await dataSource.query(
      `INSERT INTO country (id, name) VALUES ('${countryId}', 'Spain')`,
    );
    await dataSource.query(
      `INSERT INTO administrative_regions (id, name, name_normalized, country_id)
       VALUES ('${regionId}', 'Basque Country', 'basque country', '${countryId}')`,
    );
    await dataSource.query(
      `INSERT INTO localities (id, name, name_normalized, province, province_normalized, administrative_region_id)
       VALUES ('${bilbaoId}', 'Bilbao', 'bilbao', 'Bizkaia', 'bizkaia', '${regionId}')`,
    );
    await dataSource.query(
      `INSERT INTO localities (id, name, name_normalized, province, province_normalized, administrative_region_id, latitude, longitude)
       VALUES ('${madridId}', 'Madrid', 'madrid', 'Madrid', 'madrid', '${regionId}', 40.41, -3.7)`,
    );
    await dataSource.query(
      `INSERT INTO venues (id, locality_id) VALUES ('${venueId}', '${bilbaoId}')`,
    );

    const config = new ConfigService({});
    importsService = new CatalogImportsService(dataSource);
    jobsService = new AsyncJobsService(dataSource);
    geoService = new CatalogImportGeoService(
      dataSource,
      importsService,
      jobsService,
    );
    geoHandler = new CatalogImportGeoHandler(
      new AsyncJobHandlerRegistry(),
      dataSource,
      new NominatimGeocoderService(dataSource, config),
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

  beforeEach(() => {
    fetchSpy.mockReset();
  });

  it('prepares distinct localities once and reuses results', async () => {
    fetchSpy.mockImplementation(async (url: URL) => {
      const query = new URL(url).searchParams.get('q') ?? '';
      if (query.startsWith('Bilbao')) {
        return { ok: true, json: async () => bilbaoResult() } as Response;
      }
      return { ok: true, json: async () => [] } as Response;
    });
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    await importsService.addRows(created.id, ownerId, [
      {
        clientRowId: randomUUID(),
        raw: { city: 'Bilbao', province: 'Bizkaia' },
      },
      {
        clientRowId: randomUUID(),
        raw: { city: 'bilbao', province: 'bizkaia' },
      },
      { clientRowId: randomUUID(), raw: { venueId } },
      { clientRowId: randomUUID(), raw: { localityId: madridId } },
      {
        clientRowId: randomUUID(),
        raw: {
          city: 'Nowhere',
          administrativeRegionId: regionId,
        },
      },
      { clientRowId: randomUUID(), raw: { type: 'concert' } },
    ]);

    const prepared = await geoService.prepareGeo(created.id, ownerId);
    expect(prepared.totalKeys).toBe(3);

    const [worker] = workers(1);
    if (!worker) throw new Error('unreachable');
    await worker.processBatch();

    const bilbao = (await dataSource.query(
      `SELECT latitude, longitude FROM localities WHERE id = '${bilbaoId}'`,
    )) as Array<{ latitude: number; longitude: number }>;
    expect(bilbao[0]?.latitude).toBeCloseTo(43.263);
    expect(await cacheStatus(`locality:${bilbaoId}`)).toBe('resolved');
    expect(await cacheStatus(`locality:${madridId}`)).toBe('resolved');
    const status = await geoService.getGeoStatus(created.id, ownerId);
    expect(status?.outcomes['resolved']).toBe(2);
    expect(status?.outcomes['not_found']).toBe(1);
    expect(await localityCount()).toBe(2);

    const replayed = await geoService.prepareGeo(created.id, ownerId);
    expect(replayed).toMatchObject({ totalKeys: 0, jobId: null });
  });

  it('recovers a transient provider failure on retry', async () => {
    const transientLocId = randomUUID();
    await dataSource.query(
      `INSERT INTO localities (id, name, name_normalized, province, province_normalized, administrative_region_id)
       VALUES ('${transientLocId}', 'Transientville', 'transientville', 'Bizkaia', 'bizkaia', '${regionId}')`,
    );
    fetchSpy.mockImplementation(async () => {
      throw new Error('connection reset');
    });
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const key = `locality:${transientLocId}`;
    await importsService.addRows(created.id, ownerId, [
      { clientRowId: randomUUID(), raw: { localityId: transientLocId } },
    ]);
    await geoService.prepareGeo(created.id, ownerId);
    const job = await jobsService.getJob(
      (await geoService.getGeoStatus(created.id, ownerId))?.job?.id ?? '',
    );
    if (!job) throw new Error('Expected a geo job');
    const items = await jobsService.listJobItems(job.id);
    const item = items[0];
    if (!item) throw new Error('Expected a geo item');

    await expect(
      geoHandler.handleItem({
        jobId: job.id,
        kind: 'catalog-import-geo',
        jobPayload: {},
        itemId: item.id,
        inputIndex: item.inputIndex,
        itemPayload: item.payload,
        attemptCount: 1,
        workerId: 'worker-a',
      }),
    ).rejects.toThrow('Nominatim temporarily unavailable');
    expect(await cacheStatus(key)).toBe('transient_error');

    await dataSource.query(
      `UPDATE geo_lookup_cache SET next_retry_at = clock_timestamp() - INTERVAL '1 second' WHERE key = $1`,
      [key],
    );
    fetchSpy.mockImplementation(async () => {
      return { ok: true, json: async () => transientvilleResult() } as Response;
    });
    await geoHandler.handleItem({
      jobId: job.id,
      kind: 'catalog-import-geo',
      jobPayload: {},
      itemId: item.id,
      inputIndex: item.inputIndex,
      itemPayload: item.payload,
      attemptCount: 2,
      workerId: 'worker-a',
    });
    expect(await cacheStatus(key)).toBe('resolved');
  });
});
