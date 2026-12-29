import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { CreateAsyncJobs1798200000000 } from '../../migrations/1798200000000-CreateAsyncJobs';
import { AsyncJobsService } from '../async-jobs.service';

const enabled = process.env.ASYNC_JOBS_PG_INTEGRATION === '1';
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
      'Async jobs PostgreSQL integration requires loopback PostgreSQL and a DB_NAME starting with i1_11b_.',
    );
  }
}

integrationSuite('Async jobs PostgreSQL integration', () => {
  let adminDataSource: DataSource;
  let dataSource: DataSource;
  let peerDataSource: DataSource;
  let service: AsyncJobsService;
  let schemaName: string;

  async function migrate(): Promise<void> {
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await new CreateAsyncJobs1798200000000().up(runner);
      await runner.commitTransaction();
    } catch (error) {
      await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
  }

  beforeAll(async () => {
    assertIsolatedTarget();
    schemaName = `i1_11b_${randomUUID().replaceAll('-', '')}`;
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

    const schemaOptions = {
      ...connectionOptions,
      schema: schemaName,
      extra: { max: 4, options: `-c search_path=${schemaName},public` },
    };
    dataSource = new DataSource(schemaOptions);
    peerDataSource = new DataSource(schemaOptions);
    await dataSource.initialize();
    await peerDataSource.initialize();
    await migrate();
    service = new AsyncJobsService(dataSource);
  });

  afterAll(async () => {
    await dataSource?.destroy();
    await peerDataSource?.destroy();
    if (adminDataSource?.isInitialized) {
      await adminDataSource.query(
        `DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`,
      );
      await adminDataSource.destroy();
    }
  });

  it('registers, claims, completes and finalizes a job with items', async () => {
    const registered = await service.registerJob({
      kind: 'test-kind',
      idempotencyKey: `key-${randomUUID()}`,
      items: [{ payload: { row: 1 } }, { payload: { row: 2 } }],
    });
    expect(registered.replayed).toBe(false);

    const peerService = new AsyncJobsService(peerDataSource);
    const claims = await service.claimJobs(10, 60, 'worker-a');
    expect(claims).toHaveLength(1);
    const claim = claims[0];
    if (!claim) throw new Error('Expected a claimed job');

    expect(
      await peerService.getClaimedJob(
        claim.jobId,
        claim.lockedUntil,
        'worker-b',
      ),
    ).toBeNull();

    const items = await service.claimItems(claim.jobId, 50, 60, 'worker-a');
    expect(items.map((item) => item.inputIndex)).toEqual([0, 1]);
    for (const item of items) {
      expect(
        await service.completeItemAs(
          item.itemId,
          'succeeded',
          item.lockedUntil,
          'worker-a',
        ),
      ).toBe(true);
    }

    await expect(
      service.finalizeJob(claim.jobId, claim.lockedUntil, 'worker-a'),
    ).resolves.toBe('succeeded');
  });

  it('replays an idempotent registration without duplicating rows', async () => {
    const key = `key-${randomUUID()}`;
    const first = await service.registerJob({
      kind: 'test-kind',
      idempotencyKey: key,
      items: [{ payload: { row: 1 } }],
    });
    const second = await service.registerJob({
      kind: 'test-kind',
      idempotencyKey: key,
      items: [{ payload: { row: 1 } }],
    });

    expect(first.replayed).toBe(false);
    expect(second).toEqual({ jobId: first.jobId, replayed: true });
  });

  it('recovers a lease expired by a vanished worker', async () => {
    const registered = await service.registerJob({ kind: 'test-kind' });
    const claims = await service.claimJobs(10, 60, 'worker-gone');
    const claim = claims.find(
      (candidate) => candidate.jobId === registered.jobId,
    );
    if (!claim) throw new Error('Expected a claimed job');

    await dataSource.query(
      `UPDATE async_jobs SET locked_until = clock_timestamp() - INTERVAL '1 second' WHERE id = $1`,
      [claim.jobId],
    );

    const recovered = await service.requeueExpiredLeases(100, 30, 900);
    expect(recovered.jobs).toBeGreaterThanOrEqual(1);

    const retry = await service.claimJobs(10, 60, 'worker-back');
    const retried = retry.find((candidate) => candidate.jobId === claim.jobId);
    expect(retried?.attemptCount).toBe(claim.attemptCount + 1);
  });

  it('fails exhausted items and aggregates a partial job', async () => {
    const registered = await service.registerJob({
      kind: 'test-kind',
      items: [{ payload: {} }, { payload: {}, maxAttempts: 1 }],
    });
    const claims = await service.claimJobs(10, 60, 'worker-a');
    const claim = claims.find(
      (candidate) => candidate.jobId === registered.jobId,
    );
    if (!claim) throw new Error('Expected a claimed job');

    const items = await service.claimItems(claim.jobId, 50, 60, 'worker-a');
    expect(items).toHaveLength(2);
    const first = items[0];
    const second = items[1];
    if (!first || !second) throw new Error('Expected two claimed items');

    expect(
      await service.completeItemAs(
        first.itemId,
        'succeeded',
        first.lockedUntil,
        'worker-a',
      ),
    ).toBe(true);
    await expect(
      service.retryItemOrFail(
        second.itemId,
        0,
        second.lockedUntil,
        'worker-a',
        'row is invalid',
      ),
    ).resolves.toBe('failed');

    await expect(
      service.finalizeJob(claim.jobId, claim.lockedUntil, 'worker-a'),
    ).resolves.toBe('partially_succeeded');
  });
});
