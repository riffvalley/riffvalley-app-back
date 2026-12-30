import { AsyncJobHandlerRegistry } from 'src/async-jobs/registry/async-job-handler-registry.service';
import { CatalogImportGeoHandler } from '../geography/catalog-import-geo.handler';
import { CATALOG_IMPORT_GEO_JOB_KIND } from '../geography/catalog-import-geo.service';

type QueryMock = jest.Mock;
type QueryCall = [sql: string, params: unknown[]];

function upsertCalls(query: QueryMock): QueryCall[] {
  return (query.mock.calls as QueryCall[]).filter(([sql]) =>
    sql.includes('INSERT INTO geo_lookup_cache'),
  );
}

function context(itemPayload: Record<string, unknown>) {
  return {
    jobId: 'job-1',
    kind: CATALOG_IMPORT_GEO_JOB_KIND,
    jobPayload: {},
    itemId: 'item-1',
    inputIndex: 0,
    itemPayload,
    attemptCount: 1,
    workerId: 'worker-a',
  };
}

function localityEntity(overrides: Record<string, unknown> = {}) {
  return {
    id: 'loc-1',
    name: 'Bilbao',
    nameNormalized: 'bilbao',
    province: 'Bizkaia',
    provinceNormalized: 'bizkaia',
    administrativeRegionId: 'region-1',
    administrativeRegion: { name: 'Pais Vasco', country: { name: 'Espana' } },
    latitude: null,
    longitude: null,
    osmType: null,
    osmId: null,
    ...overrides,
  };
}

function createHandler(
  options: {
    cache?: unknown;
    locality?: unknown;
    localities?: unknown[];
    regions?: unknown[];
    region?: unknown;
    geocode?: unknown;
  } = {},
) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const query = jest.fn(async (sql: string, params: unknown[]) => {
    queries.push({ sql, params: params ?? [] });
    if (sql.includes('FROM geo_lookup_cache')) {
      return options.cache === undefined ? [] : [options.cache];
    }
    if (sql.includes('FROM localities')) return options.localities ?? [];
    if (sql.includes('FROM administrative_regions')) {
      return options.regions ?? [];
    }
    return [];
  });
  const findOne = jest.fn(async () => options.locality ?? null);
  const regionFindOne = jest.fn(async () => options.region ?? null);
  const dataSource = {
    query,
    getRepository: jest.fn((entity: unknown) => {
      if (typeof entity === 'function' && entity.name === 'Locality') {
        return { findOne };
      }
      return { findOne: regionFindOne };
    }),
  };
  const geocoder = { geocode: jest.fn().mockResolvedValue(options.geocode) };
  const geoService = { finalizeGeoRunIfQuiet: jest.fn() };
  const registry = new AsyncJobHandlerRegistry();
  const handler = new CatalogImportGeoHandler(
    registry,
    dataSource as never,
    geocoder as never,
    geoService as never,
  );
  return {
    handler,
    query,
    queries,
    geocoder,
    geoService,
    findOne,
    regionFindOne,
    registry,
  };
}

