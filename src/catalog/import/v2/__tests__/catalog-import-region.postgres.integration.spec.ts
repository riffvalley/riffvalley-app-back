import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { AsyncJobsService } from 'src/async-jobs/async-jobs.service';
import { AsyncJobHandlerRegistry } from 'src/async-jobs/registry/async-job-handler-registry.service';
import { AsyncJobsWorker } from 'src/async-jobs/workers/async-jobs.worker';
import { CreateAsyncJobs1798200000000 } from '../../../../migrations/1798200000000-CreateAsyncJobs';
import { CreateCatalogImports1798300000000 } from '../../../../migrations/1798300000000-CreateCatalogImports';
import { CreateCatalogImportGeo1798400000000 } from '../../../../migrations/1798400000000-CreateCatalogImportGeo';
import {
  CatalogImportRowConflictError,
  CatalogImportsService,
} from '../../persistence/catalog-imports.service';
import { ImportValidationService } from '../import-validation.service';
import { CatalogImportGeoService } from '../geography/catalog-import-geo.service';
import { CatalogImportGeoHandler } from '../geography/catalog-import-geo.handler';
import { NominatimGeocoderService } from 'src/catalog/venues/localities/nominatim-geocoder.service';

const enabled = process.env.CATALOG_IMPORT_PG_INTEGRATION === '1';
const integrationSuite = enabled ? describe : describe.skip;

function concertRow(clientRowId: string, raw: Record<string, unknown>) {
  return {
    clientRowId,
    raw: {
      type: 'concert',
      name: null,
      lineup: [{ name: 'Band' }],
      startDate: '2026-06-01',
      endDate: null,
      city: 'Villanueva',
      province: null,
      region: null,
      localityId: null,
      administrativeRegionId: null,
      venueId: null,
      venue: null,
      tourId: null,
      price: null,
      otherInfo: null,
      ...raw,
    },
    normalized: null,
    provenance: null,
  };
}

