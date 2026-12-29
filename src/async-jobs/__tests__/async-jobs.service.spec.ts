import {
  AsyncJobsService,
  computeAsyncJobBackoffSeconds,
  sanitizeAsyncJobError,
} from '../async-jobs.service';

function createService(query: jest.Mock) {
  const dataSource = {
    query,
    transaction: (callback: (manager: { query: jest.Mock }) => unknown) =>
      callback({ query }),
  } as never;
  return new AsyncJobsService(dataSource);
}

describe('computeAsyncJobBackoffSeconds', () => {
  it('backs off exponentially from the first attempt', () => {
    expect(computeAsyncJobBackoffSeconds(1, 30, 900)).toBe(30);
    expect(computeAsyncJobBackoffSeconds(2, 30, 900)).toBe(60);
    expect(computeAsyncJobBackoffSeconds(3, 30, 900)).toBe(120);
  });

  it('caps the delay at the configured maximum', () => {
    expect(computeAsyncJobBackoffSeconds(10, 30, 900)).toBe(900);
    expect(computeAsyncJobBackoffSeconds(1, 1200, 900)).toBe(900);
  });
});

describe('sanitizeAsyncJobError', () => {
  it('keeps the error message without logging payloads', () => {
    expect(sanitizeAsyncJobError(new Error('smtp timeout'))).toBe(
      'smtp timeout',
    );
  });

  it('truncates very long messages', () => {
    expect(sanitizeAsyncJobError(new Error('x'.repeat(5000)))).toHaveLength(
      2000,
    );
  });

  it('falls back for non-error rejections', () => {
    expect(sanitizeAsyncJobError('boom')).toBe('Unknown error');
    expect(sanitizeAsyncJobError(null)).toBe('Unknown error');
  });
});

describe('AsyncJobsService.registerJob', () => {
  it('inserts the job and its items in order without idempotency key', async () => {
    const query = jest.fn();
    query.mockResolvedValueOnce([{ id: 'job-1' }]);
    query.mockResolvedValue([]);
    const service = createService(query);

    const result = await service.registerJob({
      kind: 'import-concerts',
      priority: 3,
      items: [{ payload: { row: 1 } }, { payload: { row: 2 } }],
    });

    expect(result).toEqual({ jobId: 'job-1', replayed: false });
    expect(query.mock.calls[0]?.[0]).toContain('INSERT INTO async_jobs');
    expect(query.mock.calls[0]?.[0]).not.toContain('ON CONFLICT');
    const itemCalls = query.mock.calls.slice(1);
    expect(itemCalls).toHaveLength(1);
    expect(itemCalls[0]?.[0]).toContain('INSERT INTO async_job_items');
    expect(itemCalls[0]?.[0]).not.toContain('ON CONFLICT');
    expect(itemCalls[0]?.[1]).toEqual(
      expect.arrayContaining([
        expect.any(String),
        'job-1',
        0,
        { row: 1 },
        5,
        expect.any(String),
        'job-1',
        1,
        { row: 2 },
        5,
      ]),
    );
  });

  it('batches keyed items in chunks with identical idempotency semantics', async () => {
    const query = jest.fn();
    query.mockResolvedValueOnce([{ id: 'job-1' }]);
    query.mockResolvedValue([]);
    const service = createService(query);
    const items = Array.from({ length: 1200 }, (_, index) => ({
      payload: { row: index },
      idempotencyKey: `row-${index}`,
    }));

    await service.registerJob({ kind: 'bulk', items });

    const itemCalls = query.mock.calls.slice(1);
    expect(itemCalls).toHaveLength(3);
    for (const call of itemCalls) {
      expect(call?.[0]).toContain(
        'ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING',
      );
    }
    expect(itemCalls[0]?.[1]).toHaveLength(500 * 6);
    expect(itemCalls[2]?.[1]).toHaveLength(200 * 6);
  });

  it('replays an existing registration without duplicating items', async () => {
    const query = jest.fn();
    query.mockResolvedValueOnce([]);
    query.mockResolvedValueOnce([{ id: 'job-9' }]);
    const service = createService(query);

    const result = await service.registerJob({
      kind: 'import-concerts',
      idempotencyKey: 'client-key',
      items: [{ payload: { row: 1 } }],
    });

    expect(result).toEqual({ jobId: 'job-9', replayed: true });
    expect(query.mock.calls[0]?.[0]).toContain(
      'ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING',
    );
    expect(query).toHaveBeenCalledTimes(2);
  });
});

describe('AsyncJobsService claim and ownership', () => {
  it('claims with SKIP LOCKED and maps candidate rows', async () => {
    const lockedUntil = new Date('2026-01-01T00:01:00.000Z');
    const query = jest.fn().mockResolvedValue([
      {
        job_id: 'job-1',
        kind: 'import-concerts',
        attempt_count: 1,
        locked_until: lockedUntil,
      },
    ]);
    const service = createService(query);

    const claims = await service.claimJobs(10, 60, 'worker-a');

    expect(query.mock.calls[0]?.[0]).toContain('FOR UPDATE');
    expect(query.mock.calls[0]?.[0]).toContain('SKIP LOCKED');
    expect(query.mock.calls[0]?.[1]).toEqual([10, 60, 'worker-a', null]);
    expect(claims).toEqual([
      {
        jobId: 'job-1',
        kind: 'import-concerts',
        attemptCount: 1,
        lockedUntil,
      },
    ]);
  });

  it('returns null when another worker owns the lease', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const service = createService(query);

    await expect(
      service.getClaimedJob('job-1', new Date(), 'worker-a'),
    ).resolves.toBeNull();
  });

  it('reports heartbeat and completion as ownership booleans', async () => {
    const query = jest.fn();
    query.mockResolvedValueOnce([[{ id: 'job-1' }], 1]);
    query.mockResolvedValueOnce([[], 0]);
    const service = createService(query);
    const lockedUntil = new Date();

    await expect(
      service.heartbeatJob('job-1', lockedUntil, 'worker-a'),
    ).resolves.toBe(true);
    await expect(
      service.completeJobAs('job-1', 'succeeded', lockedUntil, 'worker-b'),
    ).resolves.toBe(false);
  });
});

