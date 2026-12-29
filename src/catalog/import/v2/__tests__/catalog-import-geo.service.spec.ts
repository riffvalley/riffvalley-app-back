import {
  CatalogImportGeoService,
  CATALOG_IMPORT_GEO_JOB_KIND,
} from '../geography/catalog-import-geo.service';
import { CatalogImportsService } from '../../persistence/catalog-imports.service';

type QueryHandler = (sql: string, params: unknown[]) => unknown;

function createServices(handler: QueryHandler) {
  const query = jest.fn(async (sql: string, params: unknown[]) =>
    handler(sql, params ?? []),
  );
  const dataSource = { query };
  const importsService = {
    getImport: jest.fn().mockResolvedValue({ id: 'import-1', status: 'ready' }),
    listRows: jest.fn(),
  };
  const asyncJobsService = {
    getJob: jest.fn(),
    countItemsByStatus: jest
      .fn()
      .mockResolvedValue({ queued: 0, leased: 0, succeeded: 0, failed: 0 }),
    registerJob: jest
      .fn()
      .mockResolvedValue({ jobId: 'job-9', replayed: false }),
  };
  const service = new CatalogImportGeoService(
    dataSource as never,
    importsService as never as CatalogImportsService,
    asyncJobsService as never,
  );
  return { service, query, importsService, asyncJobsService };
}

function row(clientRowId: string, raw: Record<string, unknown>) {
  return { clientRowId, rowIndex: 0, status: 'pending', raw };
}

describe('CatalogImportGeoService.prepareGeo', () => {
  it('dedups rows sharing a city into one keyed item', async () => {
    const { service, importsService, asyncJobsService } = createServices(
      (sql) => {
        if (sql.includes('FROM catalog_import_geo_runs')) return [];
        if (sql.includes('FROM venues')) return [];
        if (sql.includes('FROM geo_lookup_cache')) return [];
        if (sql.includes('FROM localities')) return [];
        return [];
      },
    );
    importsService.listRows
      .mockResolvedValueOnce([
        row('a', { city: 'Bilbao', province: 'Bizkaia' }),
        row('b', { city: '  bilbao ', province: 'bizkaia' }),
        row('c', { city: 'Madrid' }),
        row('d', { type: 'concert' }),
      ])
      .mockResolvedValueOnce([]);
    asyncJobsService.registerJob.mockResolvedValue({
      jobId: 'job-1',
      replayed: false,
    });

    const result = await service.prepareGeo('import-1', 'owner-1');

    expect(asyncJobsService.registerJob).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: CATALOG_IMPORT_GEO_JOB_KIND,
        idempotencyKey: expect.stringContaining('catalog-import-geo:'),
      }),
    );
    const items = asyncJobsService.registerJob.mock.calls[0]?.[0]
      ?.items as Array<{ payload: { geoKey: string } }>;
    const keys = items.map((item) => item.payload.geoKey);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
    expect(keys).toEqual(
      expect.arrayContaining([
        'place:bilbao:bizkaia:',
        expect.stringContaining('place:madrid:'),
      ]),
    );
    expect(result).toMatchObject({
      replayed: false,
      totalKeys: 2,
      enqueuedKeys: 2,
      reusedKeys: 0,
      skippedRows: 1,
    });
  });

  it('maps venue rows to their locality and skips cached or resolved keys', async () => {
    const { service, importsService, asyncJobsService } = createServices(
      (sql) => {
        if (sql.includes('FROM catalog_import_geo_runs')) return [];
        if (sql.includes('FROM venues')) {
          return [{ id: 'venue-1', locality_id: 'loc-1' }];
        }
        if (sql.includes('FROM geo_lookup_cache')) {
          return [
            {
              key: 'place:bilbao:bizkaia:',
              status: 'resolved',
              last_attempt_at: new Date(),
              next_retry_at: null,
            },
          ];
        }
        if (sql.includes('FROM localities')) {
          return [
            {
              id: 'loc-1',
              latitude: 43.26,
              longitude: -2.93,
              osm_type: 'relation',
              osm_id: '123',
            },
          ];
        }
        return [];
      },
    );
    importsService.listRows
      .mockResolvedValueOnce([
        row('a', { venueId: 'venue-1' }),
        row('b', { city: 'Bilbao', province: 'Bizkaia' }),
        row('c', { city: 'Bilbao', province: 'Bizkaia' }),
        row('d', { localityId: 'loc-9' }),
      ])
      .mockResolvedValueOnce([]);

    const result = await service.prepareGeo('import-1', 'owner-1');

    const items = asyncJobsService.registerJob.mock.calls[0]?.[0]
      ?.items as Array<{ payload: { geoKey: string } }>;
    expect(items.map((item) => item.payload.geoKey)).toEqual([
      'locality:loc-9',
    ]);
    expect(result).toMatchObject({
      totalKeys: 1,
      reusedKeys: 2,
      skippedRows: 0,
    });
  });

  it('finishes an empty preparation without creating a job', async () => {
    const { service, importsService, asyncJobsService } = createServices(
      (sql) => {
        if (sql.includes('FROM catalog_import_geo_runs')) return [];
        if (sql.includes('FROM geo_lookup_cache')) {
          return [
            {
              key: 'locality:loc-1',
              status: 'resolved',
              last_attempt_at: new Date(),
              next_retry_at: null,
            },
          ];
        }
        return [];
      },
    );
    importsService.listRows
      .mockResolvedValueOnce([row('a', { localityId: 'loc-1' })])
      .mockResolvedValueOnce([]);

    const result = await service.prepareGeo('import-1', 'owner-1');

    expect(asyncJobsService.registerJob).not.toHaveBeenCalled();
    expect(result).toMatchObject({ jobId: null, totalKeys: 0, reusedKeys: 1 });
  });

  it('replays an open run while its job is still active', async () => {
    const { service, asyncJobsService } = createServices((sql) => {
      if (sql.includes('finished_at IS NULL')) {
        return [
          {
            id: 'run-1',
            import_id: 'import-1',
            async_job_id: 'job-1',
            total_keys: 3,
            keys: [],
            finished_at: null,
          },
        ];
      }
      return [];
    });
    asyncJobsService.getJob.mockResolvedValue({
      id: 'job-1',
      status: 'leased',
    });

    const result = await service.prepareGeo('import-1', 'owner-1');

    expect(result).toMatchObject({
      runId: 'run-1',
      jobId: 'job-1',
      replayed: true,
    });
    expect(asyncJobsService.registerJob).not.toHaveBeenCalled();
  });

  it('closes a finished open run and starts a fresh one', async () => {
    const { service, importsService, asyncJobsService, query } = createServices(
      (sql) => {
        if (sql.includes('finished_at IS NULL')) {
          return [
            {
              id: 'run-1',
              import_id: 'import-1',
              async_job_id: 'job-1',
              total_keys: 1,
              keys: [],
              finished_at: null,
            },
          ];
        }
        if (sql.includes('FROM geo_lookup_cache')) return [];
        return [];
      },
    );
    asyncJobsService.getJob.mockResolvedValue({
      id: 'job-1',
      status: 'succeeded',
    });
    asyncJobsService.countItemsByStatus.mockResolvedValue({
      queued: 0,
      leased: 0,
      succeeded: 1,
      failed: 0,
    });
    importsService.listRows
      .mockResolvedValueOnce([row('a', { city: 'Bilbao' })])
      .mockResolvedValueOnce([]);
    asyncJobsService.registerJob.mockResolvedValue({
      jobId: 'job-2',
      replayed: false,
    });

    const result = await service.prepareGeo('import-1', 'owner-1');

    expect(
      query.mock.calls.some(
        ([sql, params]: [string, unknown[]]) =>
          sql.includes('SET finished_at') && params[0] === 'run-1',
      ),
    ).toBe(true);
    expect(result).toMatchObject({
      runId: 'run-1',
      jobId: 'job-2',
      replayed: false,
    });
  });

  it('refuses a duplicate registration for the same run', async () => {
    const { service, importsService, asyncJobsService } = createServices(
      (sql) => {
        if (sql.includes('FROM catalog_import_geo_runs')) return [];
        if (sql.includes('FROM geo_lookup_cache')) return [];
        return [];
      },
    );
    importsService.listRows
      .mockResolvedValueOnce([row('a', { city: 'Bilbao' })])
      .mockResolvedValueOnce([]);
    asyncJobsService.registerJob.mockResolvedValue({
      jobId: 'job-1',
      replayed: true,
    });

    await expect(
      service.prepareGeo('import-1', 'owner-1'),
    ).rejects.toMatchObject({ name: 'CatalogImportTransitionError' });
  });
});