integrationSuite('catalog import textual region PostgreSQL', () => {
  let adminDataSource: DataSource | undefined;
  let dataSource: DataSource | undefined;
  let schemaName = '';
  let importsService: CatalogImportsService;
  let jobsService: AsyncJobsService;
  let validationService: ImportValidationService;
  let geoService: CatalogImportGeoService;
  let geoHandler: CatalogImportGeoHandler;
  let fetchSpy: jest.SpyInstance;
  const ownerId = randomUUID();

  let spainId = '';
  let portugalId = '';
  let vascoId = '';
  let catalunaId = '';
  let galiciaEsId = '';
  let galiciaPtId = '';
  let villanuevaVascoId = '';
  let villanuevaCatalunaId = '';

  async function countLocalities(): Promise<number> {
    const rows = (await dataSource?.query(
      `SELECT COUNT(*)::integer AS count FROM localities`,
    )) as Array<{ count: number }>;
    return rows[0]?.count ?? 0;
  }

  async function cacheStatus(key: string): Promise<string | null> {
    const rows = (await dataSource?.query(
      `SELECT status FROM geo_lookup_cache WHERE key = $1`,
      [key],
    )) as Array<{ status: string }>;
    return rows[0]?.status ?? null;
  }

  async function cacheLocality(key: string): Promise<string | null> {
    const rows = (await dataSource?.query(
      `SELECT locality_id FROM geo_lookup_cache WHERE key = $1`,
      [key],
    )) as Array<{ locality_id: string | null }>;
    return rows[0]?.locality_id ?? null;
  }

  function workers(count: number): AsyncJobsWorker[] {
    return Array.from({ length: count }, () => {
      const registry = new AsyncJobHandlerRegistry();
      registry.register(geoHandler);
      return new AsyncJobsWorker(new ConfigService({}), jobsService, registry);
    });
  }

  beforeAll(async () => {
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
    schemaName = `zz_region_${randomUUID().replaceAll('-', '')}`;
    await adminDataSource.query(`CREATE SCHEMA "${schemaName}"`);
    dataSource = new DataSource({
      ...connectionOptions,
      schema: schemaName,
      entities: ['src/**/*.entity.ts'],
      extra: { max: 4, options: `-c search_path=${schemaName},public` },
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

    spainId = randomUUID();
    portugalId = randomUUID();
    vascoId = randomUUID();
    catalunaId = randomUUID();
    galiciaEsId = randomUUID();
    galiciaPtId = randomUUID();
    villanuevaVascoId = randomUUID();
    villanuevaCatalunaId = randomUUID();
    await dataSource.query(
      `INSERT INTO country (id, name) VALUES ('${spainId}', 'Spain'), ('${portugalId}', 'Portugal')`,
    );
    await dataSource.query(
      `INSERT INTO administrative_regions (id, name, name_normalized, country_id) VALUES
       ('${vascoId}', 'Pais Vasco', 'pais vasco', '${spainId}'),
       ('${catalunaId}', 'Cataluna', 'cataluna', '${spainId}'),
       ('${galiciaEsId}', 'Galicia', 'galicia', '${spainId}'),
       ('${galiciaPtId}', 'Galicia', 'galicia', '${portugalId}')`,
    );
    await dataSource.query(
      `INSERT INTO localities (id, name, name_normalized, administrative_region_id) VALUES
       ('${villanuevaVascoId}', 'Villanueva', 'villanueva', '${vascoId}'),
       ('${villanuevaCatalunaId}', 'Villanueva', 'villanueva', '${catalunaId}')`,
    );

    const config = new ConfigService({});
    importsService = new CatalogImportsService(dataSource);
    jobsService = new AsyncJobsService(dataSource);
    validationService = new ImportValidationService(importsService);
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

  it('persists and recovers the textual region', async () => {
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const clientRowId = randomUUID();
    await importsService.addRows(created.id, ownerId, [
      concertRow(clientRowId, { city: 'Bilbao', region: 'Pais Vasco' }),
    ]);

    const row = await importsService.getRow(created.id, clientRowId, ownerId);
    expect(row.raw['region']).toBe('Pais Vasco');
    expect(row.contentHash).toEqual(expect.any(String));
  });

  it('treats a region change as a conflicting replay, not an identical one', async () => {
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const clientRowId = randomUUID();
    await importsService.addRows(created.id, ownerId, [
      concertRow(clientRowId, { city: 'Bilbao', region: 'Pais Vasco' }),
    ]);

    await expect(
      importsService.addRows(created.id, ownerId, [
        concertRow(clientRowId, { city: 'Bilbao', region: 'Cataluna' }),
      ]),
    ).rejects.toBeInstanceOf(CatalogImportRowConflictError);

    const replayed = await importsService.addRows(created.id, ownerId, [
      concertRow(clientRowId, { city: 'Bilbao', region: 'Pais Vasco' }),
    ]);
    expect(replayed[0]).toMatchObject({ clientRowId, replayed: true });
  });

  it('recalculates the hash when the region is edited', async () => {
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const clientRowId = randomUUID();
    await importsService.addRows(created.id, ownerId, [
      concertRow(clientRowId, { city: 'Bilbao', region: 'Pais Vasco' }),
    ]);
    const before = await importsService.getRow(
      created.id,
      clientRowId,
      ownerId,
    );

    const updated = await importsService.editRow(
      created.id,
      clientRowId,
      ownerId,
      { raw: { ...before.raw, region: 'Cataluna' } },
    );

    expect(updated.raw['region']).toBe('Cataluna');
    expect(updated.contentHash).not.toBe(before.contentHash);
  });

  it('keeps rows without region on the legacy place key', async () => {
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    await importsService.addRows(created.id, ownerId, [
      concertRow(randomUUID(), { city: 'Bilbao', province: 'Bizkaia' }),
    ]);

    const prepared = await geoService.prepareGeo(created.id, ownerId);

    expect(prepared.totalKeys).toBe(1);
    const runs = (await dataSource?.query(
      `SELECT keys FROM catalog_import_geo_runs WHERE import_id = $1`,
      [created.id],
    )) as Array<{ keys: string[] }>;
    expect(runs[0]?.keys).toEqual(['place:bilbao:bizkaia:']);
  });

  it('validates rows with region like any other row', async () => {
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    await importsService.addRows(created.id, ownerId, [
      concertRow(randomUUID(), { city: 'Bilbao', region: 'Pais Vasco' }),
    ]);

    const summary = await validationService.validateImport(created.id, ownerId);

    expect(summary.status).toBe('ready');
    expect(summary.validRows).toBe(1);
    expect(summary.invalidRows).toBe(0);
  });

  it('disambiguates same-name localities with the textual region', async () => {
    fetchSpy.mockImplementation(async () => {
      return {
        ok: true,
        json: async () => [
          {
            name: 'Villanueva',
            lat: '43.100',
            lon: '-2.100',
            osm_type: 'node',
            osm_id: 7001,
            address: {
              city: 'Villanueva',
              state: 'Pais Vasco',
              country: 'Spain',
            },
            namedetails: { name: 'Villanueva' },
          },
        ],
      } as Response;
    });
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    await importsService.addRows(created.id, ownerId, [
      concertRow(randomUUID(), {
        city: 'Villanueva',
        region: 'Pais Vasco',
      }),
    ]);
    const localitiesBefore = await countLocalities();

    const prepared = await geoService.prepareGeo(created.id, ownerId);
    expect(prepared.totalKeys).toBe(1);
    const [worker] = workers(1);
    if (!worker) throw new Error('unreachable');
    await worker.processBatch();

    const key = 'place:villanueva:::pais vasco';
    expect(await cacheStatus(key)).toBe('resolved');
    expect(await cacheLocality(key)).toBe(villanuevaVascoId);
    expect(await countLocalities()).toBe(localitiesBefore);
    const status = await geoService.getGeoStatus(created.id, ownerId);
    expect(status?.finished).toBe(true);
  });

  it('requires review when the textual region is ambiguous', async () => {
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    await importsService.addRows(created.id, ownerId, [
      concertRow(randomUUID(), { city: 'Santiago', region: 'Galicia' }),
    ]);

    const prepared = await geoService.prepareGeo(created.id, ownerId);
    expect(prepared.totalKeys).toBe(1);
    const [worker] = workers(1);
    if (!worker) throw new Error('unreachable');
    await worker.processBatch();

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await cacheStatus('place:santiago:::galicia')).toBe('needs_review');
    const status = await geoService.getGeoStatus(created.id, ownerId);
    expect(status?.finished).toBe(true);
    expect(status?.outcomes['needs_review']).toBe(1);
  });
});