describe('AsyncJobsService items and aggregation', () => {
  it('requeues a failed item with exponential delay', async () => {
    const query = jest.fn().mockResolvedValue([{ id: 'item-1' }]);
    const service = createService(query);
    const lockedUntil = new Date();

    await expect(
      service.retryItemOrFail('item-1', 60, lockedUntil, 'worker-a', 'timeout'),
    ).resolves.toBe('requeued');
    expect(query.mock.calls[0]?.[1]?.[1]).toBe(60);
  });

  it('marks the item failed when attempts are exhausted', async () => {
    const query = jest.fn();
    query.mockResolvedValueOnce([]);
    query.mockResolvedValueOnce([]);
    const service = createService(query);
    const lockedUntil = new Date();

    await expect(
      service.retryItemOrFail('item-1', 60, lockedUntil, 'worker-a', 'timeout'),
    ).resolves.toBe('failed');
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1]?.[0]).toContain("status = 'failed'");
  });

  it('does not finalize a job with open items', async () => {
    const query = jest
      .fn()
      .mockResolvedValue([{ succeeded: 1, failed: 0, open: 2 }]);
    const service = createService(query);

    await expect(
      service.finalizeJob('job-1', new Date(), 'worker-a'),
    ).resolves.toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ succeeded: 2, failed: 0, open: 0 }, 'succeeded'],
    [{ succeeded: 1, failed: 1, open: 0 }, 'partially_succeeded'],
    [{ succeeded: 0, failed: 2, open: 0 }, 'failed'],
    [{ succeeded: 0, failed: 0, open: 0 }, 'succeeded'],
  ])('aggregates %j as %s', async (aggregate, expected) => {
    const query = jest.fn();
    query.mockResolvedValueOnce([aggregate]);
    query.mockResolvedValueOnce([{ id: 'job-1' }]);
    const service = createService(query);

    await expect(
      service.finalizeJob('job-1', new Date(), 'worker-a'),
    ).resolves.toBe(expected);
  });

  it('recovers expired leases and retires exhausted rows in batches', async () => {
    const query = jest.fn();
    query.mockResolvedValueOnce([{ requeued: 2 }]);
    query.mockResolvedValueOnce([{ requeued: 1 }]);
    query.mockResolvedValueOnce([{ failed: 0 }]);
    query.mockResolvedValueOnce([{ failed: 3 }]);
    query.mockResolvedValueOnce([{ deleted_count: 4 }]);
    const service = createService(query);

    await expect(service.requeueExpiredLeases(100, 30, 900)).resolves.toEqual({
      jobs: 2,
      items: 1,
    });
    await expect(
      service.failExhausted(100, 'Async job attempts exhausted'),
    ).resolves.toEqual({ jobs: 0, items: 3 });
    await expect(service.cleanupTerminalJobs(30, 500)).resolves.toBe(4);
    expect(query.mock.calls[0]?.[0]).toContain('locked_until <=');
    expect(query.mock.calls[2]?.[0]).toContain('attempt_count >=');
  });
});

describe('AsyncJobsService.countItemsByStatus', () => {
  it('aggregates item states for a job', async () => {
    const query = jest
      .fn()
      .mockResolvedValue([{ queued: 2, leased: 1, succeeded: 5, failed: 0 }]);
    const service = createService(query);

    await expect(service.countItemsByStatus('job-1')).resolves.toEqual({
      queued: 2,
      leased: 1,
      succeeded: 5,
      failed: 0,
    });
    expect(query).toHaveBeenCalledWith(expect.stringContaining('FILTER'), [
      'job-1',
    ]);
  });
});

describe('AsyncJobsService pause/resume/cancel', () => {
  it('pauses queued or leased jobs and clears their lease', async () => {
    const query = jest.fn().mockResolvedValue([[{ id: 'job-1' }], 1]);
    const service = createService(query);

    await expect(service.pauseJob('job-1')).resolves.toBe(true);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("SET status = 'paused'"),
      ['job-1'],
    );
  });

  it('reports jobs that cannot be paused', async () => {
    const query = jest.fn().mockResolvedValue([[], 0]);
    const service = createService(query);

    await expect(service.pauseJob('job-1')).resolves.toBe(false);
  });

  it('resumes paused jobs back to queued', async () => {
    const query = jest.fn().mockResolvedValue([[{ id: 'job-1' }], 1]);
    const service = createService(query);

    await expect(service.resumeJob('job-1')).resolves.toBe(true);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("SET status = 'queued'"),
      ['job-1'],
    );
  });

  it('cancels active jobs with a terminal state', async () => {
    const query = jest.fn().mockResolvedValue([[{ id: 'job-1' }], 1]);
    const service = createService(query);

    await expect(
      service.cancelJob('job-1', 'Import cancelled by operator'),
    ).resolves.toBe(true);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("SET status = 'cancelled'"),
      ['job-1', 'Import cancelled by operator'],
    );
  });
});
