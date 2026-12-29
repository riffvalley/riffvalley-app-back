import { Injectable, Logger } from '@nestjs/common';
import { AsyncJobTerminalError } from 'src/async-jobs/handlers/async-job-handler';
import { AsyncJobsService } from 'src/async-jobs/async-jobs.service';
import {
  CatalogImportsService,
  CatalogImportTransitionError,
} from '../../persistence/catalog-imports.service';

export const CATALOG_IMPORT_JOB_KIND = 'catalog-import';

export type StartImportExecutionResult = {
  jobId: string;
  replayed: boolean;
  status: string;
  totalItems: number;
};

export type PauseImportResult = {
  status: string;
  jobPaused: boolean;
};

export type ResumeImportResult = {
  jobId: string | null;
  replayed: boolean;
  status: string;
  totalItems: number;
};

export type CancelImportResult = {
  status: string;
  jobCancelled: boolean;
};

export type RetryImportRowsResult = {
  jobId: string | null;
  round: number;
  retried: string[];
  skipped: Array<{ clientRowId: string; reason: string }>;
  totalItems: number;
};

const RETRYABLE_ROW_STATUSES = ['pending', 'conflict', 'invalid', 'failed'];

const TERMINAL_IMPORT_STATUSES = ['succeeded', 'partially_succeeded', 'failed'];

export type ReconcileAction =
  | 'none'
  | 'incomplete-start'
  | 'stuck-validating'
  | 'counters-fixed'
  | 'leases-requeued'
  | 'exhausted-failed'
  | 'finalized'
  | 'failed-stuck';

export type ReconcileReport = {
  importId: string;
  importStatusBefore: string;
  importStatusAfter: string;
  jobStatus: string | null;
  openRows: number;
  countersFixed: boolean;
  requeued: { jobs: number; items: number };
  exhausted: { jobs: number; items: number };
  actions: ReconcileAction[];
  message: string;
};

const RECONCILE_BATCH_SIZE = 100;
const RECONCILE_BACKOFF_BASE_SECONDS = 30;
const RECONCILE_BACKOFF_MAX_SECONDS = 900;

export type ImportExecutionSnapshot = {
  importId: string;
  importStatus: string;
  asyncJobId: string | null;
  job: {
    id: string;
    kind: string;
    status: string;
    attemptCount: number;
    maxAttempts: number;
    lastError: string | null;
    finishedAt: Date | null;
  } | null;
};

const ROWS_PAGE_SIZE = 200;

@Injectable()
export class CatalogImportExecutionService {
  private readonly logger = new Logger(CatalogImportExecutionService.name);

  constructor(
    private readonly importsService: CatalogImportsService,
    private readonly asyncJobsService: AsyncJobsService,
  ) {}

  async startExecution(
    importId: string,
    ownerId: string,
  ): Promise<StartImportExecutionResult> {
    const current = await this.importsService.getImport(importId, ownerId);
    if (current.status !== 'ready' && current.status !== 'queued') {
      throw new CatalogImportTransitionError(
        `Only ready imports can start execution (current: ${current.status})`,
      );
    }
    if (current.status === 'queued' && current.asyncJobId !== null) {
      throw new CatalogImportTransitionError(
        'Import execution is already running',
      );
    }

    const pendingRows = await this.collectPendingRows(importId, ownerId);
    if (pendingRows.length === 0) {
      throw new CatalogImportTransitionError(
        'Import has no pending rows to execute',
      );
    }

    const registered = await this.asyncJobsService.registerJob({
      kind: CATALOG_IMPORT_JOB_KIND,
      payload: { importId, ownerId },
      idempotencyKey: `catalog-import:${importId}`,
      items: pendingRows.map((row) => ({
        payload: {
          importId,
          clientRowId: row.clientRowId,
          ownerId,
          maxAttempts: 5,
        },
        idempotencyKey: `catalog-import:${importId}:${row.clientRowId}`,
      })),
    });

    await this.importsService.linkExecution(
      importId,
      ownerId,
      registered.jobId,
    );
    if (current.status === 'ready') {
      await this.importsService.transitionImport(importId, ownerId, 'queued');
    }
    await this.linkRowItems(importId, ownerId, registered.jobId);

    this.logger.log(
      `catalog_import_start importId=${importId} jobId=${registered.jobId} totalItems=${pendingRows.length} replayed=${registered.replayed}`,
    );
    return {
      jobId: registered.jobId,
      replayed: registered.replayed,
      status: 'queued',
      totalItems: pendingRows.length,
    };
  }

