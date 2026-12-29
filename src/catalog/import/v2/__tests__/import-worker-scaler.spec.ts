import { ConfigService } from '@nestjs/config';
import { HerokuApiClient } from '../heroku/heroku-api-client.service';
import { ImportWorkerScaler } from '../heroku/import-worker-scaler.service';

const TOKEN = 'test-token';

function createServices(options: {
  enabled?: boolean;
  queryImpl?: (sql: string, params: unknown[]) => unknown;
  formation?: Array<{ type: string; quantity: number; size: string }>;
  scaleImpl?: (type: string, quantity: number) => unknown;
}) {
  const config = new ConfigService({
    IMPORT_WORKER_HEROKU_ENABLED: options.enabled === false ? 'false' : 'true',
    IMPORT_WORKER_HEROKU_API_TOKEN: TOKEN,
    IMPORT_WORKER_HEROKU_APP: 'riffvalley-test',
  });
  const dataSource = {
    query: jest.fn(async (sql: string, params: unknown[]) =>
      options.queryImpl ? options.queryImpl(sql, params) : [{ pending: true }],
    ),
  };
  const heroku = new HerokuApiClient(config);
  const getFormation = jest.fn(async () => options.formation ?? []);
  const setFormationQuantity = jest.fn(
    async (type: string, quantity: number) =>
      options.scaleImpl
        ? options.scaleImpl(type, quantity)
        : [{ type, quantity, size: 'basic' }],
  );
  heroku.getFormation = getFormation as never;
  heroku.setFormationQuantity = setFormationQuantity as never;
  heroku.getDynos = jest.fn(async () => []) as never;
  const scaler = new ImportWorkerScaler(dataSource as never, config, heroku);
  return { scaler, dataSource, getFormation, setFormationQuantity, heroku };
}

describe('ImportWorkerScaler', () => {
  it('starts the worker when the formation is at zero', async () => {
    const { scaler, setFormationQuantity } = createServices({
      formation: [{ type: 'worker', quantity: 0, size: 'basic' }],
    });

    await expect(scaler.ensureWorkerRunning('import-start')).resolves.toBe(
      'started',
    );
    expect(setFormationQuantity).toHaveBeenCalledWith('worker', 1);
  });

  it('does not duplicate scale-ups when already running or concurrent', async () => {
    const { scaler, setFormationQuantity } = createServices({
      formation: [{ type: 'worker', quantity: 1, size: 'basic' }],
    });

    await expect(scaler.ensureWorkerRunning('a')).resolves.toBe(
      'already-running',
    );
    await expect(
      await Promise.all([
        scaler.ensureWorkerRunning('b'),
        scaler.ensureWorkerRunning('c'),
      ]),
    ).toEqual(['already-running', 'already-running']);
    expect(setFormationQuantity).not.toHaveBeenCalled();
  });

  it('shares a single in-flight start between concurrent callers', async () => {
    let calls = 0;
    const { scaler, setFormationQuantity } = createServices({
      formation: [{ type: 'worker', quantity: 0, size: 'basic' }],
      scaleImpl: () => {
        calls += 1;
        return [{ type: 'worker', quantity: 1, size: 'basic' }];
      },
    });

    await expect(
      await Promise.all([
        scaler.ensureWorkerRunning('a'),
        scaler.ensureWorkerRunning('b'),
      ]),
    ).toEqual(['started', 'started']);
    expect(calls).toBe(1);
    expect(setFormationQuantity).toHaveBeenCalledTimes(1);
  });

  it('stops the worker when no V2 work is pending', async () => {
    const { scaler, setFormationQuantity } = createServices({
      formation: [{ type: 'worker', quantity: 1, size: 'basic' }],
      queryImpl: () => [{ pending: false }],
    });

    await expect(scaler.maybeStopWhenIdle()).resolves.toBe('stopped');
    expect(setFormationQuantity).toHaveBeenCalledWith('worker', 0);
  });

  it('keeps the worker up while imports, jobs or items are active', async () => {
    const pendingCases: Array<(sql: string) => unknown> = [
      (sql) =>
        sql.includes('catalog_imports')
          ? [{ pending: true }]
          : [{ pending: false }],
      (sql) =>
        sql.includes('async_jobs') && !sql.includes('async_job_items')
          ? [{ pending: true }]
          : [{ pending: false }],
      (sql) =>
        sql.includes('async_job_items')
          ? [{ pending: true }]
          : [{ pending: false }],
    ];
    for (const queryImpl of pendingCases) {
      const { scaler, setFormationQuantity } = createServices({
        formation: [{ type: 'worker', quantity: 1, size: 'basic' }],
        queryImpl,
      });
      await expect(scaler.maybeStopWhenIdle()).resolves.toBe('active');
      expect(setFormationQuantity).not.toHaveBeenCalled();
    }
  });

  it('treats database errors as pending work and never throws', async () => {
    const { scaler } = createServices({
      formation: [{ type: 'worker', quantity: 1, size: 'basic' }],
      queryImpl: () => {
        throw new Error('connection lost');
      },
    });

    await expect(scaler.hasPendingV2Work()).resolves.toBe(true);
    await expect(scaler.maybeStopWhenIdle()).resolves.toBe('active');
  });

  it('degrades gracefully when Heroku fails and stays off when disabled', async () => {
    const failingStart = createServices({
      formation: [{ type: 'worker', quantity: 0, size: 'basic' }],
      scaleImpl: () => {
        throw new Error('socket hang up');
      },
    });
    await expect(failingStart.scaler.ensureWorkerRunning('x')).resolves.toBe(
      'degraded',
    );
    const failingStop = createServices({
      formation: [{ type: 'worker', quantity: 1, size: 'basic' }],
      queryImpl: () => [{ pending: false }],
      scaleImpl: () => {
        throw new Error('socket hang up');
      },
    });
    await expect(failingStop.scaler.maybeStopWhenIdle()).resolves.toBe(
      'degraded',
    );

    const disabled = createServices({ enabled: false });
    await expect(disabled.scaler.ensureWorkerRunning('x')).resolves.toBe(
      'disabled',
    );
    await expect(disabled.scaler.maybeStopWhenIdle()).resolves.toBe('disabled');
    expect(disabled.setFormationQuantity).not.toHaveBeenCalled();
  });

  it('reports already-stopped without calling Heroku writes', async () => {
    const { scaler, setFormationQuantity } = createServices({
      formation: [{ type: 'worker', quantity: 0, size: 'basic' }],
      queryImpl: () => [{ pending: false }],
    });

    await expect(scaler.maybeStopWhenIdle()).resolves.toBe('already-stopped');
    expect(setFormationQuantity).not.toHaveBeenCalled();
  });
});