describe('CatalogImportGeoService.getGeoStatus', () => {
  it('returns null when no run exists', async () => {
    const { service } = createServices((sql) => {
      if (sql.includes('FROM catalog_import_geo_runs')) return [];
      return [];
    });

    await expect(service.getGeoStatus('import-1', 'owner-1')).resolves.toBe(
      null,
    );
  });

  it('aggregates job, items and cache outcomes', async () => {
    const { service, asyncJobsService } = createServices((sql) => {
      if (sql.includes('FROM catalog_import_geo_runs')) {
        return [
          {
            id: 'run-1',
            import_id: 'import-1',
            async_job_id: 'job-1',
            total_keys: 2,
            keys: ['locality:loc-1', 'place:bilbao::'],
            finished_at: null,
          },
        ];
      }
      if (sql.includes('FROM geo_lookup_cache')) {
        return [
          { status: 'resolved', total: 1 },
          { status: 'not_found', total: 1 },
        ];
      }
      return [];
    });
    asyncJobsService.getJob.mockResolvedValue({
      id: 'job-1',
      status: 'leased',
      attemptCount: 1,
      maxAttempts: 5,
      lastError: null,
      finishedAt: null,
    });
    asyncJobsService.countItemsByStatus.mockResolvedValue({
      queued: 0,
      leased: 1,
      succeeded: 1,
      failed: 0,
    });

    const status = await service.getGeoStatus('import-1', 'owner-1');

    expect(status).toMatchObject({
      runId: 'run-1',
      totalKeys: 2,
      finished: false,
      outcomes: { resolved: 1, not_found: 1 },
    });
    expect(status?.items).toMatchObject({ leased: 1, succeeded: 1 });
  });
});
