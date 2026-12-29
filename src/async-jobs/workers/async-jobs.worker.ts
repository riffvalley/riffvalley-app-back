import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import {
  AsyncJobsService,
  type AsyncJobClaim,
  computeAsyncJobBackoffSeconds,
  sanitizeAsyncJobError,
} from '../async-jobs.service';
import {
  isTerminalAsyncJobError,
  type AsyncJobItemContext,
} from '../handlers/async-job-handler';
import { AsyncJobHandlerRegistry } from '../registry/async-job-handler-registry.service';

type WorkerSettings = {
  pollMs: number;
  leaseSeconds: number;
  maxAttempts: number;
  baseBackoffSeconds: number;
  maxBackoffSeconds: number;
  retentionDays: number;
  jobBatchSize: number;
  itemBatchSize: number;
};

const DEFAULTS: WorkerSettings = {
  pollMs: 5000,
  leaseSeconds: 60,
  maxAttempts: 5,
  baseBackoffSeconds: 30,
  maxBackoffSeconds: 900,
  retentionDays: 30,
  jobBatchSize: 10,
  itemBatchSize: 50,
};

const MAINTENANCE_INTERVAL_MS = 60_000;
const UNKNOWN_KIND_ERROR = 'No async job handler registered for kind';

@Injectable()
export class AsyncJobsWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AsyncJobsWorker.name);
  private readonly workerId = `${process.pid ?? 'worker'}-${randomUUID()}`;
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;
  private lastMaintenanceAt = 0;
  private settings: WorkerSettings = DEFAULTS;

  constructor(
    private readonly configService: ConfigService,
    private readonly asyncJobsService: AsyncJobsService,
    private readonly handlerRegistry: AsyncJobHandlerRegistry,
  ) {}

  onModuleInit(): void {
    const enabled = this.configService.get<string>('ASYNC_JOBS_WORKER_ENABLED');
    if (enabled === 'false') {
      return;
    }
    if (enabled !== undefined && enabled !== '' && enabled !== 'true') {
      throw new Error('Async jobs worker configuration is invalid');
    }
    this.settings = this.readSettings();
    this.timer = setInterval(
      () => void this.processBatch(),
      this.settings.pollMs,
    );
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async processBatch(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      if (Date.now() - this.lastMaintenanceAt >= MAINTENANCE_INTERVAL_MS) {
        await this.asyncJobsService.cleanupTerminalJobs(
          this.settings.retentionDays,
          500,
        );
        this.lastMaintenanceAt = Date.now();
      }
      await this.asyncJobsService.requeueExpiredLeases(
        100,
        this.settings.baseBackoffSeconds,
        this.settings.maxBackoffSeconds,
      );
      await this.asyncJobsService.failExhausted(
        100,
        'Async job attempts exhausted',
      );
      const claims = await this.asyncJobsService.claimJobs(
        this.settings.jobBatchSize,
        this.settings.leaseSeconds,
        this.workerId,
      );
      if (claims.length > 0) {
        this.logger.log(
          `async_job_worker_claim workerId=${this.workerId} jobs=${claims.length} jobIds=${claims.map((claim) => claim.jobId).join(',')}`,
        );
      }
      for (const claim of claims) await this.processJob(claim);
    } catch {
      this.logger.warn(
        `async_job_worker_batch_failed workerId=${this.workerId}`,
      );
    } finally {
      this.running = false;
    }
  }

  private async processJob(claim: AsyncJobClaim): Promise<void> {
    const job = await this.asyncJobsService.getClaimedJob(
      claim.jobId,
      claim.lockedUntil,
      this.workerId,
    );
    if (!job) return;

    const handler = this.handlerRegistry.get(job.kind);
    if (!handler) {
      await this.asyncJobsService.completeJobAs(
        job.jobId,
        'failed',
        job.lockedUntil,
        this.workerId,
        `${UNKNOWN_KIND_ERROR}: ${job.kind}`,
      );
      return;
    }

    let lockedUntil = job.lockedUntil;
    for (;;) {
      const items = await this.asyncJobsService.claimItems(
        job.jobId,
        this.settings.itemBatchSize,
        this.settings.leaseSeconds,
        this.workerId,
      );
      if (items.length === 0) break;
      for (const item of items) await this.processItem(job, item);
      const renewed = await this.asyncJobsService.renewJobLease(
        job.jobId,
        this.workerId,
        this.settings.leaseSeconds,
      );
      if (!renewed) {
        this.logger.debug(
          `async_job_lease_lost workerId=${this.workerId} jobId=${job.jobId}`,
        );
        return;
      }
      lockedUntil = renewed;
    }

    const finalized = await this.asyncJobsService.finalizeJob(
      job.jobId,
      lockedUntil,
      this.workerId,
    );
    if (!finalized) {
      await this.asyncJobsService.heartbeatJob(
        job.jobId,
        lockedUntil,
        this.workerId,
      );
    }
  }

  private async processItem(
    job: AsyncJobClaim,
    item: {
      itemId: string;
      inputIndex: number;
      attemptCount: number;
      lockedUntil: Date;
    },
  ): Promise<void> {
    const claimed = await this.asyncJobsService.getClaimedItem(
      item.itemId,
      item.lockedUntil,
      this.workerId,
    );
    if (!claimed) return;

    const handler = this.handlerRegistry.get(job.kind);
    if (!handler) {
      await this.asyncJobsService.completeItemAs(
        item.itemId,
        'failed',
        item.lockedUntil,
        this.workerId,
        `${UNKNOWN_KIND_ERROR}: ${job.kind}`,
      );
      return;
    }

    const jobPayload = await this.readJobPayload(job.jobId);
    const context: AsyncJobItemContext = {
      jobId: job.jobId,
      kind: job.kind,
      jobPayload,
      itemId: item.itemId,
      inputIndex: item.inputIndex,
      itemPayload: await this.readItemPayload(item.itemId),
      attemptCount: item.attemptCount,
      workerId: this.workerId,
    };

    try {
      await handler.handleItem(context);
      await this.asyncJobsService.completeItemAs(
        item.itemId,
        'succeeded',
        item.lockedUntil,
        this.workerId,
      );
    } catch (error: unknown) {
      const message = sanitizeAsyncJobError(error);
      if (isTerminalAsyncJobError(error)) {
        await this.asyncJobsService.completeItemAs(
          item.itemId,
          'failed',
          item.lockedUntil,
          this.workerId,
          message,
        );
        return;
      }
      const delaySeconds = computeAsyncJobBackoffSeconds(
        item.attemptCount,
        this.settings.baseBackoffSeconds,
        this.settings.maxBackoffSeconds,
      );
      await this.asyncJobsService.retryItemOrFail(
        item.itemId,
        delaySeconds,
        item.lockedUntil,
        this.workerId,
        message,
      );
      this.logger.warn(
        `async_job_item_attempt_failed workerId=${this.workerId} jobId=${job.jobId} itemId=${item.itemId} attempt=${item.attemptCount}`,
      );
    }
  }

  private async readJobPayload(
    jobId: string,
  ): Promise<Record<string, unknown>> {
    const rows = (await this.asyncJobsService.readJobPayloadRow(
      jobId,
    )) as Array<{ payload: Record<string, unknown> }>;
    return rows[0]?.payload ?? {};
  }

  private async readItemPayload(
    itemId: string,
  ): Promise<Record<string, unknown>> {
    const rows = (await this.asyncJobsService.readItemPayloadRow(
      itemId,
    )) as Array<{ payload: Record<string, unknown> }>;
    return rows[0]?.payload ?? {};
  }

  private readSettings(): WorkerSettings {
    const settings: WorkerSettings = {
      pollMs: this.readInteger('ASYNC_JOBS_WORKER_POLL_MS', DEFAULTS.pollMs),
      leaseSeconds: this.readInteger(
        'ASYNC_JOBS_WORKER_LEASE_SECONDS',
        DEFAULTS.leaseSeconds,
      ),
      maxAttempts: this.readInteger(
        'ASYNC_JOBS_MAX_ATTEMPTS',
        DEFAULTS.maxAttempts,
      ),
      baseBackoffSeconds: this.readInteger(
        'ASYNC_JOBS_BACKOFF_BASE_SECONDS',
        DEFAULTS.baseBackoffSeconds,
      ),
      maxBackoffSeconds: this.readInteger(
        'ASYNC_JOBS_BACKOFF_MAX_SECONDS',
        DEFAULTS.maxBackoffSeconds,
      ),
      retentionDays: this.readInteger(
        'ASYNC_JOBS_RETENTION_DAYS',
        DEFAULTS.retentionDays,
      ),
      jobBatchSize: this.readInteger(
        'ASYNC_JOBS_JOB_BATCH_SIZE',
        DEFAULTS.jobBatchSize,
      ),
      itemBatchSize: this.readInteger(
        'ASYNC_JOBS_ITEM_BATCH_SIZE',
        DEFAULTS.itemBatchSize,
      ),
    };
    if (
      settings.pollMs < 250 ||
      settings.leaseSeconds < 10 ||
      settings.maxAttempts < 1 ||
      settings.baseBackoffSeconds < 1 ||
      settings.maxBackoffSeconds < settings.baseBackoffSeconds ||
      settings.retentionDays < 1 ||
      settings.jobBatchSize < 1 ||
      settings.itemBatchSize < 1
    ) {
      throw new Error('Async jobs worker configuration is invalid');
    }
    return settings;
  }

  private readInteger(key: string, fallback: number): number {
    const rawValue = this.configService.get<string>(key);
    if (rawValue === undefined || rawValue === '') return fallback;
    if (!/^\d+$/.test(rawValue)) {
      throw new Error('Async jobs worker configuration is invalid');
    }
    const value = Number(rawValue);
    if (!Number.isSafeInteger(value)) {
      throw new Error('Async jobs worker configuration is invalid');
    }
    return value;
  }
}