  async getExecution(
    importId: string,
    ownerId: string,
  ): Promise<ImportExecutionSnapshot> {
    const current = await this.importsService.getImport(importId, ownerId);
    if (current.asyncJobId === null) {
      return {
        importId: current.id,
        importStatus: current.status,
        asyncJobId: null,
        job: null,
      };
    }
    const job = await this.asyncJobsService.getJob(current.asyncJobId);
    if (!job) {
      return {
        importId: current.id,
        importStatus: current.status,
        asyncJobId: current.asyncJobId,
        job: null,
      };
    }
    return {
      importId: current.id,
      importStatus: current.status,
      asyncJobId: current.asyncJobId,
      job: {
        id: job.id,
        kind: job.kind,
        status: job.status,
        attemptCount: job.attemptCount,
        maxAttempts: job.maxAttempts,
        lastError: job.lastError,
        finishedAt: job.finishedAt,
      },
    };
  }

  async reconcileImport(
    importId: string,
    ownerId: string,
  ): Promise<ReconcileReport> {
    const actions: ReconcileAction[] = [];
    const before = await this.importsService.getImport(importId, ownerId);

    const reconciled = await this.importsService.reconcileCounters(
      importId,
      ownerId,
    );
    if (reconciled.fixed) actions.push('counters-fixed');

    const requeued = await this.asyncJobsService.requeueExpiredLeases(
      RECONCILE_BATCH_SIZE,
      RECONCILE_BACKOFF_BASE_SECONDS,
      RECONCILE_BACKOFF_MAX_SECONDS,
    );
    if (requeued.jobs > 0 || requeued.items > 0) {
      actions.push('leases-requeued');
    }
    const exhausted = await this.asyncJobsService.failExhausted(
      RECONCILE_BATCH_SIZE,
      'Async job attempts exhausted',
    );
    if (exhausted.jobs > 0 || exhausted.items > 0) {
      actions.push('exhausted-failed');
    }

    let current = await this.importsService.getImport(importId, ownerId);
    if (current.status === 'cancelling') {
      await this.finalizeIfQuiet(importId, ownerId);
      current = await this.importsService.getImport(importId, ownerId);
      if (current.status === 'cancelled') actions.push('finalized');
      return this.reconcileReport(
        importId,
        before.status,
        current.status,
        null,
        current,
        reconciled.fixed,
        requeued,
        exhausted,
        actions,
        current.status === 'cancelled'
          ? 'Import cancellation completed after verifying no rows remain active'
          : 'Import cancellation still has active rows; repeat the cancel or wait for workers',
      );
    }
    if (current.status === 'paused') {
      return this.reconcileReport(
        importId,
        before.status,
        current.status,
        null,
        current,
        reconciled.fixed,
        requeued,
        exhausted,
        actions,
        'Import is paused; resume it to continue execution',
      );
    }
    if (current.status !== 'queued' && current.status !== 'running') {
      if (current.status === 'validating') actions.push('stuck-validating');
      return this.reconcileReport(
        importId,
        before.status,
        current.status,
        null,
        current,
        reconciled.fixed,
        requeued,
        exhausted,
        actions,
        current.status === 'validating'
          ? 'Import left validating by an interrupted validation; create a new import or finish validation before executing'
          : 'No recovery needed outside active execution states',
      );
    }

    let jobStatus: string | null = null;
    if (current.asyncJobId !== null) {
      const job = await this.asyncJobsService.getJob(current.asyncJobId);
      jobStatus = job?.status ?? 'missing';
    }

    await this.finalizeIfQuiet(importId, ownerId);
    current = await this.importsService.getImport(importId, ownerId);
    if (current.status !== 'queued' && current.status !== 'running') {
      actions.push('finalized');
      return this.reconcileReport(
        importId,
        before.status,
        current.status,
        jobStatus,
        current,
        reconciled.fixed,
        requeued,
        exhausted,
        actions,
        'Import closed after verifying no rows remain open',
      );
    }

    const openRows = current.progress.pending + current.progress.processing;
    if (
      openRows > 0 &&
      (jobStatus === 'failed' ||
        jobStatus === 'cancelled' ||
        jobStatus === 'missing')
    ) {
      await this.importsService.transitionImport(importId, ownerId, 'failed', {
        lastError: `Execution job ${jobStatus ?? 'missing'} with ${openRows} rows still open; rows were left untouched for a future resume`,
      });
      actions.push('failed-stuck');
      current = await this.importsService.getImport(importId, ownerId);
      return this.reconcileReport(
        importId,
        before.status,
        current.status,
        jobStatus,
        current,
        reconciled.fixed,
        requeued,
        exhausted,
        actions,
        'Import marked failed because its execution cannot proceed; row results were preserved',
      );
    }

    if (current.asyncJobId === null) actions.push('incomplete-start');
    return this.reconcileReport(
      importId,
      before.status,
      current.status,
      jobStatus,
      current,
      reconciled.fixed,
      requeued,
      exhausted,
      actions,
      current.asyncJobId === null
        ? 'Import never finished starting; re-running start remains safe'
        : 'Execution still in progress or waiting for workers',
    );
  }

