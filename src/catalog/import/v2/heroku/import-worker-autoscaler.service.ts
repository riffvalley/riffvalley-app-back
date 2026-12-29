import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ImportWorkerScaler } from './import-worker-scaler.service';

const MIN_INTERVAL_MS = 10_000;
const DEFAULT_INTERVAL_MS = 60_000;

/**
 * Periodic idle reaper for the dedicated V2 import worker dyno.
 *
 * Runs in the web process only: on Heroku worker dynos (`DYNO=worker.*`) it
 * stays silent so both dyno types do not duplicate Heroku API calls. The
 * scale-down decision itself never trusts memory: pending work is read from
 * PostgreSQL on every tick, so web restarts simply resume the schedule.
 */
@Injectable()
export class ImportWorkerAutoscaler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ImportWorkerAutoscaler.name);
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly configService: ConfigService,
    private readonly scaler: ImportWorkerScaler,
  ) {}

  onModuleInit(): void {
    if (!this.scaler.isEnabled()) return;
    if (this.isWorkerDyno()) {
      this.logger.log('import_worker_autoscaler_skipped_on_worker_dyno');
      return;
    }
    const intervalMs = this.checkIntervalMs();
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref?.();
    this.logger.log(
      `import_worker_autoscaler_started intervalMs=${intervalMs}`,
    );
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    try {
      const result = await this.scaler.maybeStopWhenIdle();
      if (result === 'stopped') {
        this.logger.log('import_worker_autoscale_tick result=stopped');
      } else {
        this.logger.debug(`import_worker_autoscale_tick result=${result}`);
      }
    } catch (error: unknown) {
      this.logger.warn(
        `import_worker_autoscale_tick_failed reason=${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`,
      );
    }
  }

  private isWorkerDyno(): boolean {
    return (process.env['DYNO'] ?? '').startsWith('worker');
  }

  private checkIntervalMs(): number {
    const parsed = Number(
      this.configService.get<string>('IMPORT_WORKER_CHECK_INTERVAL_MS') ?? '',
    );
    if (Number.isSafeInteger(parsed) && parsed >= MIN_INTERVAL_MS) {
      return parsed;
    }
    return DEFAULT_INTERVAL_MS;
  }
}
