import { ConfigService } from '@nestjs/config';
import { AsyncJobTerminalError } from '../handlers/async-job-handler';
import { AsyncJobHandlerRegistry } from '../registry/async-job-handler-registry.service';
import { AsyncJobsWorker } from '../workers/async-jobs.worker';

describe('AsyncJobsWorker', () => {
  const lockedUntil = new Date(Date.now() + 60_000);
  const claim = {
    jobId: 'job-1',
    kind: 'import-concerts',
    attemptCount: 1,
    lockedUntil,
  };
  const item = {
    itemId: 'item-1',
    jobId: 'job-1',
    inputIndex: 0,
    attemptCount: 1,
    lockedUntil,
  };

  function createWorker(handleItem?: jest.Mock) {
    const jobsService = {
      cleanupTerminalJobs: jest.fn().mockResolvedValue(0),
      requeueExpiredLeases: jest.fn().mockResolvedValue({ jobs: 0, items: 0 }),
      failExhausted: jest.fn().mockResolvedValue({ jobs: 0, items: 0 }),
      claimJobs: jest.fn().mockResolvedValue([claim]),
      getClaimedJob: jest.fn().mockResolvedValue(claim),
      heartbeatJob: jest.fn().mockResolvedValue(true),
      claimItems: jest.fn(),
      renewJobLease: jest
        .fn()
        .mockResolvedValue(new Date(Date.now() + 120_000)),
      getClaimedItem: jest.fn().mockResolvedValue(item),
      readJobPayloadRow: jest.fn().mockResolvedValue([{ payload: {} }]),
      readItemPayloadRow: jest.fn().mockResolvedValue([{ payload: {} }]),
      completeItemAs: jest.fn().mockResolvedValue(true),
      retryItemOrFail: jest.fn().mockResolvedValue('requeued'),
      completeJobAs: jest.fn().mockResolvedValue(true),
      finalizeJob: jest.fn().mockResolvedValue('succeeded'),
    };
    const registry = new AsyncJobHandlerRegistry();
    registry.register({
      kind: 'import-concerts',
      handleItem: handleItem ?? jest.fn().mockResolvedValue(undefined),
    });
    const config = new ConfigService({});
    const worker = new AsyncJobsWorker(config, jobsService as never, registry);
    return { worker, jobsService, registry };
  }

  it('processes claimed items and finalizes the job', async () => {
    const handleItem = jest.fn().mockResolvedValue(undefined);
    const { worker, jobsService } = createWorker(handleItem);
    jobsService.claimItems
      .mockResolvedValueOnce([item])
      .mockResolvedValueOnce([]);

    await worker.processBatch();

    expect(handleItem).toHaveBeenCalledTimes(1);
    expect(handleItem).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: 'job-1', itemId: 'item-1' }),
    );
    expect(jobsService.completeItemAs).toHaveBeenCalledWith(
      'item-1',
      'succeeded',
      lockedUntil,
      expect.any(String),
    );
    expect(jobsService.finalizeJob).toHaveBeenCalledWith(
      'job-1',
      expect.any(Date),
      expect.any(String),
    );
    expect(jobsService.retryItemOrFail).not.toHaveBeenCalled();
  });

  it('renews the job lease between item batches', async () => {
    const { worker, jobsService } = createWorker();
    jobsService.claimItems
      .mockResolvedValueOnce([item])
      .mockResolvedValueOnce([item])
      .mockResolvedValueOnce([]);

    await worker.processBatch();

    expect(jobsService.renewJobLease).toHaveBeenCalledTimes(2);
    expect(jobsService.renewJobLease).toHaveBeenCalledWith(
      'job-1',
      expect.any(String),
      expect.any(Number),
    );
    expect(jobsService.finalizeJob).toHaveBeenCalledTimes(1);
  });

  it('stops processing when the job lease is lost', async () => {
    const { worker, jobsService } = createWorker();
    jobsService.claimItems
      .mockResolvedValueOnce([item])
      .mockResolvedValueOnce([item])
      .mockResolvedValueOnce([]);
    jobsService.renewJobLease.mockResolvedValueOnce(
      new Date(Date.now() + 120_000),
    );
    jobsService.renewJobLease.mockResolvedValueOnce(null);

    await worker.processBatch();

    expect(jobsService.finalizeJob).not.toHaveBeenCalled();
  });

  it('retries a transient failure with bounded backoff', async () => {
    const { worker, jobsService } = createWorker(
      jest.fn().mockRejectedValue(new Error('smtp timeout')),
    );
    jobsService.claimItems
      .mockResolvedValueOnce([{ ...item, attemptCount: 3 }])
      .mockResolvedValueOnce([]);

    await worker.processBatch();

    expect(jobsService.retryItemOrFail).toHaveBeenCalledWith(
      'item-1',
      120,
      lockedUntil,
      expect.any(String),
      'smtp timeout',
    );
    expect(jobsService.completeItemAs).not.toHaveBeenCalled();
  });

  it('fails an item marked terminal without retrying', async () => {
    const { worker, jobsService } = createWorker(
      jest.fn().mockRejectedValue(new AsyncJobTerminalError('bad row')),
    );
    jobsService.claimItems
      .mockResolvedValueOnce([item])
      .mockResolvedValueOnce([]);

    await worker.processBatch();

    expect(jobsService.completeItemAs).toHaveBeenCalledWith(
      'item-1',
      'failed',
      lockedUntil,
      expect.any(String),
      'bad row',
    );
    expect(jobsService.retryItemOrFail).not.toHaveBeenCalled();
  });

  it('fails a job with unregistered kind without touching items', async () => {
    const { worker, jobsService } = createWorker();
    jobsService.getClaimedJob.mockResolvedValue({
      ...claim,
      kind: 'no-such-kind',
    });

    await worker.processBatch();

    expect(jobsService.claimItems).not.toHaveBeenCalled();
    expect(jobsService.completeJobAs).toHaveBeenCalledWith(
      'job-1',
      'failed',
      lockedUntil,
      expect.any(String),
      expect.stringContaining('no-such-kind'),
    );
  });

  it('skips a job whose lease was lost before processing', async () => {
    const { worker, jobsService } = createWorker();
    jobsService.getClaimedJob.mockResolvedValue(null);

    await worker.processBatch();

    expect(jobsService.claimItems).not.toHaveBeenCalled();
    expect(jobsService.finalizeJob).not.toHaveBeenCalled();
  });

  it('never runs two batches concurrently', async () => {
    const { worker, jobsService } = createWorker();
    jobsService.claimItems.mockResolvedValue([]);
    let release: (() => void) | undefined;
    jobsService.cleanupTerminalJobs.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          release = () => resolve(0);
        }),
    );

    const first = worker.processBatch();
    const second = worker.processBatch();
    release?.();
    await Promise.all([first, second]);

    expect(jobsService.claimJobs).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid worker configuration', () => {
    const config = new ConfigService({ ASYNC_JOBS_WORKER_POLL_MS: 'abc' });
    const worker = new AsyncJobsWorker(
      config,
      {} as never,
      new AsyncJobHandlerRegistry(),
    );

    expect(() => worker.onModuleInit()).toThrow(
      'Async jobs worker configuration is invalid',
    );
  });
});