  async ensureRunning(importId: string, ownerId: string): Promise<void> {
    const current = await this.importsService.getImport(importId, ownerId);
    if (current.status === 'cancelled') {
      throw new AsyncJobTerminalError(
        `Import ${importId} is not runnable (status: ${current.status})`,
      );
    }
    if (current.status !== 'queued') return;
    try {
      await this.importsService.transitionImport(importId, ownerId, 'running');
    } catch (error: unknown) {
      if (!(error instanceof CatalogImportTransitionError)) throw error;
    }
  }

  async finalizeIfQuiet(importId: string, ownerId: string): Promise<void> {
    const current = await this.importsService.getImport(importId, ownerId);
    if (current.status === 'cancelling') {
      if (current.progress.processing !== 0) return;
      try {
        await this.importsService.transitionImport(
          importId,
          ownerId,
          'cancelled',
        );
      } catch (error: unknown) {
        if (!(error instanceof CatalogImportTransitionError)) throw error;
      }
      return;
    }
    if (current.status !== 'running') return;
    if (current.progress.pending !== 0 || current.progress.processing !== 0) {
      return;
    }
    const { progress } = current;
    const successful = progress.created + progress.unchanged + progress.updated;
    const failed = progress.failed + progress.conflict + progress.invalid;
    const discarded = progress.discarded ?? 0;
    const next =
      failed === 0 && discarded === 0
        ? 'succeeded'
        : successful === 0
          ? 'failed'
          : 'partially_succeeded';
    try {
      await this.importsService.transitionImport(importId, ownerId, next);
    } catch (error: unknown) {
      if (!(error instanceof CatalogImportTransitionError)) throw error;
    }
  }

  async pauseExecution(
    importId: string,
    ownerId: string,
  ): Promise<PauseImportResult> {
    const current = await this.importsService.getImport(importId, ownerId);
    if (current.status !== 'running' && current.status !== 'queued') {
      throw new CatalogImportTransitionError(
        `Only running or queued imports can be paused (current: ${current.status})`,
      );
    }
    await this.importsService.transitionImport(importId, ownerId, 'paused');
    let jobPaused = false;
    if (current.asyncJobId !== null) {
      jobPaused = await this.asyncJobsService.pauseJob(current.asyncJobId);
    }
    this.logger.log(
      `catalog_import_pause importId=${importId} jobId=${current.asyncJobId ?? 'none'} jobPaused=${jobPaused}`,
    );
    return { status: 'paused', jobPaused };
  }

