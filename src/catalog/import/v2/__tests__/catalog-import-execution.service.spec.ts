import {
  CatalogImportsService,
  CatalogImportTransitionError,
} from '../../persistence/catalog-imports.service';
import {
  CatalogImportExecutionService,
  CATALOG_IMPORT_JOB_KIND,
} from '../execution/catalog-import-execution.service';

function importSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    id: 'import-1',
    ownerId: 'owner-1',
    source: 'manual',
    title: null,
    status: 'ready',
    config: {},
    metadata: {},
    asyncJobId: null,
    version: 1,
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    validatedAt: null,
    startedAt: null,
    finishedAt: null,
    progress: {
      total: 0,
      pending: 0,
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
    ...overrides,
  };
}

function createServices() {
  const importsService = {
    getImport: jest.fn(),
    listRows: jest.fn(),
    transitionImport: jest.fn(),
    linkExecution: jest.fn(),
    linkRowItem: jest.fn(),
    transitionRow: jest.fn(),
    prepareRetryRound: jest.fn(),
    getRow: jest.fn().mockResolvedValue({ asyncJobItemId: null }),
  };
  const asyncJobsService = {
    registerJob: jest.fn(),
    listJobItems: jest.fn(),
    getJob: jest.fn(),
    countItemsByStatus: jest.fn(),
    pauseJob: jest.fn(),
    resumeJob: jest.fn(),
    cancelJob: jest.fn(),
  };
  const service = new CatalogImportExecutionService(
    importsService as never as CatalogImportsService,
    asyncJobsService as never,
  );
  return { service, importsService, asyncJobsService };
}

describe('CatalogImportExecutionService.startExecution', () => {
  it('enqueues pending rows with stable order and idempotency keys', async () => {
    const { service, importsService, asyncJobsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ progress: { total: 2, pending: 2 } }),
    );
    importsService.listRows
      .mockResolvedValueOnce([
        { clientRowId: 'b', rowIndex: 1 },
        { clientRowId: 'a', rowIndex: 0 },
      ])
      .mockResolvedValueOnce([]);
    asyncJobsService.registerJob.mockResolvedValue({
      jobId: 'job-1',
      replayed: false,
    });
    asyncJobsService.listJobItems.mockResolvedValue([
      { id: 'item-a', payload: { clientRowId: 'a' } },
      { id: 'item-b', payload: { clientRowId: 'b' } },
    ]);

    const result = await service.startExecution('import-1', 'owner-1');

    expect(asyncJobsService.registerJob).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: CATALOG_IMPORT_JOB_KIND,
        idempotencyKey: 'catalog-import:import-1',
      }),
    );
    const items = asyncJobsService.registerJob.mock.calls[0]?.[0]?.items;
    expect(
      items.map(
        (item: { payload: { clientRowId: string } }) =>
          item.payload.clientRowId,
      ),
    ).toEqual(['a', 'b']);
    expect(items[0]?.idempotencyKey).toBe('catalog-import:import-1:a');
    expect(importsService.linkExecution).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      'job-1',
    );
    expect(importsService.transitionImport).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      'queued',
    );
    expect(importsService.linkRowItem).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      jobId: 'job-1',
      replayed: false,
      status: 'queued',
      totalItems: 2,
    });
  });

  it('resumes an interrupted start without duplicating work', async () => {
    const { service, importsService, asyncJobsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'queued', asyncJobId: null }),
    );
    importsService.listRows.mockResolvedValueOnce([
      { clientRowId: 'a', rowIndex: 0 },
    ]);
    asyncJobsService.registerJob.mockResolvedValue({
      jobId: 'job-1',
      replayed: true,
    });
    asyncJobsService.listJobItems.mockResolvedValue([
      { id: 'item-a', payload: { clientRowId: 'a' } },
    ]);

    const result = await service.startExecution('import-1', 'owner-1');

    expect(result.replayed).toBe(true);
    expect(importsService.transitionImport).not.toHaveBeenCalled();
    expect(importsService.linkRowItem).toHaveBeenCalledWith(
      'import-1',
      'a',
      'owner-1',
      'item-a',
    );
  });

  it('refuses imports that are not startable', async () => {
    const { service, importsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'running' }),
    );
    await expect(
      service.startExecution('import-1', 'owner-1'),
    ).rejects.toBeInstanceOf(CatalogImportTransitionError);

    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'queued', asyncJobId: 'job-1' }),
    );
    await expect(service.startExecution('import-1', 'owner-1')).rejects.toThrow(
      'already running',
    );
  });

  it('refuses to start without pending rows', async () => {
    const { service, importsService } = createServices();
    importsService.getImport.mockResolvedValue(importSnapshot());
    importsService.listRows.mockResolvedValue([]);

    await expect(service.startExecution('import-1', 'owner-1')).rejects.toThrow(
      'no pending rows',
    );
  });
});

