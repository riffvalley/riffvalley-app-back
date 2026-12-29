import { ConfigService } from '@nestjs/config';
import { ImportWorkerAutoscaler } from '../heroku/import-worker-autoscaler.service';

function createAutoscaler(scaler: {
  isEnabled: () => boolean;
  maybeStopWhenIdle: () => Promise<string>;
}) {
  const config = new ConfigService({
    IMPORT_WORKER_CHECK_INTERVAL_MS: '60000',
  });
  return new ImportWorkerAutoscaler(config, scaler as never);
}

describe('ImportWorkerAutoscaler', () => {
  const originalDyno = process.env['DYNO'];

  afterEach(() => {
    if (originalDyno === undefined) delete process.env['DYNO'];
    else process.env['DYNO'] = originalDyno;
    jest.useRealTimers();
  });

  it('does nothing when the integration is disabled', () => {
    const maybeStopWhenIdle = jest.fn();
    const autoscaler = createAutoscaler({
      isEnabled: () => false,
      maybeStopWhenIdle,
    });

    autoscaler.onModuleInit();

    expect(maybeStopWhenIdle).not.toHaveBeenCalled();
    autoscaler.onModuleDestroy();
  });

  it('stays silent on Heroku worker dynos', () => {
    process.env['DYNO'] = 'worker.1';
    const maybeStopWhenIdle = jest.fn(async () => 'active');
    const autoscaler = createAutoscaler({
      isEnabled: () => true,
      maybeStopWhenIdle,
    });

    autoscaler.onModuleInit();

    expect(maybeStopWhenIdle).not.toHaveBeenCalled();
    autoscaler.onModuleDestroy();
  });

  it('runs the idle check on a timer in the web process', async () => {
    delete process.env['DYNO'];
    jest.useFakeTimers();
    const maybeStopWhenIdle = jest.fn(async () => 'active');
    const autoscaler = createAutoscaler({
      isEnabled: () => true,
      maybeStopWhenIdle,
    });

    autoscaler.onModuleInit();
    await jest.advanceTimersByTimeAsync(60_000);
    await jest.advanceTimersByTimeAsync(60_000);

    expect(maybeStopWhenIdle).toHaveBeenCalledTimes(2);
    autoscaler.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(120_000);
    expect(maybeStopWhenIdle).toHaveBeenCalledTimes(2);
  });

  it('survives tick failures without throwing', async () => {
    delete process.env['DYNO'];
    const autoscaler = createAutoscaler({
      isEnabled: () => true,
      maybeStopWhenIdle: async () => {
        throw new Error('boom');
      },
    });

    await expect(autoscaler.tick()).resolves.toBeUndefined();
  });
});