  async resumeExecution(
    importId: string,
    ownerId: string,
  ): Promise<ResumeImportResult> {
    const current = await this.importsService.getImport(importId, ownerId);
    if (current.status !== 'paused') {
      throw new CatalogImportTransitionError(
        `Only paused imports can be resumed (current: ${current.status})`,
      );
    }
    await this.importsService.transitionImport(importId, ownerId, 'running');
    let job = current.asyncJobId
      ? await this.asyncJobsService.getJob(current.asyncJobId)
      : null;
    let replayed = true;
    if (job?.status === 'paused') {
      const resumed = await this.asyncJobsService.resumeJob(job.id);
      if (!resumed) {
        throw new CatalogImportTransitionError(
          'Execution job changed state concurrently; retry the resume',
        );
      }
      job = await this.asyncJobsService.getJob(job.id);
    } else if (
      !job ||
      (job.status !== 'queued' &&
        job.status !== 'leased' &&
        this.openRows(current) > 0)
    ) {
      const fresh = await this.enqueueFreshJob(importId, ownerId);
      job = await this.asyncJobsService.getJob(fresh.jobId);
      replayed = false;
    }
    await this.finalizeIfQuiet(importId, ownerId);
    const updated = await this.importsService.getImport(importId, ownerId);
    this.logger.log(
      `catalog_import_resume importId=${importId} jobId=${job?.id ?? 'none'} replayed=${replayed} status=${updated.status}`,
    );
    return {
      jobId: job?.id ?? null,
      replayed,
      status: updated.status,
      totalItems: this.openRows(updated),
    };
  }

  async cancelExecution(
    importId: string,
    ownerId: string,
  ): Promise<CancelImportResult> {
    const current = await this.importsService.getImport(importId, ownerId);
    if (
      current.status === 'cancelled' ||
      current.status === 'succeeded' ||
      current.status === 'partially_succeeded' ||
      current.status === 'failed'
    ) {
      throw new CatalogImportTransitionError(
        `Import is already finished (current: ${current.status})`,
      );
    }
    if (current.status !== 'cancelling') {
      if (
        current.status !== 'running' &&
        (await this.isQuietForCancel(current))
      ) {
        await this.importsService.transitionImport(
          importId,
          ownerId,
          'cancelled',
        );
        return { status: 'cancelled', jobCancelled: false };
      }
      await this.importsService.transitionImport(
        importId,
        ownerId,
        'cancelling',
      );
    }
    let jobCancelled = false;
    const cancelling = await this.importsService.getImport(importId, ownerId);
    if (cancelling.asyncJobId !== null) {
      jobCancelled = await this.asyncJobsService.cancelJob(
        cancelling.asyncJobId,
        'Import cancelled by operator',
      );
    }
    await this.finalizeIfQuiet(importId, ownerId);
    const updated = await this.importsService.getImport(importId, ownerId);
    this.logger.log(
      `catalog_import_cancel importId=${importId} status=${updated.status} jobCancelled=${jobCancelled}`,
    );
    return { status: updated.status, jobCancelled };
  }