describe('CatalogImportExecutionService synchronization', () => {
  it('reports the linked execution', async () => {
    const { service, importsService, asyncJobsService } = createServices();
    importsService.getImport
      .mockResolvedValueOnce(importSnapshot())
      .mockResolvedValueOnce(
        importSnapshot({ status: 'queued', asyncJobId: 'job-1' }),
      );
    asyncJobsService.getJob.mockResolvedValue({
      id: 'job-1',
      kind: CATALOG_IMPORT_JOB_KIND,
      status: 'leased',
      attemptCount: 1,
      maxAttempts: 5,
      lastError: null,
      finishedAt: null,
    });

    await expect(
      service.getExecution('import-1', 'owner-1'),
    ).resolves.toMatchObject({ asyncJobId: null, job: null });
    await expect(
      service.getExecution('import-1', 'owner-1'),
    ).resolves.toMatchObject({
      asyncJobId: 'job-1',
      job: { id: 'job-1', status: 'leased' },
    });
  });

  it('moves queued imports to running exactly once', async () => {
    const { service, importsService } = createServices();
    importsService.getImport
      .mockResolvedValueOnce(importSnapshot({ status: 'queued' }))
      .mockResolvedValueOnce(importSnapshot({ status: 'running' }));
    importsService.transitionImport.mockResolvedValue({});
    importsService.transitionImport.mockRejectedValueOnce(
      new CatalogImportTransitionError('race'),
    );

    await service.ensureRunning('import-1', 'owner-1');
    await expect(
      service.ensureRunning('import-1', 'owner-1'),
    ).resolves.toBeUndefined();
    expect(importsService.transitionImport).toHaveBeenCalledTimes(1);
  });

  it('refuses to run items of a cancelled import', async () => {
    const { service, importsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'cancelled' }),
    );

    await expect(service.ensureRunning('import-1', 'owner-1')).rejects.toThrow(
      'Import import-1 is not runnable (status: cancelled)',
    );
    expect(importsService.transitionImport).not.toHaveBeenCalled();
  });

  it.each([['failed'], ['succeeded'], ['draft'], ['paused']] as Array<
    [string]
  >)('leaves %s imports to row-level guards', async (status: string) => {
    const { service, importsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: status as never }),
    );

    await expect(
      service.ensureRunning('import-1', 'owner-1'),
    ).resolves.toBeUndefined();
    expect(importsService.transitionImport).not.toHaveBeenCalled();
  });

  it.each([
    [{ created: 2, unchanged: 0, updated: 0, failed: 0 }, 'succeeded'],
    [
      { created: 1, unchanged: 0, updated: 0, failed: 1 },
      'partially_succeeded',
    ],
    [{ created: 0, unchanged: 0, updated: 0, failed: 2 }, 'failed'],
  ])('finalizes quiet imports with %j as %s', async (outcomes, expected) => {
    const { service, importsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({
        status: 'running',
        progress: {
          ...importSnapshot().progress,
          pending: 0,
          processing: 0,
          ...outcomes,
        },
      }),
    );
    importsService.transitionImport.mockResolvedValue({});

    await service.finalizeIfQuiet('import-1', 'owner-1');

    expect(importsService.transitionImport).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      expected,
    );
  });

  it('never finalizes imports with open rows', async () => {
    const { service, importsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({
        status: 'running',
        progress: { pending: 1, processing: 0 },
      }),
    );

    await service.finalizeIfQuiet('import-1', 'owner-1');

    expect(importsService.transitionImport).not.toHaveBeenCalled();
  });
});

