import { randomUUID } from 'node:crypto';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { ImportEntityResolversService } from '../../catalog/import/resolution/import-entity-resolvers.service';
import { ImportRowReceiptsService } from '../../catalog/import/receipts/import-row-receipts.service';
import { NominatimGeocoderService } from '../../catalog/venues/localities/nominatim-geocoder.service';
import { VenuesService } from '../../catalog/venues/venues.service';
import { Locality } from '../../catalog/venues/entities/locality.entity';
import { Venue } from '../../catalog/venues/entities/venue.entity';
import { MaterializeBatchService } from '../materialize-batch.service';

const enabled = process.env.BACK10B_PG_INTEGRATION === '1';
const integrationSuite = enabled ? describe : describe.skip;

function assertIsolatedTarget(): void {
  if (
    process.env.STAGE === 'prod' ||
    !['127.0.0.1', 'localhost', '::1'].includes(process.env.DB_HOST ?? '') ||
    !process.env.DB_NAME?.startsWith('back10b_') ||
    !process.env.DB_USERNAME ||
    !process.env.DB_PASSWORD
  ) {
    throw new Error(
      'BACK-10b PostgreSQL integration requires loopback PostgreSQL and a DB_NAME starting with back10b_.',
    );
  }
}

function key(index: number): string {
  return `10000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

integrationSuite('MaterializeBatch PostgreSQL integration', () => {
  let adminDataSource: DataSource;
  let dataSource: DataSource;
  let schemaName: string;
  let geocoderServer: Server;
  let geocoderPort: number;

  let service: MaterializeBatchService;
  let editorId: string;
  let batchId: string;
  let countryId: string;
  let regionId: string;
  let localityId: string;
  let gernikaLocalityId = '';
  let astraVenueId = '';
  let belakoArtistId = '';

  async function tableCount(table: string): Promise<number> {
    const rows = (await dataSource.query(
      `SELECT COUNT(*)::integer AS count FROM ${table}`,
    )) as Array<{ count: number }>;
    return rows[0]?.count ?? 0;
  }

  beforeAll(async () => {
    assertIsolatedTarget();

    geocoderServer = createServer((req, res) => {
      req.on('data', () => undefined);
      req.on('end', () => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const parts = (url.searchParams.get('q') ?? '').split(',');
        const [city, province, region, country] = parts.map((part) =>
          part.trim(),
        );
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify([
            {
              lat: '43.3833',
              lon: '-2.9333',
              osm_type: 'node',
              osm_id: 424242,
              address: {
                city,
                county: province,
                state: region,
                country,
              },
              namedetails: {},
            },
          ]),
        );
      });
    });
    await new Promise<void>((resolve) => {
      geocoderServer.listen(0, '127.0.0.1', () => resolve());
    });
    const address = geocoderServer.address();
    if (address === null || typeof address === 'string')
      throw new Error('Geocoder mock did not bind a port');
    geocoderPort = (address as AddressInfo).port;

    schemaName = `back10b_${randomUUID().replaceAll('-', '')}`;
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
      entities: [`${process.cwd()}/src/**/*.entity.ts`],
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
           name_normalized varchar(180) NOT NULL,
           code varchar(32),
           country_id uuid NOT NULL REFERENCES country(id),
           created_at timestamptz NOT NULL DEFAULT now(),
           updated_at timestamptz NOT NULL DEFAULT now(),
           CONSTRAINT UQ_regions_name UNIQUE (country_id, name_normalized)
         )`,
      );
      await runner.query(
        `CREATE TABLE localities (
           id uuid PRIMARY KEY,
           name varchar(150) NOT NULL,
           name_normalized varchar(180) NOT NULL,
           province varchar(150),
           province_normalized varchar(180) NOT NULL DEFAULT '',
           administrative_region_id uuid NOT NULL REFERENCES administrative_regions(id),
           latitude double precision,
           longitude double precision,
           osm_type varchar(16),
           osm_id varchar(32),
           created_at timestamptz NOT NULL DEFAULT now(),
           updated_at timestamptz NOT NULL DEFAULT now(),
           CONSTRAINT UQ_localities_identity UNIQUE (administrative_region_id, province_normalized, name_normalized),
           CONSTRAINT UQ_localities_osm UNIQUE (osm_type, osm_id)
         )`,
      );
      await runner.query(
        `CREATE TABLE locality_aliases (
           id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
           locality_id uuid NOT NULL REFERENCES localities(id) ON DELETE CASCADE,
           name varchar(150) NOT NULL,
           normalized_name varchar(180) NOT NULL,
           language varchar(16),
           kind varchar(16) NOT NULL DEFAULT 'alternate',
           created_at timestamptz NOT NULL DEFAULT now(),
           CONSTRAINT UQ_alias UNIQUE (locality_id, normalized_name)
         )`,
      );
      await runner.query(
        `CREATE TABLE locality_geocoding_rate_limit (id smallint PRIMARY KEY, last_request_at timestamptz)`,
      );
      await runner.query(
        `INSERT INTO locality_geocoding_rate_limit (id, last_request_at) VALUES (1, NULL)`,
      );
      await runner.query(
        `CREATE TABLE venues (
           id uuid PRIMARY KEY,
           name varchar(180) NOT NULL,
           name_normalized varchar(220) NOT NULL,
           type varchar(32) NOT NULL,
           status varchar(16) NOT NULL DEFAULT 'active',
           description text,
           capacity integer,
           website varchar(2048),
           image text,
           accessibility text,
           address varchar(255),
           locality_id uuid NOT NULL REFERENCES localities(id),
           is_generic boolean NOT NULL DEFAULT false,
           latitude double precision,
           longitude double precision,
           created_at timestamptz NOT NULL DEFAULT now(),
           updated_at timestamptz NOT NULL DEFAULT now()
         )`,
      );
      await runner.query(
        `CREATE UNIQUE INDEX UQ_venues_locality_name ON venues (locality_id, name_normalized) WHERE is_generic = false`,
      );
      await runner.query(
        `CREATE UNIQUE INDEX UQ_venues_generic ON venues (locality_id) WHERE is_generic = true`,
      );
      await runner.query(
        `CREATE TABLE artist (
           id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
           name varchar(100) NOT NULL,
           name_normalized text NOT NULL,
           search_name_normalized text,
           description text,
           image text,
           "countryId" varchar,
           "needsReview" boolean NOT NULL DEFAULT true,
           "updatedAt" timestamptz NOT NULL DEFAULT now()
         )`,
      );
      await runner.query(
        `CREATE TABLE tours (
           id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
           name varchar(180) NOT NULL,
           normalized_name varchar(360) NOT NULL,
           description text,
           created_at timestamptz NOT NULL DEFAULT now(),
           updated_at timestamptz NOT NULL DEFAULT now(),
           CONSTRAINT UQ_tours_name UNIQUE (normalized_name)
         )`,
      );
      await runner.query(
        `CREATE TABLE catalog_import_row_receipts (
           id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
           editor_id uuid NOT NULL,
           batch_id uuid NOT NULL,
           row_id uuid NOT NULL,
           operation varchar(30) NOT NULL DEFAULT 'create-event',
           payload_hash varchar(64) NOT NULL,
           status varchar(20) NOT NULL,
           result jsonb,
           created_at timestamptz NOT NULL DEFAULT now(),
           updated_at timestamptz NOT NULL DEFAULT now(),
           CONSTRAINT UQ_receipts UNIQUE (editor_id, batch_id, row_id, operation)
         )`,
      );
      await runner.commitTransaction();
    } catch (error) {
      await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }

    editorId = randomUUID();
    batchId = randomUUID();
    countryId = randomUUID();
    regionId = randomUUID();
    localityId = randomUUID();
    await dataSource.query(`INSERT INTO users (id) VALUES ($1)`, [editorId]);
    await dataSource.query(
      `INSERT INTO country (id, name, "isoCode") VALUES ($1, 'España', 'ES')`,
      [countryId],
    );
    await dataSource.query(
      `INSERT INTO administrative_regions (id, name, name_normalized, code, country_id)
       VALUES ($1, 'Pais Vasco', 'pais vasco', 'PV', $2)`,
      [regionId, countryId],
    );
    await dataSource.query(
      `INSERT INTO localities (id, name, name_normalized, province, province_normalized, administrative_region_id)
       VALUES ($1, 'Bilbao', 'bilbao', 'Bizkaia', 'bizkaia', $2)`,
      [localityId, regionId],
    );

    const config = new ConfigService({
      GEOCODING_PROVIDER_URL: `http://127.0.0.1:${geocoderPort}`,
      NOMINATIM_USER_AGENT: 'back10b-test',
    });
    const geocoder = new NominatimGeocoderService(dataSource, config);
    const venuesService = new VenuesService(
      dataSource.getRepository(Venue),
      dataSource.getRepository(Locality),
    );
    const resolvers = new ImportEntityResolversService(
      dataSource,
      geocoder,
      venuesService,
    );
    const receipts = new ImportRowReceiptsService(dataSource);
    service = new MaterializeBatchService(resolvers, receipts);
  }, 60000);

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      geocoderServer?.close(() => resolve());
    });
    await dataSource?.destroy();
    if (adminDataSource?.isInitialized) {
      await adminDataSource.query(
        `DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`,
      );
      await adminDataSource.destroy();
    }
  });

  it('creates a locality, venue, artist and tour with real transactions', async () => {
    const response = await service.materializeBatch(editorId, {
      batchId,
      localities: [
        {
          key: key(0),
          name: 'Gernika-Lumo',
          countryId,
          administrativeRegionId: regionId,
          province: 'Bizkaia',
        },
      ],
      venues: [{ key: key(1), name: 'Astra', localityKey: key(0) }],
      artists: [{ key: key(2), name: 'Belako' }],
      tours: [{ key: key(3), name: 'Gira 2026' }],
    });

    expect(response.summary).toMatchObject({ total: 4, created: 4 });
    const localityEntityId = response.localities[0]?.entity?.id;
    const venueEntityId = response.venues[0]?.entity?.id;
    expect(localityEntityId).toEqual(expect.any(String));
    expect(response.venues[0]?.entity?.id).toEqual(venueEntityId);
    if (typeof localityEntityId !== 'string') throw new Error('unreachable');
    if (typeof venueEntityId !== 'string') throw new Error('unreachable');
    gernikaLocalityId = localityEntityId;
    astraVenueId = venueEntityId;
    const artistEntityId = response.artists[0]?.entity?.id;
    if (typeof artistEntityId !== 'string') throw new Error('unreachable');
    belakoArtistId = artistEntityId;
    expect(await tableCount('localities')).toBe(2);
    expect(await tableCount('venues')).toBe(1);
    expect(await tableCount('artist')).toBe(1);
    expect(await tableCount('tours')).toBe(1);
    const venueRows = (await dataSource.query(
      `SELECT locality_id AS "localityId" FROM venues WHERE id = $1`,
      [venueEntityId],
    )) as Array<{ localityId: string }>;
    expect(venueRows[0]?.localityId).toBe(localityEntityId);
  });

  it('associates existing entities and confirms tours explicitly', async () => {
    const tourId = randomUUID();
    await dataSource.query(
      `INSERT INTO tours (id, name, normalized_name) VALUES ($1, 'Tour Existente', 'tour existente')`,
      [tourId],
    );
    const encoreBatch = randomUUID();
    const response = await service.materializeBatch(editorId, {
      batchId: encoreBatch,
      localities: [{ key: key(10), name: 'Bilbao', countryId }],
      venues: [{ key: key(11), name: 'Astra', localityId: gernikaLocalityId }],
      artists: [{ key: key(12), name: 'Belako' }],
      tours: [
        { key: key(13), name: 'Tour Existente', confirmedTourId: tourId },
      ],
    });

    expect(response.localities[0]).toMatchObject({
      status: 'existing',
      entity: { id: localityId },
    });
    expect(response.venues[0]).toMatchObject({
      status: 'existing',
      entity: { id: astraVenueId, name: 'Astra' },
    });
    expect(response.artists[0]).toMatchObject({
      status: 'existing',
      entity: { id: belakoArtistId, name: 'Belako' },
    });
    expect(response.tours[0]).toMatchObject({
      status: 'existing',
      entity: { id: tourId },
    });
    expect(await tableCount('tours')).toBe(2);
  });

  it('replays an identical batch with the same uuids', async () => {
    const counts = {
      localities: await tableCount('localities'),
      venues: await tableCount('venues'),
      artists: await tableCount('artist'),
      tours: await tableCount('tours'),
    };
    const payload = {
      batchId: randomUUID(),
      artists: [{ key: key(20), name: 'Willis Drummond' }],
      tours: [{ key: key(21), name: 'Gira Replay' }],
    };
    const once = await service.materializeBatch(editorId, payload);
    const twice = await service.materializeBatch(editorId, payload);

    expect(once.artists[0]?.status).toBe('created');
    expect(twice.artists[0]).toMatchObject({
      status: 'created',
      replayed: true,
      entity: once.artists[0]?.entity,
    });
    expect(twice.summary).toMatchObject({ total: 2, replayed: 2 });
    expect(twice.tours[0]).toMatchObject({
      replayed: true,
      entity: once.tours[0]?.entity,
    });
    expect(await tableCount('artist')).toBe(counts.artists + 1);
    expect(await tableCount('tours')).toBe(counts.tours + 1);
  });

  it('conflicts when the same key carries different content', async () => {
    const conflictBatch = randomUUID();
    const created = await service.materializeBatch(editorId, {
      batchId: conflictBatch,
      artists: [{ key: key(30), name: 'Nombre Original' }],
    });
    expect(created.artists[0]?.status).toBe('created');

    const conflicted = await service.materializeBatch(editorId, {
      batchId: conflictBatch,
      artists: [{ key: key(30), name: 'Nombre Cambiado' }],
    });

    expect(conflicted.artists[0]).toMatchObject({
      status: 'conflict',
      code: 'IMPORT_IDEMPOTENCY_CONFLICT',
      entity: null,
    });
    const rows = (await dataSource.query(
      `SELECT COUNT(*)::integer AS count FROM artist WHERE name = 'Nombre Cambiado'`,
    )) as Array<{ count: number }>;
    expect(rows[0]?.count).toBe(0);
  });

  it('serializes concurrent identical tours into a single row', async () => {
    const before = await tableCount('tours');
    const [left, right] = await Promise.all([
      service.materializeBatch(editorId, {
        batchId: randomUUID(),
        tours: [{ key: key(40), name: 'Gira Concurrente' }],
      }),
      service.materializeBatch(editorId, {
        batchId: randomUUID(),
        tours: [{ key: key(41), name: 'Gira Concurrente' }],
      }),
    ]);
    const statuses = [left.tours[0]?.status, right.tours[0]?.status].sort();
    expect(statuses).toEqual(['conflict', 'created']);
    expect(await tableCount('tours')).toBe(before + 1);
  });

  it('keeps partial successes when a venue violates its locality', async () => {
    const artistsBefore = await tableCount('artist');
    const response = await service.materializeBatch(editorId, {
      batchId: randomUUID(),
      artists: [{ key: key(50), name: 'Parcial OK' }],
      venues: [{ key: key(51), name: 'Sala Rota', localityId: randomUUID() }],
    });

    expect(response.artists[0]?.status).toBe('created');
    expect(response.venues[0]).toMatchObject({
      status: 'failed',
      code: 'MATERIALIZE_PERSISTENCE_FAILED',
    });
    expect(await tableCount('artist')).toBe(artistsBefore + 1);
  });

  it('reports ambiguous artists without creating them', async () => {
    const first = randomUUID();
    const second = randomUUID();
    await dataSource.query(
      `INSERT INTO artist (id, name, name_normalized, search_name_normalized, "needsReview")
       VALUES ($1, 'Luz Casal', 'luz casal', 'luz casal', true),
              ($2, '¡Luz Casal!', 'luz casal', 'luz casal', true)`,
      [first, second],
    );
    const before = await tableCount('artist');
    const response = await service.materializeBatch(editorId, {
      batchId: randomUUID(),
      artists: [{ key: key(60), name: 'Luz Casal' }],
    });

    expect(response.artists[0]?.status).toBe('ambiguous');
    expect(response.artists[0]?.candidates).toHaveLength(2);
    expect(await tableCount('artist')).toBe(before);
  });

  it('creates no countries, regions or generic venues', async () => {
    const countriesBefore = await tableCount('country');
    const regionsBefore = await tableCount('administrative_regions');
    const response = await service.materializeBatch(editorId, {
      batchId: randomUUID(),
      artists: [{ key: key(70), name: 'Sin Genericos' }],
      venues: [{ key: key(71), name: '   ', localityId }],
    });

    expect(response.venues[0]).toMatchObject({
      status: 'invalid',
      code: 'VENUE_NAME_INVALID',
    });
    expect(await tableCount('country')).toBe(countriesBefore);
    expect(await tableCount('administrative_regions')).toBe(regionsBefore);
    const generics = (await dataSource.query(
      `SELECT COUNT(*)::integer AS count FROM venues WHERE is_generic`,
    )) as Array<{ count: number }>;
    expect(generics[0]?.count).toBe(0);
  });
});
