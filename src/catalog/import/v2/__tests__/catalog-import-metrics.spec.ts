import { CatalogImportMetricsService } from '../metrics/catalog-import-metrics.service';

function baseImport() {
  return {
    id: 'import-1',
    ownerId: 'owner-1',
    source: 'api',
    title: null,
    status: 'succeeded',
    config: {},
    metadata: {},
    asyncJobId: 'job-1',
    version: 3,
    lastError: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:12:00.000Z'),
    validatedAt: new Date('2026-01-01T00:01:00.000Z'),
    startedAt: new Date('2026-01-01T00:02:00.000Z'),
    finishedAt: new Date('2026-01-01T00:12:00.000Z'),
    progress: {
      total: 10,
      pending: 0,
      processing: 0,
      created: 9,
      unchanged: 0,
      updated: 0,
      conflict: 1,
      invalid: 0,
      failed: 0,
      discarded: 0,
      processed: 10,
      progressPct: 100,
    },
  };
}

function baseJob() {
  return {
    id: 'job-1',
    kind: 'catalog-import',
    status: 'succeeded',
    attemptCount: 1,
    maxAttempts: 5,
    lastError: null,
    finishedAt: new Date('2026-01-01T00:12:00.000Z'),
  };
}

function createService() {
  const query = jest.fn();
  const dataSource = { query } as never;
  const importsService = { getImport: jest.fn() };
  const executionService = { getExecution: jest.fn() };
  const geoService = { getGeoStatus: jest.fn() };
  const service = new CatalogImportMetricsService(
    dataSource,
    importsService as never,
    executionService as never,
    geoService as never,
  );
  return { service, query, importsService, executionService, geoService };
}

describe('CatalogImportMetricsService', () => {
  it('derives timings, rates, attempts and outcomes from persisted state', async () => {
    const { service, query, importsService, executionService, geoService } =
      createService();
    importsService.getImport.mockResolvedValue(baseImport());
    executionService.getExecution.mockResolvedValue({
      importId: 'import-1',
      importStatus: 'succeeded',
      asyncJobId: 'job-1',
      job: baseJob(),
    });
    geoService.getGeoStatus.mockResolvedValue({
      runId: 'run-1',
      importId: 'import-1',
      totalKeys: 4,
      finished: true,
      job: null,
      items: { queued: 0, leased: 0, succeeded: 4, failed: 0 },
      outcomes: { resolved: 4 },
    });
    query
      .mockResolvedValueOnce([{ retry_count: 2 }])
      .mockResolvedValueOnce([{ total: 12, executed: 10 }])
      .mockResolvedValueOnce([
        { status: 'created', reason_code: null, total: 9 },
        { status: 'conflict', reason_code: 'DUPLICATE_CONCERT', total: 1 },
      ])
      .mockResolvedValueOnce([{ total: 1 }])
      .mockResolvedValueOnce([{ total: 11 }])
      .mockResolvedValueOnce([
        {
          created_at: new Date('2026-01-01T00:00:30.000Z'),
          finished_at: new Date('2026-01-01T00:01:30.000Z'),
        },
      ]);

    const metrics = await service.getMetrics('import-1', 'owner-1');

    expect(importsService.getImport).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
    );
    expect(metrics.status).toBe('succeeded');
    expect(metrics.retryRounds).toBe(2);
    expect(metrics.timings).toEqual({
      prepareMs: 60_000,
      queueWaitMs: 60_000,
      executionMs: 600_000,
      totalMs: 720_000,
    });
    expect(metrics.rates.processed).toBe(10);
    expect(metrics.rates.rowsPerSecond).toBeCloseTo(10 / 600, 6);
    expect(metrics.rates.avgMsPerRow).toBe(60_000);
    expect(metrics.attempts).toEqual({
      rowAttempts: 12,
      rowsExecuted: 10,
      itemAttempts: 11,
      jobAttemptCount: 1,
    });
    expect(metrics.reconciliations).toBe(1);
    expect(metrics.outcomes).toEqual([
      { status: 'created', reasonCode: null, rows: 9 },
      { status: 'conflict', reasonCode: 'DUPLICATE_CONCERT', rows: 1 },
    ]);
    expect(metrics.geo?.durationMs).toBe(60_000);
    expect(metrics.geo?.outcomes).toEqual({ resolved: 4 });
    expect(metrics.job).toEqual(baseJob());
  });

  it('reports nulls for phases that have not been reached yet', async () => {
    const { service, query, importsService, executionService, geoService } =
      createService();
    importsService.getImport.mockResolvedValue({
      ...baseImport(),
      status: 'draft',
      asyncJobId: null,
      validatedAt: null,
      startedAt: null,
      finishedAt: null,
      progress: {
        total: 10,
        pending: 10,
        processing: 0,
        created: 0,
        unchanged: 0,
        updated: 0,
        conflict: 0,
        invalid: 0,
        failed: 0,
        discarded: 0,
        processed: 0,
        progressPct: 0,
      },
    });
    executionService.getExecution.mockResolvedValue({
      importId: 'import-1',
      importStatus: 'draft',
      asyncJobId: null,
      job: null,
    });
    geoService.getGeoStatus.mockResolvedValue(null);
    query
      .mockResolvedValueOnce([{ retry_count: 0 }])
      .mockResolvedValueOnce([{ total: 0, executed: 0 }])
      .mockResolvedValueOnce([
        { status: 'pending', reason_code: null, total: 10 },
      ])
      .mockResolvedValueOnce([{ total: 0 }])
      .mockResolvedValueOnce([]);

    const metrics = await service.getMetrics('import-1', 'owner-1');

    expect(metrics.timings.prepareMs).toBeNull();
    expect(metrics.timings.queueWaitMs).toBeNull();
    expect(metrics.timings.executionMs).toBeNull();
    expect(metrics.timings.totalMs).toBeGreaterThanOrEqual(0);
    expect(metrics.rates.rowsPerSecond).toBeNull();
    expect(metrics.rates.avgMsPerRow).toBeNull();
    expect(metrics.attempts).toEqual({
      rowAttempts: 0,
      rowsExecuted: 0,
      itemAttempts: 0,
      jobAttemptCount: null,
    });
    expect(metrics.geo).toBeNull();
    expect(metrics.job).toBeNull();
    expect(query).toHaveBeenCalledTimes(5);
  });
});