describe('CatalogImportExecutionService.reconcileImport', () => {
  function activeProgress(overrides: Record<string, unknown> = {}) {
    return {
      total: 2,
      pending: 0,
      processing: 0,
      created: 0,
      unchanged: 0,
      updated: 0,
      conflict: 0,
      invalid: 0,
      failed: 0,
      discarded: 0,
      processed: 2,
      progressPct: 100,
      ...overrides,
    };
  }

  function createReconcileServices() {
    const importsService = {
      getImport: jest.fn(),
      reconcileCounters: jest
        .fn()
        .mockResolvedValue({ fixed: false, stored: {}, actual: {} }),
      transitionImport: jest.fn(),
    };
    const asyncJobsService = {
      requeueExpiredLeases: jest.fn().mockResolvedValue({ jobs: 0, items: 0 }),
      failExhausted: jest.fn().mockResolvedValue({ jobs: 0, items: 0 }),
      getJob: jest.fn(),
    };
    const service = new CatalogImportExecutionService(
      importsService as never as CatalogImportsService,
      asyncJobsService as never,
    );
    return { service, importsService, asyncJobsService };
  }

  it('does nothing for imports outside active execution states', async () => {
    const { service, importsService, asyncJobsService } =
      createReconcileServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'succeeded', progress: activeProgress() }),
    );

    const report = await service.reconcileImport('import-1', 'owner-1');

    expect(report).toMatchObject({
      importStatusBefore: 'succeeded',
      importStatusAfter: 'succeeded',
      jobStatus: null,
      openRows: 0,
      countersFixed: false,
      actions: ['none'],
    });
    expect(asyncJobsService.getJob).not.toHaveBeenCalled();
    expect(importsService.transitionImport).not.toHaveBeenCalled();
  });

  it('finalizes an import whose rows are all terminal', async () => {
    const { service, importsService, asyncJobsService } =
      createReconcileServices();
    const running = importSnapshot({
      status: 'running',
      asyncJobId: 'job-1',
      progress: activeProgress({ created: 2 }),
    });
    importsService.getImport
      .mockResolvedValueOnce(running)
      .mockResolvedValueOnce(running)
      .mockResolvedValueOnce(running)
      .mockResolvedValue(
        importSnapshot({ status: 'succeeded', progress: activeProgress() }),
      );
    asyncJobsService.getJob.mockResolvedValue({ status: 'succeeded' });
    importsService.transitionImport.mockResolvedValue(
      importSnapshot({ status: 'succeeded' }),
    );

    const report = await service.reconcileImport('import-1', 'owner-1');

    expect(importsService.transitionImport).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      'succeeded',
    );
    expect(report.actions).toContain('finalized');
    expect(report.importStatusAfter).toBe('succeeded');
  });

  it('fails a stuck import when its job is terminal with open rows', async () => {
    const { service, importsService, asyncJobsService } =
      createReconcileServices();
    const running = importSnapshot({
      status: 'running',
      asyncJobId: 'job-1',
      progress: activeProgress({ pending: 2, processed: 0 }),
    });
    importsService.getImport
      .mockResolvedValueOnce(running)
      .mockResolvedValueOnce(running)
      .mockResolvedValueOnce(running)
      .mockResolvedValueOnce(running)
      .mockResolvedValue(
        importSnapshot({
          status: 'failed',
          progress: activeProgress({ pending: 2, processed: 0 }),
        }),
      );
    asyncJobsService.getJob.mockResolvedValue({ status: 'failed' });
    importsService.transitionImport.mockResolvedValue(
      importSnapshot({ status: 'failed' }),
    );

    const report = await service.reconcileImport('import-1', 'owner-1');

    expect(importsService.transitionImport).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      'failed',
      expect.objectContaining({ lastError: expect.stringContaining('failed') }),
    );
    expect(report).toMatchObject({
      jobStatus: 'failed',
      openRows: 2,
      importStatusAfter: 'failed',
    });
    expect(report.actions).toContain('failed-stuck');
  });

  it('fails a stuck import when its job record is missing', async () => {
    const { service, importsService, asyncJobsService } =
      createReconcileServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({
        status: 'running',
        asyncJobId: 'job-1',
        progress: activeProgress({ processing: 1, processed: 1 }),
      }),
    );
    asyncJobsService.getJob.mockResolvedValue(null);
    importsService.transitionImport.mockResolvedValue(
      importSnapshot({ status: 'failed' }),
    );

    const report = await service.reconcileImport('import-1', 'owner-1');

    expect(report.jobStatus).toBe('missing');
    expect(report.actions).toContain('failed-stuck');
  });

  it('leaves imports with a live job untouched', async () => {
    const { service, importsService, asyncJobsService } =
      createReconcileServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({
        status: 'running',
        asyncJobId: 'job-1',
        progress: activeProgress({ processing: 1, processed: 1 }),
      }),
    );
    asyncJobsService.getJob.mockResolvedValue({ status: 'leased' });

    const report = await service.reconcileImport('import-1', 'owner-1');

    expect(importsService.transitionImport).not.toHaveBeenCalled();
    expect(report.actions).toContain('none');
  });

  it('reports an incomplete start without mutating the import', async () => {
    const { service, importsService } = createReconcileServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({
        status: 'queued',
        asyncJobId: null,
        progress: activeProgress({ pending: 2, processed: 0 }),
      }),
    );

    const report = await service.reconcileImport('import-1', 'owner-1');

    expect(importsService.transitionImport).not.toHaveBeenCalled();
    expect(report.actions).toContain('incomplete-start');
  });

  it('reports stuck validations without mutating them', async () => {
    const { service, importsService } = createReconcileServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'validating' }),
    );

    const report = await service.reconcileImport('import-1', 'owner-1');

    expect(importsService.transitionImport).not.toHaveBeenCalled();
    expect(report.actions).toContain('stuck-validating');
  });

  it('surfaces counter drift and recovery activity in the report', async () => {
    const { service, importsService, asyncJobsService } =
      createReconcileServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'succeeded', progress: activeProgress() }),
    );
    importsService.reconcileCounters.mockResolvedValue({
      fixed: true,
      stored: {},
      actual: {},
    });
    asyncJobsService.requeueExpiredLeases.mockResolvedValue({
      jobs: 1,
      items: 3,
    });

    const report = await service.reconcileImport('import-1', 'owner-1');

    expect(report.countersFixed).toBe(true);
    expect(report.requeued).toEqual({ jobs: 1, items: 3 });
    expect(report.actions).toEqual(
      expect.arrayContaining(['counters-fixed', 'leases-requeued']),
    );
  });
});