describe('CatalogImportGeoHandler', () => {
  it('registers itself for the catalog-import-geo kind', () => {
    const { handler, registry } = createHandler();
    const register = jest.spyOn(registry, 'register');

    handler.onModuleInit();

    expect(register).toHaveBeenCalledWith(handler);
    expect(handler.kind).toBe(CATALOG_IMPORT_GEO_JOB_KIND);
  });

  it('rejects items without a lookup key', async () => {
    const { handler } = createHandler();

    await expect(handler.handleItem(context({}))).rejects.toThrow(
      'missing its lookup key',
    );
  });

  it('finalizes the geo run after handling an item', async () => {
    const { handler, geoService } = createHandler({
      cache: {
        key: 'locality:loc-1',
        status: 'resolved',
        attempts: 1,
        last_attempt_at: new Date(),
        next_retry_at: null,
      },
    });

    await handler.handleItem(
      context({
        geoKey: 'locality:loc-1',
        localityId: 'loc-1',
        runId: 'run-1',
      }),
    );

    expect(geoService.finalizeGeoRunIfQuiet).toHaveBeenCalledWith('run-1');
  });

  it('skips fresh cache entries without calling the provider', async () => {
    const { handler, geocoder, query } = createHandler({
      cache: {
        key: 'locality:loc-1',
        status: 'resolved',
        attempts: 1,
        last_attempt_at: new Date(),
        next_retry_at: null,
      },
    });

    await handler.handleItem(
      context({ geoKey: 'locality:loc-1', localityId: 'loc-1' }),
    );

    expect(geocoder.geocode).not.toHaveBeenCalled();
    expect(upsertCalls(query)).toHaveLength(0);
  });

  it('reuses coordinates that already exist without fetching', async () => {
    const { handler, geocoder, query } = createHandler({
      locality: localityEntity({ latitude: 43.26, longitude: -2.93 }),
    });

    await handler.handleItem(
      context({ geoKey: 'locality:loc-1', localityId: 'loc-1' }),
    );

    expect(geocoder.geocode).not.toHaveBeenCalled();
    const upserts = upsertCalls(query);
    expect(upserts).toHaveLength(1);
    expect(upserts[0]?.[1]).toEqual(
      expect.arrayContaining(['locality:loc-1', 'loc-1', 'resolved']),
    );
  });

  it('geocodes a locality without coordinates and stores the result', async () => {
    const { handler, geocoder, query } = createHandler({
      locality: localityEntity(),
      geocode: {
        status: 'geocoded',
        latitude: 43.26,
        longitude: -2.93,
        osmType: 'relation',
        osmId: '123',
        aliases: [],
      },
    });

    await handler.handleItem(
      context({ geoKey: 'locality:loc-1', localityId: 'loc-1' }),
    );

    expect(geocoder.geocode).toHaveBeenCalledTimes(1);
    const upserts = upsertCalls(query);
    expect(upserts[0]?.[1]).toEqual(
      expect.arrayContaining(['locality:loc-1', 'loc-1', 'resolved']),
    );
  });

  it('caches negative results without failing the item', async () => {
    const { handler, geocoder, query } = createHandler({
      locality: localityEntity(),
      geocode: { status: 'not_found' },
    });

    await handler.handleItem(
      context({ geoKey: 'locality:loc-1', localityId: 'loc-1' }),
    );

    const upserts = upsertCalls(query);
    expect(upserts[0]?.[1]).toEqual(
      expect.arrayContaining(['locality:loc-1', 'loc-1', 'not_found']),
    );
    expect(geocoder.geocode).toHaveBeenCalledTimes(1);
  });

  it('records transient errors and rethrows for a retry', async () => {
    const { handler, query } = createHandler({
      locality: localityEntity(),
      geocode: { status: 'unavailable' },
      cache: {
        key: 'locality:loc-1',
        status: 'transient_error',
        attempts: 2,
        last_attempt_at: new Date(Date.now() - 7200_000),
        next_retry_at: new Date(Date.now() - 1000),
      },
    });

    await expect(
      handler.handleItem(
        context({ geoKey: 'locality:loc-1', localityId: 'loc-1' }),
      ),
    ).rejects.toThrow('Nominatim temporarily unavailable');

    const upserts = upsertCalls(query);
    expect(upserts[0]?.[1]).toEqual(
      expect.arrayContaining(['locality:loc-1', 'loc-1', 'transient_error']),
    );
  });

  it('defers fresh transient errors without fetching', async () => {
    const { handler, geocoder } = createHandler({
      cache: {
        key: 'locality:loc-1',
        status: 'transient_error',
        attempts: 1,
        last_attempt_at: new Date(),
        next_retry_at: new Date(Date.now() + 3600_000),
      },
    });

    await handler.handleItem(
      context({ geoKey: 'locality:loc-1', localityId: 'loc-1' }),
    );

    expect(geocoder.geocode).not.toHaveBeenCalled();
  });

  it('marks unknown localities for review without fetching', async () => {
    const { handler, geocoder, query } = createHandler({ locality: null });

    await handler.handleItem(
      context({ geoKey: 'locality:loc-9', localityId: 'loc-9' }),
    );

    expect(geocoder.geocode).not.toHaveBeenCalled();
    const upserts = upsertCalls(query);
    expect(upserts[0]?.[1]).toEqual(
      expect.arrayContaining(['locality:loc-9', null, 'needs_review']),
    );
  });

  it('geocodes text-only rows without creating catalog entities', async () => {
    const { handler, geocoder, query } = createHandler({
      localities: [],
      region: {
        id: 'region-1',
        name: 'Pais Vasco',
        country: { name: 'Espana' },
      },
      geocode: {
        status: 'geocoded',
        latitude: 43.26,
        longitude: -2.93,
        osmType: 'relation',
        osmId: '123',
        aliases: [],
      },
    });

    await handler.handleItem(
      context({
        geoKey: 'place:bilbao:bizkaia:region-1',
        city: 'Bilbao',
        province: 'Bizkaia',
        regionId: 'region-1',
      }),
    );

    expect(geocoder.geocode).toHaveBeenCalledTimes(1);
    const entity = geocoder.geocode.mock.calls[0]?.[0] as { name: string };
    expect(entity.name).toBe('Bilbao');
    expect(
      (query.mock.calls as QueryCall[]).some(([sql]) =>
        sql.includes('INSERT INTO "localities"'),
      ),
    ).toBe(false);
    const upserts = upsertCalls(query);
    expect(upserts[0]?.[1]).toEqual(
      expect.arrayContaining([
        'place:bilbao:bizkaia:region-1',
        null,
        'resolved',
      ]),
    );
  });

  it('marks ambiguous text matches for review', async () => {
    const { handler, geocoder } = createHandler({
      localities: [
        { id: 'a', name_normalized: 'bilbao' },
        { id: 'b', name_normalized: 'bilbao' },
      ],
    });

    await handler.handleItem(
      context({
        geoKey: 'place:bilbao::region-1',
        city: 'Bilbao',
        regionId: 'region-1',
      }),
    );

    expect(geocoder.geocode).not.toHaveBeenCalled();
  });

  it('disambiguates same-name localities with the textual region', async () => {
    const match = (id: string, regionName: string) => ({
      id,
      name: 'Villanueva',
      name_normalized: 'villanueva',
      province: null,
      province_normalized: '',
      administrative_region_id: `region-${id}`,
      latitude: null,
      longitude: null,
      osm_type: null,
      osm_id: null,
      region_name: regionName,
      country_name: 'Espana',
    });
    const { handler, geocoder, query } = createHandler({
      localities: [match('a', 'Pais Vasco'), match('b', 'Cataluna')],
      geocode: {
        status: 'geocoded',
        latitude: 43.26,
        longitude: -2.93,
        osmType: 'node',
        osmId: '7',
        aliases: [],
      },
    });

    await handler.handleItem(
      context({
        geoKey: 'place:villanueva:::pais vasco',
        city: 'Villanueva',
        region: 'Pais Vasco',
      }),
    );

    expect(geocoder.geocode).toHaveBeenCalledTimes(1);
    const upserts = upsertCalls(query);
    expect(upserts[0]?.[1]).toEqual(
      expect.arrayContaining([
        'place:villanueva:::pais vasco',
        'a',
        'resolved',
      ]),
    );
  });

  it('keeps persistent ambiguity for review instead of guessing', async () => {
    const match = (id: string) => ({
      id,
      name: 'Villanueva',
      name_normalized: 'villanueva',
      province: null,
      province_normalized: '',
      administrative_region_id: `region-${id}`,
      latitude: null,
      longitude: null,
      osm_type: null,
      osm_id: null,
      region_name: 'Pais Vasco',
      country_name: 'Espana',
    });
    const { handler, geocoder, query } = createHandler({
      localities: [match('a'), match('b')],
    });

    await handler.handleItem(
      context({
        geoKey: 'place:villanueva:::pais vasco',
        city: 'Villanueva',
        region: 'Pais Vasco',
      }),
    );

    expect(geocoder.geocode).not.toHaveBeenCalled();
    const upserts = upsertCalls(query);
    expect(upserts[0]?.[1]).toEqual(
      expect.arrayContaining([
        'place:villanueva:::pais vasco',
        null,
        'needs_review',
      ]),
    );
  });

  it('uses a uniquely named region as geocoding context', async () => {
    const { handler, geocoder, query } = createHandler({
      localities: [],
      regions: [{ id: 'region-1' }],
      region: {
        id: 'region-1',
        name: 'Pais Vasco',
        country: { name: 'Espana' },
      },
      geocode: {
        status: 'geocoded',
        latitude: 43.26,
        longitude: -2.93,
        osmType: 'relation',
        osmId: '123',
        aliases: [],
      },
    });

    await handler.handleItem(
      context({
        geoKey: 'place:nowhere:::pais vasco',
        city: 'Nowhere',
        region: 'Pais Vasco',
      }),
    );

    expect(geocoder.geocode).toHaveBeenCalledTimes(1);
    expect(
      (query.mock.calls as QueryCall[]).some(([sql]) =>
        sql.includes('INSERT INTO "localities"'),
      ),
    ).toBe(false);
    const upserts = upsertCalls(query);
    expect(upserts[0]?.[1]).toEqual(
      expect.arrayContaining(['place:nowhere:::pais vasco', null, 'resolved']),
    );
  });

  it('requires review when the textual region is unknown or ambiguous', async () => {
    for (const regions of [[], [{ id: 'r-1' }, { id: 'r-2' }]]) {
      const { handler, geocoder, query } = createHandler({
        localities: [],
        regions,
      });

      await handler.handleItem(
        context({
          geoKey: 'place:nowhere:::somewhere',
          city: 'Nowhere',
          region: 'Somewhere',
        }),
      );

      expect(geocoder.geocode).not.toHaveBeenCalled();
      const upserts = upsertCalls(query);
      expect(upserts[0]?.[1]).toEqual(
        expect.arrayContaining([
          'place:nowhere:::somewhere',
          null,
          'needs_review',
        ]),
      );
    }
  });

  it('never opens a persistence transaction around the external call', async () => {
    const dataSource = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('FROM geo_lookup_cache')) return [];
        return [];
      }),
      getRepository: jest.fn(() => ({
        findOne: jest.fn(async () => localityEntity()),
      })),
      transaction: jest.fn(),
    };
    const geocoder = {
      geocode: jest.fn().mockResolvedValue({ status: 'not_found' }),
    };
    const handler = new CatalogImportGeoHandler(
      new AsyncJobHandlerRegistry(),
      dataSource as never,
      geocoder as never,
      { finalizeGeoRunIfQuiet: jest.fn() } as never,
    );

    await handler.handleItem(
      context({ geoKey: 'locality:loc-1', localityId: 'loc-1' }),
    );

    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(geocoder.geocode).toHaveBeenCalledTimes(1);
  });
});