  async retryImportRows(
    importId: string,
    ownerId: string,
    clientRowIds?: string[],
  ): Promise<RetryImportRowsResult> {
    const current = await this.importsService.getImport(importId, ownerId);
    if (!TERMINAL_IMPORT_STATUSES.includes(current.status)) {
      throw new CatalogImportTransitionError(
        `Only finished imports can retry rows (current: ${current.status}); cancel a running import first`,
      );
    }
    if (current.asyncJobId !== null) {
      const previous = await this.asyncJobsService.getJob(current.asyncJobId);
      if (previous?.status === 'queued' || previous?.status === 'leased') {
        throw new CatalogImportTransitionError(
          'Previous execution is still active',
        );
      }
      if (previous?.status === 'paused') {
        await this.asyncJobsService.cancelJob(
          previous.id,
          'Superseded by a retry round',
        );
      }
    }
    const { retried, skipped } = await this.markRowsForRetry(
      importId,
      ownerId,
      clientRowIds,
    );
    if (retried.length === 0) {
      this.logger.log(
        `catalog_import_retry importId=${importId} round=0 retried=0 skipped=${skipped.length}`,
      );
      return {
        jobId: null,
        round: 0,
        retried: retried.map((row) => row.clientRowId),
        skipped,
        totalItems: 0,
      };
    }
    const round = await this.importsService.prepareRetryRound(
      importId,
      ownerId,
    );
    const registered = await this.asyncJobsService.registerJob({
      kind: CATALOG_IMPORT_JOB_KIND,
      payload: { importId, ownerId, retryRound: round },
      idempotencyKey: `catalog-import:${importId}:retry:${round}`,
      items: retried.map((row) => ({
        payload: {
          importId,
          clientRowId: row.clientRowId,
          ownerId,
          maxAttempts: 5,
        },
        idempotencyKey: `catalog-import:${importId}:${row.clientRowId}:retry:${round}`,
      })),
    });
    if (current.status !== 'queued') {
      await this.importsService.transitionImport(importId, ownerId, 'queued');
    }
    await this.importsService.linkExecution(
      importId,
      ownerId,
      registered.jobId,
      {
        allowRelink: true,
      },
    );
    await this.linkRowItems(importId, ownerId, registered.jobId);
    this.logger.log(
      `catalog_import_retry importId=${importId} round=${round} retried=${retried.length} skipped=${skipped.length} jobId=${registered.jobId}`,
    );
    return {
      jobId: registered.jobId,
      round,
      retried: retried.map((row) => row.clientRowId),
      skipped,
      totalItems: retried.length,
    };
  }

  private openRows(current: {
    progress: { pending: number; processing: number };
  }): number {
    return current.progress.pending + current.progress.processing;
  }

  private async isQuietForCancel(current: {
    asyncJobId: string | null;
    progress: { processing: number };
  }): Promise<boolean> {
    if (current.progress.processing !== 0) return false;
    if (current.asyncJobId === null) return true;
    const job = await this.asyncJobsService.getJob(current.asyncJobId);
    if (
      !job ||
      job.status === 'succeeded' ||
      job.status === 'failed' ||
      job.status === 'cancelled' ||
      job.status === 'partially_succeeded'
    ) {
      return true;
    }
    const items = await this.asyncJobsService.countItemsByStatus(job.id);
    return items.leased === 0;
  }

  private async enqueueFreshJob(
    importId: string,
    ownerId: string,
  ): Promise<{ jobId: string; totalItems: number }> {
    const pendingRows = await this.collectPendingRows(importId, ownerId);
    const registered = await this.asyncJobsService.registerJob({
      kind: CATALOG_IMPORT_JOB_KIND,
      payload: { importId, ownerId },
      items: pendingRows.map((row) => ({
        payload: {
          importId,
          clientRowId: row.clientRowId,
          ownerId,
          maxAttempts: 5,
        },
        idempotencyKey: `catalog-import:${importId}:${row.clientRowId}`,
      })),
    });
    await this.importsService.linkExecution(
      importId,
      ownerId,
      registered.jobId,
      {
        allowRelink: true,
      },
    );
    await this.linkRowItems(importId, ownerId, registered.jobId);
    return { jobId: registered.jobId, totalItems: pendingRows.length };
  }