describe('CatalogImportExecutionService.pauseExecution', () => {
  it('pauses a running import and its job', async () => {
    const { service, importsService, asyncJobsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'running', asyncJobId: 'job-1' }),
    );
    asyncJobsService.pauseJob.mockResolvedValue(true);

    const result = await service.pauseExecution('import-1', 'owner-1');

    expect(importsService.transitionImport).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      'paused',
    );
    expect(asyncJobsService.pauseJob).toHaveBeenCalledWith('job-1');
    expect(result).toEqual({ status: 'paused', jobPaused: true });
  });

  it('pauses a queued import without a job', async () => {
    const { service, importsService, asyncJobsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'queued', asyncJobId: null }),
    );

    const result = await service.pauseExecution('import-1', 'owner-1');

    expect(asyncJobsService.pauseJob).not.toHaveBeenCalled();
    expect(result).toEqual({ status: 'paused', jobPaused: false });
  });

  it('refuses to pause finished imports', async () => {
    const { service, importsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'succeeded' }),
    );

    await expect(
      service.pauseExecution('import-1', 'owner-1'),
    ).rejects.toMatchObject({ name: 'CatalogImportTransitionError' });
  });
});

describe('CatalogImportExecutionService.resumeExecution', () => {
  it('resumes a paused import with a paused job', async () => {
    const { service, importsService, asyncJobsService } = createServices();
    importsService.getImport
      .mockResolvedValueOnce(
        importSnapshot({
          status: 'paused',
          asyncJobId: 'job-1',
          progress: { pending: 1, processing: 0 },
        }),
      )
      .mockResolvedValue(
        importSnapshot({
          status: 'running',
          asyncJobId: 'job-1',
          progress: { pending: 1, processing: 0 },
        }),
      );
    asyncJobsService.getJob
      .mockResolvedValueOnce({ id: 'job-1', status: 'paused' })
      .mockResolvedValueOnce({ id: 'job-1', status: 'queued' });
    asyncJobsService.resumeJob.mockResolvedValue(true);

    const result = await service.resumeExecution('import-1', 'owner-1');

    expect(importsService.transitionImport).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      'running',
    );
    expect(asyncJobsService.resumeJob).toHaveBeenCalledWith('job-1');
    expect(result).toMatchObject({
      jobId: 'job-1',
      replayed: true,
      status: 'running',
    });
  });

  it('replays a resume while the job is still active', async () => {
    const { service, importsService, asyncJobsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'paused', asyncJobId: 'job-1' }),
    );
    asyncJobsService.getJob.mockResolvedValue({
      id: 'job-1',
      status: 'leased',
    });

    const result = await service.resumeExecution('import-1', 'owner-1');

    expect(asyncJobsService.registerJob).not.toHaveBeenCalled();
    expect(result).toMatchObject({ jobId: 'job-1', replayed: true });
  });

  it('enqueues a fresh job when the previous one is gone', async () => {
    const { service, importsService, asyncJobsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({
        status: 'paused',
        asyncJobId: 'job-1',
        progress: { pending: 2, processing: 0 },
      }),
    );
    asyncJobsService.getJob
      .mockResolvedValueOnce({ id: 'job-1', status: 'failed' })
      .mockResolvedValue({ id: 'job-2', status: 'queued' });
    importsService.listRows
      .mockResolvedValueOnce([
        { clientRowId: 'a', rowIndex: 0 },
        { clientRowId: 'b', rowIndex: 1 },
      ])
      .mockResolvedValueOnce([]);
    asyncJobsService.listJobItems.mockResolvedValue([]);
    asyncJobsService.registerJob.mockResolvedValue({
      jobId: 'job-2',
      replayed: false,
    });

    const result = await service.resumeExecution('import-1', 'owner-1');

    expect(asyncJobsService.registerJob).toHaveBeenCalledWith(
      expect.objectContaining({ items: expect.any(Array) }),
    );
    expect(importsService.linkExecution).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      'job-2',
      { allowRelink: true },
    );
    expect(result).toMatchObject({ jobId: 'job-2', replayed: false });
  });

  it('refuses to resume imports that are not paused', async () => {
    const { service, importsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'running' }),
    );

    await expect(
      service.resumeExecution('import-1', 'owner-1'),
    ).rejects.toMatchObject({ name: 'CatalogImportTransitionError' });
  });
});

