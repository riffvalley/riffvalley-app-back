import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { HerokuApiClient, HerokuApiError } from './heroku-api-client.service';
import { CATALOG_IMPORT_JOB_KIND } from '../execution/catalog-import-execution.service';
import { CATALOG_IMPORT_GEO_JOB_KIND } from '../geography/catalog-import-geo.service';

export type EnsureWorkerResult =
  | 'started'
  | 'already-running'
  | 'disabled'
  | 'degraded';

export type StopWorkerResult =
  | 'stopped'
  | 'active'
  | 'already-stopped'
  | 'disabled'
  | 'degraded';

const V2_JOB_KINDS = [CATALOG_IMPORT_JOB_KIND, CATALOG_IMPORT_GEO_JOB_KIND];
const OPEN_IMPORT_STATUSES = ['queued', 'running', 'cancelling'];
const ACTIVE_JOB_STATUSES = ['queued', 'leased'];

/**
 * Controls the dedicated V2 import worker dyno on Heroku.
 *
 * PostgreSQL is the source of truth for pending work; Heroku is only ever
 * asked to match reality (scale to 1 when work appears, to 0 when it is
 * gone). Every public method is total: it never throws, so import and geo
 * flows keep working when Heroku is unreachable or misconfigured.
 */
@Injectable()
export class ImportWorkerScaler {
  private readonly logger = new Logger(ImportWorkerScaler.name);
  private inFlightStart: Promise<EnsureWorkerResult> | null = null;

  constructor(
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
    private readonly heroku: HerokuApiClient,
  ) {}

  isEnabled(): boolean {
    return this.heroku.isEnabled();
  }

  processType(): string {
    const configured = this.configService.get<string>(
      'IMPORT_WORKER_PROCESS_TYPE',
    );
    return configured && configured.trim() !== ''
      ? configured.trim()
      : 'worker';
  }

  maxUptimeMs(): number {
    const configured = Number(
      this.configService.get<string>('IMPORT_WORKER_MAX_UPTIME_HOURS') ?? '',
    );
    if (
      Number.isSafeInteger(configured) &&
      configured >= 1 &&
      configured <= 720
    ) {
      return configured * 3_600_000;
    }
    return 12 * 3_600_000;
  }

  /**
   * Best-effort, idempotent scale-up. Concurrent callers share a single
   * in-flight request; a worker that is already up (or starting) is left
   * alone because the formation quantity is checked first.
   */
  async ensureWorkerRunning(reason: string): Promise<EnsureWorkerResult> {
    if (!this.isEnabled()) return 'disabled';
    if (this.inFlightStart) return this.inFlightStart;
    const task = this.startOnce(reason).finally(() => {
      if (this.inFlightStart === task) this.inFlightStart = null;
    });
    this.inFlightStart = task;
    return task;
  }

  /**
   * Best-effort scale-down. Only scales to zero when no V2 work is pending;
   * a job that appears after the check re-triggers scale-up through the
   * normal import flow, so no work is ever lost.
   */
  async maybeStopWhenIdle(): Promise<StopWorkerResult> {
    if (!this.isEnabled()) return 'disabled';
    try {
      const quantity = await this.workerQuantity();
      if (quantity === null) return 'degraded';
      if (quantity === 0) return 'already-stopped';
      const pending = await this.hasPendingV2Work();
      if (pending) {
        await this.reportUptimeOverrun();
        return 'active';
      }
      await this.heroku.setFormationQuantity(this.processType(), 0);
      this.logger.log(
        `import_worker_scaled_down processType=${this.processType()}`,
      );
      return 'stopped';
    } catch (error: unknown) {
      this.logger.warn(
        `import_worker_stop_degraded reason=${this.safeReason(error)}`,
      );
      return 'degraded';
    }
  }

  async hasPendingV2Work(): Promise<boolean> {
    try {
      const openImports = (await this.dataSource.query(
        `SELECT EXISTS(
           SELECT 1 FROM catalog_imports
           WHERE status = ANY($1)
         ) AS pending`,
        [OPEN_IMPORT_STATUSES],
      )) as Array<{ pending: boolean }>;
      if (openImports[0]?.pending) return true;
      const activeJobs = (await this.dataSource.query(
        `SELECT EXISTS(
           SELECT 1 FROM async_jobs
           WHERE kind = ANY($1) AND status = ANY($2)
         ) AS pending`,
        [V2_JOB_KINDS, ACTIVE_JOB_STATUSES],
      )) as Array<{ pending: boolean }>;
      if (activeJobs[0]?.pending) return true;
      const openItems = (await this.dataSource.query(
        `SELECT EXISTS(
           SELECT 1 FROM async_job_items item
           JOIN async_jobs job ON job.id = item.job_id
           WHERE job.kind = ANY($1) AND item.status = ANY($2)
         ) AS pending`,
        [V2_JOB_KINDS, ACTIVE_JOB_STATUSES],
      )) as Array<{ pending: boolean }>;
      return openItems[0]?.pending ?? true;
    } catch (error: unknown) {
      this.logger.warn(
        `import_worker_pending_check_failed reason=${this.safeReason(error)}`,
      );
      return true;
    }
  }

  async workerUptimeMs(): Promise<number | null> {
    try {
      const dynos = await this.heroku.getDynos();
      const started: number[] = [];
      for (const dyno of dynos) {
        if (dyno.type !== this.processType()) continue;
        if (dyno.state !== 'up' && dyno.state !== 'starting') continue;
        if (!dyno.createdAt) continue;
        const created = new Date(dyno.createdAt).getTime();
        if (Number.isFinite(created)) started.push(created);
      }
      if (started.length === 0) return null;
      return Math.max(0, Date.now() - Math.min(...started));
    } catch (error: unknown) {
      this.logger.warn(
        `import_worker_uptime_check_failed reason=${this.safeReason(error)}`,
      );
      return null;
    }
  }

  private async startOnce(reason: string): Promise<EnsureWorkerResult> {
    try {
      const quantity = await this.workerQuantity();
      if (quantity === null) return 'degraded';
      if (quantity > 0) return 'already-running';
      await this.heroku.setFormationQuantity(this.processType(), 1);
      this.logger.log(
        `import_worker_scaled_up processType=${this.processType()} reason=${reason}`,
      );
      return 'started';
    } catch (error: unknown) {
      this.logger.warn(
        `import_worker_start_degraded reason=${reason} error=${this.safeReason(error)}`,
      );
      return 'degraded';
    }
  }

  private async workerQuantity(): Promise<number | null> {
    try {
      const formation = await this.heroku.getFormation();
      const entry = formation.find((item) => item.type === this.processType());
      if (!entry) {
        this.logger.warn(
          `import_worker_process_missing processType=${this.processType()}`,
        );
        return null;
      }
      return entry.quantity;
    } catch (error: unknown) {
      this.logger.warn(
        `import_worker_formation_check_failed reason=${this.safeReason(error)}`,
      );
      return null;
    }
  }

  private async reportUptimeOverrun(): Promise<void> {
    const uptimeMs = await this.workerUptimeMs();
    if (uptimeMs !== null && uptimeMs > this.maxUptimeMs()) {
      this.logger.error(
        `import_worker_uptime_exceeded processType=${this.processType()} uptimeMs=${uptimeMs} maxMs=${this.maxUptimeMs()}: worker stays up because work is pending; investigate stuck rows`,
      );
    }
  }

  private safeReason(error: unknown): string {
    if (error instanceof HerokuApiError) return `${error.kind}`;
    return error instanceof Error ? error.message.slice(0, 200) : 'unknown';
  }
}