  private async markRowsForRetry(
    importId: string,
    ownerId: string,
    clientRowIds: string[] | undefined,
  ): Promise<{
    retried: Array<{ clientRowId: string }>;
    skipped: Array<{ clientRowId: string; reason: string }>;
  }> {
    const retried: Array<{ clientRowId: string }> = [];
    const skipped: Array<{ clientRowId: string; reason: string }> = [];
    if (clientRowIds !== undefined) {
      const unique = [...new Set(clientRowIds)];
      for (const clientRowId of unique) {
        let row;
        try {
          row = await this.importsService.getRow(
            importId,
            clientRowId,
            ownerId,
          );
        } catch {
          skipped.push({ clientRowId, reason: 'not-found' });
          continue;
        }
        if (row.status === 'pending') {
          retried.push({ clientRowId });
          continue;
        }
        if (!RETRYABLE_ROW_STATUSES.includes(row.status)) {
          skipped.push({ clientRowId, reason: `not-retryable:${row.status}` });
          continue;
        }
        await this.importsService.transitionRow(
          importId,
          clientRowId,
          ownerId,
          'pending',
        );
        retried.push({ clientRowId });
      }
      return { retried, skipped };
    }
    let offset = 0;
    for (;;) {
      const page = await this.importsService.listRows(importId, ownerId, {
        limit: ROWS_PAGE_SIZE,
        offset,
      });
      if (page.length === 0) break;
      for (const row of page) {
        if (row.status === 'pending') {
          retried.push({ clientRowId: row.clientRowId });
        } else if (RETRYABLE_ROW_STATUSES.includes(row.status)) {
          await this.importsService.transitionRow(
            importId,
            row.clientRowId,
            ownerId,
            'pending',
          );
          retried.push({ clientRowId: row.clientRowId });
        }
      }
      if (page.length < ROWS_PAGE_SIZE) break;
      offset += page.length;
    }
    return { retried, skipped };
  }

  private reconcileReport(
    importId: string,
    before: string,
    after: string,
    jobStatus: string | null,
    current: { progress: { pending: number; processing: number } },
    countersFixed: boolean,
    requeued: { jobs: number; items: number },
    exhausted: { jobs: number; items: number },
    actions: ReconcileAction[],
    message: string,
  ): ReconcileReport {
    this.logger.log(
      `catalog_import_reconcile importId=${importId} before=${before} after=${after} jobStatus=${jobStatus ?? 'none'} actions=${actions.join(',')} openRows=${current.progress.pending + current.progress.processing}`,
    );
    return {
      importId,
      importStatusBefore: before,
      importStatusAfter: after,
      jobStatus,
      openRows: current.progress.pending + current.progress.processing,
      countersFixed,
      requeued,
      exhausted,
      actions: actions.length === 0 ? ['none'] : actions,
      message,
    };
  }

  private async collectPendingRows(
    importId: string,
    ownerId: string,
  ): Promise<Array<{ clientRowId: string; rowIndex: number }>> {
    const pending: Array<{ clientRowId: string; rowIndex: number }> = [];
    let offset = 0;
    for (;;) {
      const page = await this.importsService.listRows(importId, ownerId, {
        status: 'pending',
        limit: ROWS_PAGE_SIZE,
        offset,
      });
      if (page.length === 0) break;
      for (const row of page) {
        pending.push({ clientRowId: row.clientRowId, rowIndex: row.rowIndex });
      }
      if (page.length < ROWS_PAGE_SIZE) break;
      offset += page.length;
    }
    return pending.sort((left, right) => left.rowIndex - right.rowIndex);
  }

  async linkRowItems(
    importId: string,
    ownerId: string,
    jobId: string,
  ): Promise<void> {
    const items = await this.asyncJobsService.listJobItems(jobId);
    for (const item of items) {
      const clientRowId = item.payload['clientRowId'];
      if (typeof clientRowId !== 'string') continue;
      const row = await this.importsService.getRow(
        importId,
        clientRowId,
        ownerId,
      );
      if (row.asyncJobItemId === item.id) continue;
      await this.importsService.linkRowItem(
        importId,
        clientRowId,
        ownerId,
        item.id,
      );
    }
  }
}