describe('CatalogImportExecutionService.cancelExecution', () => {
  it('moves a running import to cancelling and cancels its job', async () => {
    const { service, importsService, asyncJobsService } = createServices();
    importsService.getImport
      .mockResolvedValueOnce(
        importSnapshot({
          status: 'running',
          asyncJobId: 'job-1',
          progress: { pending: 1, processing: 1 },
        }),
      )
      .mockResolvedValue(
        importSnapshot({
          status: 'cancelling',
          asyncJobId: 'job-1',
          progress: { pending: 1, processing: 1 },
        }),
      );
    asyncJobsService.cancelJob.mockResolvedValue(true);

    const result = await service.cancelExecution('import-1', 'owner-1');

    expect(importsService.transitionImport).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      'cancelling',
    );
    expect(asyncJobsService.cancelJob).toHaveBeenCalledWith(
      'job-1',
      'Import cancelled by operator',
    );
    expect(result).toMatchObject({ status: 'cancelling', jobCancelled: true });
  });

  it('cancels quiet imports directly', async () => {
    const { service, importsService, asyncJobsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'ready', asyncJobId: null }),
    );

    const result = await service.cancelExecution('import-1', 'owner-1');

    expect(importsService.transitionImport).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      'cancelled',
    );
    expect(asyncJobsService.cancelJob).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: 'cancelled' });
  });

  it('completes a pending cancellation once quiet', async () => {
    const { service, importsService, asyncJobsService } = createServices();
    const cancelling = importSnapshot({
      status: 'cancelling',
      asyncJobId: 'job-1',
      progress: { pending: 2, processing: 0 },
    });
    importsService.getImport
      .mockResolvedValueOnce(cancelling)
      .mockResolvedValueOnce(cancelling)
      .mockResolvedValueOnce(cancelling)
      .mockResolvedValue(
        importSnapshot({
          status: 'cancelled',
          asyncJobId: 'job-1',
          progress: { pending: 2, processing: 0 },
        }),
      );
    asyncJobsService.getJob.mockResolvedValue({
      id: 'job-1',
      status: 'cancelled',
    });
    asyncJobsService.countItemsByStatus.mockResolvedValue({
      queued: 2,
      leased: 0,
      succeeded: 0,
      failed: 0,
    });

    const result = await service.cancelExecution('import-1', 'owner-1');

    expect(importsService.transitionImport).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      'cancelled',
    );
    expect(result).toMatchObject({ status: 'cancelled' });
  });

  it('refuses to cancel finished imports', async () => {
    const { service, importsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'failed' }),
    );

    await expect(
      service.cancelExecution('import-1', 'owner-1'),
    ).rejects.toMatchObject({ name: 'CatalogImportTransitionError' });
  });
});

describe('CatalogImportExecutionService.retryImportRows', () => {
  it('refuses retries while the import is still active', async () => {
    const { service, importsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'running' }),
    );

    await expect(
      service.retryImportRows('import-1', 'owner-1'),
    ).rejects.toMatchObject({ name: 'CatalogImportTransitionError' });
  });

  it('refuses retries while the previous job is still active', async () => {
    const { service, importsService, asyncJobsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'failed', asyncJobId: 'job-1' }),
    );
    asyncJobsService.getJob.mockResolvedValue({
      id: 'job-1',
      status: 'leased',
    });

    await expect(
      service.retryImportRows('import-1', 'owner-1'),
    ).rejects.toMatchObject({ name: 'CatalogImportTransitionError' });
  });

  it('retries failed rows with a new round and relinked job', async () => {
    const { service, importsService, asyncJobsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'failed', asyncJobId: 'job-1' }),
    );
    asyncJobsService.getJob.mockResolvedValue({
      id: 'job-1',
      status: 'failed',
    });
    importsService.listRows
      .mockResolvedValueOnce([
        { clientRowId: 'a', rowIndex: 0, status: 'failed' },
        { clientRowId: 'b', rowIndex: 1, status: 'conflict' },
        { clientRowId: 'c', rowIndex: 2, status: 'created' },
      ])
      .mockResolvedValueOnce([]);
    importsService.prepareRetryRound.mockResolvedValue(2);
    asyncJobsService.registerJob.mockResolvedValue({
      jobId: 'job-2',
      replayed: false,
    });
    asyncJobsService.listJobItems.mockResolvedValue([]);

    const result = await service.retryImportRows('import-1', 'owner-1');

    expect(importsService.transitionRow).toHaveBeenCalledWith(
      'import-1',
      'a',
      'owner-1',
      'pending',
    );
    expect(asyncJobsService.registerJob).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: 'catalog-import:import-1:retry:2',
      }),
    );
    expect(importsService.linkExecution).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      'job-2',
      { allowRelink: true },
    );
    expect(importsService.transitionImport).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      'queued',
    );
    expect(result).toMatchObject({
      jobId: 'job-2',
      round: 2,
      retried: ['a', 'b'],
      totalItems: 2,
    });
  });

  it('reports skipped rows for explicit selections', async () => {
    const { service, importsService, asyncJobsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'partially_succeeded', asyncJobId: null }),
    );
    importsService.getRow
      .mockResolvedValueOnce({ clientRowId: 'a', status: 'failed' })
      .mockResolvedValueOnce({ clientRowId: 'b', status: 'created' })
      .mockRejectedValueOnce(new Error('missing'));
    importsService.prepareRetryRound.mockResolvedValue(1);
    asyncJobsService.registerJob.mockResolvedValue({
      jobId: 'job-3',
      replayed: false,
    });
    asyncJobsService.listJobItems.mockResolvedValue([]);

    const result = await service.retryImportRows('import-1', 'owner-1', [
      'a',
      'b',
      'missing',
    ]);

    expect(result.retried).toEqual(['a']);
    expect(result.skipped).toEqual([
      { clientRowId: 'b', reason: 'not-retryable:created' },
      { clientRowId: 'missing', reason: 'not-found' },
    ]);
  });

  it('returns an empty report when nothing is retryable', async () => {
    const { service, importsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'succeeded' }),
    );
    importsService.listRows.mockResolvedValue([]);

    const result = await service.retryImportRows('import-1', 'owner-1');

    expect(result).toMatchObject({ jobId: null, retried: [] });
  });
});

describe('CatalogImportExecutionService.finalizeIfQuiet cancellations', () => {
  it('closes cancelling imports once no rows are active', async () => {
    const { service, importsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({
        status: 'cancelling',
        progress: { pending: 2, processing: 0 },
      }),
    );

    await service.finalizeIfQuiet('import-1', 'owner-1');

    expect(importsService.transitionImport).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      'cancelled',
    );
  });

  it('keeps cancelling imports open while rows are active', async () => {
    const { service, importsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({
        status: 'cancelling',
        progress: { pending: 1, processing: 1 },
      }),
    );

    await service.finalizeIfQuiet('import-1', 'owner-1');

    expect(importsService.transitionImport).not.toHaveBeenCalled();
  });

  it('treats discarded rows as non-successful outcomes', async () => {
    const { service, importsService } = createServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({
        status: 'running',
        progress: {
          total: 2,
          pending: 0,
          processing: 0,
          created: 1,
          unchanged: 0,
          updated: 0,
          conflict: 0,
          invalid: 0,
          failed: 0,
          discarded: 1,
          processed: 2,
          progressPct: 100,
        },
      }),
    );

    await service.finalizeIfQuiet('import-1', 'owner-1');

    expect(importsService.transitionImport).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      'partially_succeeded',
    );
  });
});

describe('CatalogImportExecutionService.reconcileImport management states', () => {
  function createReconcileOnlyServices() {
    const importsService = {
      getImport: jest.fn(),
      reconcileCounters: jest
        .fn()
        .mockResolvedValue({ fixed: false, stored: {}, actual: {} }),
      transitionImport: jest.fn(),
    };
    const asyncJobsService = {
      requeueExpiredLeases: jest.fn().mockResolvedValue({ jobs: 0, items: 0 }),
      failExhausted: jest.fn().mockResolvedValue({ jobs: 0, items: 0 }),
      getJob: jest.fn(),
      countItemsByStatus: jest.fn(),
    };
    const service = new CatalogImportExecutionService(
      importsService as never as CatalogImportsService,
      asyncJobsService as never,
    );
    return { service, importsService, asyncJobsService };
  }

  function quietProgress(overrides: Record<string, unknown> = {}) {
    return {
      total: 2,
      pending: 2,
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
      ...overrides,
    };
  }

  it('reports paused imports without touching them', async () => {
    const { service, importsService } = createReconcileOnlyServices();
    importsService.getImport.mockResolvedValue(
      importSnapshot({
        status: 'paused',
        asyncJobId: 'job-1',
        progress: quietProgress(),
      }),
    );

    const report = await service.reconcileImport('import-1', 'owner-1');

    expect(importsService.transitionImport).not.toHaveBeenCalled();
    expect(report).toMatchObject({
      importStatusAfter: 'paused',
      actions: ['none'],
    });
  });

  it('completes cancellations once rows stop being active', async () => {
    const { service, importsService } = createReconcileOnlyServices();
    const cancelling = importSnapshot({
      status: 'cancelling',
      asyncJobId: 'job-1',
      progress: quietProgress(),
    });
    importsService.getImport
      .mockResolvedValueOnce(cancelling)
      .mockResolvedValueOnce(cancelling)
      .mockResolvedValueOnce(cancelling)
      .mockResolvedValue(
        importSnapshot({
          status: 'cancelled',
          asyncJobId: 'job-1',
          progress: quietProgress(),
        }),
      );
    importsService.transitionImport.mockResolvedValue(
      importSnapshot({ status: 'cancelled' }),
    );

    const report = await service.reconcileImport('import-1', 'owner-1');

    expect(importsService.transitionImport).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      'cancelled',
    );
    expect(report).toMatchObject({
      importStatusAfter: 'cancelled',
      actions: ['finalized'],
    });
  });
});
