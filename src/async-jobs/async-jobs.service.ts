import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import type { AsyncJobItemStatus } from './entities/async-job-item.entity';

export type RegisterAsyncJobItemOptions = {
  payload?: Record<string, unknown>;
  idempotencyKey?: string;
  maxAttempts?: number;
};

export type RegisterAsyncJobOptions = {
  kind: string;
  payload?: Record<string, unknown>;
  idempotencyKey?: string;
  priority?: number;
  maxAttempts?: number;
  items?: RegisterAsyncJobItemOptions[];
};

export type RegisteredAsyncJob = {
  jobId: string;
  replayed: boolean;
};

export type AsyncJobClaim = {
  jobId: string;
  kind: string;
  attemptCount: number;
  lockedUntil: Date;
};

export type AsyncJobItemClaim = {
  itemId: string;
  jobId: string;
  inputIndex: number;
  attemptCount: number;
  lockedUntil: Date;
};

export type AsyncJobFinalStatus =
  | 'succeeded'
  | 'partially_succeeded'
  | 'failed'
  | 'cancelled';

export type AsyncJobSnapshot = {
  id: string;
  kind: string;
  status: string;
  priority: number;
  payload: Record<string, unknown>;
  attemptCount: number;
  maxAttempts: number;
  availableAt: Date;
  lockedUntil: Date | null;
  lockedBy: string | null;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
  finishedAt: Date | null;
};

export type AsyncJobItemSnapshot = {
  id: string;
  jobId: string;
  inputIndex: number;
  status: string;
  payload: Record<string, unknown>;
  attemptCount: number;
  maxAttempts: number;
};

export type RequeueOutcome = 'requeued' | 'failed';

type IdRow = { id: string };

type JobClaimRow = {
  job_id: string;
  kind: string;
  attempt_count: number;
  locked_until: Date;
};

type ItemClaimRow = {
  item_id: string;
  job_id: string;
  input_index: number;
  attempt_count: number;
  locked_until: Date;
};

export function computeAsyncJobBackoffSeconds(
  attemptCount: number,
  baseSeconds: number,
  maxSeconds: number,
): number {
  return Math.min(maxSeconds, baseSeconds * 2 ** Math.max(0, attemptCount - 1));
}

export function sanitizeAsyncJobError(error: unknown): string {
  const message =
    error instanceof Error
      ? (error.message ?? 'Unknown error')
      : 'Unknown error';
  return message.slice(0, 2000);
}

const ASYNC_JOB_INSERT_CHUNK_SIZE = 500;

/**
 * TypeORM raw queries resolve UPDATE/DELETE statements to a
 * `[rows, affectedCount]` tuple and SELECT/INSERT ones to plain row arrays.
 * Every `UPDATE ... RETURNING` read must go through this helper.
 */
function firstUpdatedRow<T>(result: [T[], number]): T | undefined {
  return result[0]?.[0];
}

function chunkArray<T>(values: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < values.length; start += size) {
    chunks.push(values.slice(start, start + size));
  }
  return chunks;
}

@Injectable()
export class AsyncJobsService {
  private readonly logger = new Logger(AsyncJobsService.name);

  constructor(private readonly dataSource: DataSource) {}

  async registerJob(
    options: RegisterAsyncJobOptions,
  ): Promise<RegisteredAsyncJob> {
    const payload = options.payload ?? {};
    const priority = options.priority ?? 0;
    const maxAttempts = options.maxAttempts ?? 5;

    return this.dataSource.transaction(async (manager) => {
      if (options.idempotencyKey !== undefined) {
        const existing = (await manager.query(
          `INSERT INTO async_jobs (id, kind, priority, payload, idempotency_key, max_attempts)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
           RETURNING id`,
          [
            randomUUID(),
            options.kind,
            priority,
            payload,
            options.idempotencyKey,
            maxAttempts,
          ],
        )) as IdRow[];
        if (existing.length === 0) {
          const replayed = (await manager.query(
            `SELECT id FROM async_jobs WHERE idempotency_key = $1`,
            [options.idempotencyKey],
          )) as IdRow[];
          return { jobId: replayed[0]?.id ?? '', replayed: true };
        }
        const jobId = existing[0]?.id ?? '';
        await this.insertItems(manager, jobId, options.items);
        return { jobId, replayed: false };
      }

      const created = (await manager.query(
        `INSERT INTO async_jobs (id, kind, priority, payload, max_attempts)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [randomUUID(), options.kind, priority, payload, maxAttempts],
      )) as IdRow[];
      const jobId = created[0]?.id ?? '';
      await this.insertItems(manager, jobId, options.items);
      return { jobId, replayed: false };
    });
  }

  async claimJobs(
    batchSize: number,
    leaseSeconds: number,
    workerId: string,
    kinds?: string[],
  ): Promise<AsyncJobClaim[]> {
    const rows = (await this.dataSource.query(
      `WITH candidates AS (
         SELECT job.id
         FROM async_jobs AS job
         WHERE job.attempt_count < job.max_attempts
           AND ($4::text[] IS NULL OR job.kind = ANY ($4))
           AND (
             (job.status = 'queued' AND job.available_at <= clock_timestamp())
             OR (job.status = 'leased' AND job.locked_until <= clock_timestamp())
           )
         ORDER BY job.priority DESC, job.available_at, job.created_at
         FOR UPDATE OF job SKIP LOCKED
         LIMIT $1
       ), claimed AS (
         UPDATE async_jobs AS job
         SET status = 'leased',
             attempt_count = job.attempt_count + 1,
             locked_until = date_trunc('milliseconds', clock_timestamp())
               + ($2 * INTERVAL '1 second'),
             locked_by = $3,
             heartbeat_at = clock_timestamp(),
             updated_at = clock_timestamp()
         FROM candidates
         WHERE job.id = candidates.id
         RETURNING job.id, job.kind, job.attempt_count, job.locked_until
       )
       SELECT id AS job_id, kind, attempt_count, locked_until FROM claimed`,
      [batchSize, leaseSeconds, workerId, kinds ?? null],
    )) as JobClaimRow[];
    return rows.map((row) => ({
      jobId: row.job_id,
      kind: row.kind,
      attemptCount: row.attempt_count,
      lockedUntil: row.locked_until,
    }));
  }

  async getClaimedJob(
    jobId: string,
    lockedUntil: Date,
    workerId: string,
  ): Promise<AsyncJobClaim | null> {
    const rows = (await this.dataSource.query(
      `SELECT id AS job_id, kind, attempt_count, locked_until
       FROM async_jobs
       WHERE id = $1 AND status = 'leased'
         AND locked_until = $2 AND locked_by = $3
         AND locked_until > clock_timestamp()`,
      [jobId, lockedUntil, workerId],
    )) as JobClaimRow[];
    const row = rows[0];
    if (!row) return null;
    return {
      jobId: row.job_id,
      kind: row.kind,
      attemptCount: row.attempt_count,
      lockedUntil: row.locked_until,
    };
  }

  async heartbeatJob(
    jobId: string,
    lockedUntil: Date,
    workerId: string,
  ): Promise<boolean> {
    const rows = (await this.dataSource.query(
      `UPDATE async_jobs
       SET heartbeat_at = clock_timestamp(), updated_at = clock_timestamp()
       WHERE id = $1 AND status = 'leased'
         AND locked_until = $2 AND locked_by = $3
       RETURNING id`,
      [jobId, lockedUntil, workerId],
    )) as [IdRow[], number];
    return firstUpdatedRow(rows) !== undefined;
  }

  async completeJobAs(
    jobId: string,
    status: AsyncJobFinalStatus,
    lockedUntil: Date,
    workerId: string,
    lastError?: string,
  ): Promise<boolean> {
    const rows = (await this.dataSource.query(
      `UPDATE async_jobs
       SET status = $2::text,
           last_error = $5,
           locked_until = NULL,
           updated_at = clock_timestamp(),
           finished_at = clock_timestamp()
       WHERE id = $1 AND status = 'leased'
         AND locked_until = $3 AND locked_by = $4
       RETURNING id`,
      [jobId, status, lockedUntil, workerId, lastError ?? null],
    )) as [IdRow[], number];
    return firstUpdatedRow(rows) !== undefined;
  }

  async pauseJob(jobId: string): Promise<boolean> {
    const rows = (await this.dataSource.query(
      `UPDATE async_jobs
       SET status = 'paused',
           locked_until = NULL,
           locked_by = NULL,
           updated_at = clock_timestamp()
       WHERE id = $1 AND status IN ('queued', 'leased')
       RETURNING id`,
      [jobId],
    )) as [IdRow[], number];
    return firstUpdatedRow(rows) !== undefined;
  }

  async resumeJob(jobId: string): Promise<boolean> {
    const rows = (await this.dataSource.query(
      `UPDATE async_jobs
       SET status = 'queued',
           available_at = clock_timestamp(),
           updated_at = clock_timestamp()
       WHERE id = $1 AND status = 'paused'
       RETURNING id`,
      [jobId],
    )) as [IdRow[], number];
    return firstUpdatedRow(rows) !== undefined;
  }

  async cancelJob(jobId: string, lastError?: string): Promise<boolean> {
    const rows = (await this.dataSource.query(
      `UPDATE async_jobs
       SET status = 'cancelled',
           locked_until = NULL,
           locked_by = NULL,
           last_error = COALESCE($2, last_error),
           updated_at = clock_timestamp(),
           finished_at = clock_timestamp()
       WHERE id = $1 AND status IN ('queued', 'leased', 'paused')
       RETURNING id`,
      [jobId, lastError ?? null],
    )) as [IdRow[], number];
    return firstUpdatedRow(rows) !== undefined;
  }

  async claimItems(
    jobId: string,
    batchSize: number,
    leaseSeconds: number,
    workerId: string,
  ): Promise<AsyncJobItemClaim[]> {
    const rows = (await this.dataSource.query(
      `WITH candidates AS (
         SELECT item.id
         FROM async_job_items AS item
         WHERE item.job_id = $4
           AND item.attempt_count < item.max_attempts
           AND (
             (item.status = 'queued' AND item.available_at <= clock_timestamp())
             OR (item.status = 'leased' AND item.locked_until <= clock_timestamp())
           )
           AND EXISTS (
             SELECT 1 FROM async_jobs AS job
             WHERE job.id = $4 AND job.status = 'leased'
               AND job.locked_by = $3
               AND job.locked_until > clock_timestamp()
           )
         ORDER BY item.input_index
         FOR UPDATE OF item SKIP LOCKED
         LIMIT $1
       ), claimed AS (
         UPDATE async_job_items AS item
         SET status = 'leased',
             attempt_count = item.attempt_count + 1,
             locked_until = date_trunc('milliseconds', clock_timestamp())
               + ($2 * INTERVAL '1 second'),
             locked_by = $3,
             heartbeat_at = clock_timestamp(),
             updated_at = clock_timestamp()
         FROM candidates
         WHERE item.id = candidates.id
         RETURNING item.id, item.job_id, item.input_index, item.attempt_count, item.locked_until
       )
       SELECT id AS item_id, job_id, input_index, attempt_count, locked_until FROM claimed`,
      [batchSize, leaseSeconds, workerId, jobId],
    )) as ItemClaimRow[];
    return rows.map((row) => ({
      itemId: row.item_id,
      jobId: row.job_id,
      inputIndex: row.input_index,
      attemptCount: row.attempt_count,
      lockedUntil: row.locked_until,
    }));
  }

  async getClaimedItem(
    itemId: string,
    lockedUntil: Date,
    workerId: string,
  ): Promise<AsyncJobItemClaim | null> {
    const rows = (await this.dataSource.query(
      `SELECT id AS item_id, job_id, input_index, attempt_count, locked_until
       FROM async_job_items
       WHERE id = $1 AND status = 'leased'
         AND locked_until = $2 AND locked_by = $3
         AND locked_until > clock_timestamp()`,
      [itemId, lockedUntil, workerId],
    )) as ItemClaimRow[];
    const row = rows[0];
    if (!row) return null;
    return {
      itemId: row.item_id,
      jobId: row.job_id,
      inputIndex: row.input_index,
      attemptCount: row.attempt_count,
      lockedUntil: row.locked_until,
    };
  }

  async completeItemAs(
    itemId: string,
    status: AsyncJobItemStatus,
    lockedUntil: Date,
    workerId: string,
    lastError?: string,
  ): Promise<boolean> {
    const rows = (await this.dataSource.query(
      `UPDATE async_job_items
       SET status = $2::text,
           last_error = $5,
           locked_until = NULL,
           updated_at = clock_timestamp(),
           finished_at = clock_timestamp()
       WHERE id = $1 AND status = 'leased'
         AND locked_until = $3 AND locked_by = $4
       RETURNING id`,
      [itemId, status, lockedUntil, workerId, lastError ?? null],
    )) as [IdRow[], number];
    return firstUpdatedRow(rows) !== undefined;
  }

  async retryItemOrFail(
    itemId: string,
    delaySeconds: number,
    lockedUntil: Date,
    workerId: string,
    lastError: string,
  ): Promise<RequeueOutcome> {
    const rows = (await this.dataSource.query(
      `WITH rescheduled AS (
         UPDATE async_job_items
         SET status = 'queued',
             available_at = clock_timestamp() + ($2 * INTERVAL '1 second'),
             locked_until = NULL,
             locked_by = NULL,
             last_error = $5,
             updated_at = clock_timestamp()
         WHERE id = $1 AND status = 'leased'
           AND locked_until = $3 AND locked_by = $4
           AND attempt_count < max_attempts
         RETURNING id
       )
       SELECT id FROM rescheduled`,
      [itemId, delaySeconds, lockedUntil, workerId, lastError],
    )) as IdRow[];
    if (rows.length > 0) return 'requeued';
    await this.dataSource.query(
      `UPDATE async_job_items
       SET status = 'failed',
           last_error = $2,
           locked_until = NULL,
           locked_by = NULL,
           updated_at = clock_timestamp(),
           finished_at = clock_timestamp()
       WHERE id = $1 AND status = 'leased'
         AND locked_until = $3 AND locked_by = $4`,
      [itemId, lastError, lockedUntil, workerId],
    );
    return 'failed';
  }

  async finalizeJob(
    jobId: string,
    lockedUntil: Date,
    workerId: string,
  ): Promise<AsyncJobFinalStatus | null> {
    const aggregate = (await this.dataSource.query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'succeeded')::integer AS succeeded,
         COUNT(*) FILTER (WHERE status = 'failed')::integer AS failed,
         COUNT(*) FILTER (WHERE status IN ('queued', 'leased'))::integer AS open
       FROM async_job_items
       WHERE job_id = $1`,
      [jobId],
    )) as Array<{ succeeded: number; failed: number; open: number }>;
    const row = aggregate[0] ?? { succeeded: 0, failed: 0, open: 0 };
    if (row.open > 0) return null;
    const status: AsyncJobFinalStatus =
      row.failed === 0
        ? 'succeeded'
        : row.succeeded === 0
          ? 'failed'
          : 'partially_succeeded';
    const completed = await this.completeJobAs(
      jobId,
      status,
      lockedUntil,
      workerId,
    );
    return completed ? status : null;
  }

  async requeueExpiredLeases(
    batchSize: number,
    baseBackoffSeconds: number,
    maxBackoffSeconds: number,
  ): Promise<{ jobs: number; items: number }> {
    const jobs = (await this.dataSource.query(
      `WITH expired AS (
         SELECT id, attempt_count
         FROM async_jobs
         WHERE status = 'leased' AND locked_until <= clock_timestamp()
         ORDER BY locked_until
         FOR UPDATE SKIP LOCKED
         LIMIT $1
       ), requeued AS (
         UPDATE async_jobs AS job
         SET status = 'queued',
             available_at = clock_timestamp()
               + (LEAST(
                    $2 * (2 ^ LEAST(job.attempt_count, 10)),
                    $3
                  ) * INTERVAL '1 second'),
             locked_until = NULL,
             locked_by = NULL,
             updated_at = clock_timestamp()
         FROM expired
         WHERE job.id = expired.id
         RETURNING job.id
       )
       SELECT COUNT(*)::integer AS requeued FROM requeued`,
      [batchSize, baseBackoffSeconds, maxBackoffSeconds],
    )) as Array<{ requeued: number }>;

    const items = (await this.dataSource.query(
      `WITH expired AS (
         SELECT id, attempt_count
         FROM async_job_items
         WHERE status = 'leased' AND locked_until <= clock_timestamp()
         ORDER BY locked_until
         FOR UPDATE SKIP LOCKED
         LIMIT $1
       ), requeued AS (
         UPDATE async_job_items AS item
         SET status = 'queued',
             available_at = clock_timestamp()
               + (LEAST(
                    $2 * (2 ^ LEAST(item.attempt_count, 10)),
                    $3
                  ) * INTERVAL '1 second'),
             locked_until = NULL,
             locked_by = NULL,
             updated_at = clock_timestamp()
         FROM expired
         WHERE item.id = expired.id
         RETURNING item.id
       )
       SELECT COUNT(*)::integer AS requeued FROM requeued`,
      [batchSize, baseBackoffSeconds, maxBackoffSeconds],
    )) as Array<{ requeued: number }>;

    const result = {
      jobs: jobs[0]?.requeued ?? 0,
      items: items[0]?.requeued ?? 0,
    };
    if (result.jobs > 0 || result.items > 0) {
      this.logger.warn(
        `async_job_leases_requeued jobs=${result.jobs} items=${result.items}`,
      );
    }
    return result;
  }

  async failExhausted(
    batchSize: number,
    defaultError: string,
  ): Promise<{ jobs: number; items: number }> {
    const jobs = (await this.dataSource.query(
      `WITH exhausted AS (
         SELECT id
         FROM async_jobs
         WHERE attempt_count >= max_attempts
           AND (status = 'queued'
             OR (status = 'leased' AND locked_until <= clock_timestamp()))
         ORDER BY available_at
         FOR UPDATE SKIP LOCKED
         LIMIT $1
       ), failed AS (
         UPDATE async_jobs AS job
         SET status = 'failed',
             last_error = COALESCE(job.last_error, $2),
             locked_until = NULL,
             locked_by = NULL,
             updated_at = clock_timestamp(),
             finished_at = clock_timestamp()
         FROM exhausted
         WHERE job.id = exhausted.id
         RETURNING job.id
       )
       SELECT COUNT(*)::integer AS failed FROM failed`,
      [batchSize, defaultError],
    )) as Array<{ failed: number }>;

    const items = (await this.dataSource.query(
      `WITH exhausted AS (
         SELECT id
         FROM async_job_items
         WHERE attempt_count >= max_attempts
           AND (status = 'queued'
             OR (status = 'leased' AND locked_until <= clock_timestamp()))
         ORDER BY available_at
         FOR UPDATE SKIP LOCKED
         LIMIT $1
       ), failed AS (
         UPDATE async_job_items AS item
         SET status = 'failed',
             last_error = COALESCE(item.last_error, $2),
             locked_until = NULL,
             locked_by = NULL,
             updated_at = clock_timestamp(),
             finished_at = clock_timestamp()
         FROM exhausted
         WHERE item.id = exhausted.id
         RETURNING item.id
       )
       SELECT COUNT(*)::integer AS failed FROM failed`,
      [batchSize, defaultError],
    )) as Array<{ failed: number }>;

    const result = {
      jobs: jobs[0]?.failed ?? 0,
      items: items[0]?.failed ?? 0,
    };
    if (result.jobs > 0 || result.items > 0) {
      this.logger.warn(
        `async_job_attempts_exhausted jobs=${result.jobs} items=${result.items}`,
      );
    }
    return result;
  }

  async getJob(jobId: string): Promise<AsyncJobSnapshot | null> {
    const rows = (await this.dataSource.query(
      `SELECT id, kind, status, priority, payload, attempt_count, max_attempts,
              available_at, locked_until, locked_by, last_error,
              created_at, updated_at, finished_at
       FROM async_jobs WHERE id = $1`,
      [jobId],
    )) as Array<{
      id: string;
      kind: string;
      status: string;
      priority: number;
      payload: Record<string, unknown>;
      attempt_count: number;
      max_attempts: number;
      available_at: Date;
      locked_until: Date | null;
      locked_by: string | null;
      last_error: string | null;
      created_at: Date;
      updated_at: Date;
      finished_at: Date | null;
    }>;
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      kind: row.kind,
      status: row.status,
      priority: row.priority,
      payload: row.payload,
      attemptCount: row.attempt_count,
      maxAttempts: row.max_attempts,
      availableAt: row.available_at,
      lockedUntil: row.locked_until,
      lockedBy: row.locked_by,
      lastError: row.last_error,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      finishedAt: row.finished_at,
    };
  }

  async countItemsByStatus(jobId: string): Promise<{
    queued: number;
    leased: number;
    succeeded: number;
    failed: number;
  }> {
    const rows = (await this.dataSource.query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'queued')::integer AS queued,
         COUNT(*) FILTER (WHERE status = 'leased')::integer AS leased,
         COUNT(*) FILTER (WHERE status = 'succeeded')::integer AS succeeded,
         COUNT(*) FILTER (WHERE status = 'failed')::integer AS failed
       FROM async_job_items
       WHERE job_id = $1`,
      [jobId],
    )) as Array<{
      queued: number;
      leased: number;
      succeeded: number;
      failed: number;
    }>;
    const row = rows[0] ?? { queued: 0, leased: 0, succeeded: 0, failed: 0 };
    return {
      queued: row.queued,
      leased: row.leased,
      succeeded: row.succeeded,
      failed: row.failed,
    };
  }

  async listJobItems(jobId: string): Promise<AsyncJobItemSnapshot[]> {
    const rows = (await this.dataSource.query(
      `SELECT id, job_id, input_index, status, payload, attempt_count, max_attempts
       FROM async_job_items WHERE job_id = $1 ORDER BY input_index`,
      [jobId],
    )) as Array<{
      id: string;
      job_id: string;
      input_index: number;
      status: string;
      payload: Record<string, unknown>;
      attempt_count: number;
      max_attempts: number;
    }>;
    return rows.map((row) => ({
      id: row.id,
      jobId: row.job_id,
      inputIndex: row.input_index,
      status: row.status,
      payload: row.payload,
      attemptCount: row.attempt_count,
      maxAttempts: row.max_attempts,
    }));
  }

  async readJobPayloadRow(
    jobId: string,
  ): Promise<Array<{ payload: Record<string, unknown> }>> {
    const rows = (await this.dataSource.query(
      `SELECT payload FROM async_jobs WHERE id = $1`,
      [jobId],
    )) as Array<{ payload: Record<string, unknown> }>;
    return rows;
  }

  async readItemPayloadRow(
    itemId: string,
  ): Promise<Array<{ payload: Record<string, unknown> }>> {
    const rows = (await this.dataSource.query(
      `SELECT payload FROM async_job_items WHERE id = $1`,
      [itemId],
    )) as Array<{ payload: Record<string, unknown> }>;
    return rows;
  }

  async cleanupTerminalJobs(
    retentionDays: number,
    batchSize: number,
  ): Promise<number> {
    const rows = (await this.dataSource.query(
      `WITH stale AS (
         SELECT id
         FROM async_jobs
         WHERE status IN ('succeeded', 'partially_succeeded', 'failed', 'cancelled')
           AND finished_at < clock_timestamp() - ($1 * INTERVAL '1 day')
         ORDER BY finished_at
         FOR UPDATE SKIP LOCKED
         LIMIT $2
       ), deleted AS (
         DELETE FROM async_jobs AS job
         USING stale WHERE job.id = stale.id
         RETURNING job.id
       )
       SELECT COUNT(*)::integer AS deleted_count FROM deleted`,
      [retentionDays, batchSize],
    )) as Array<{ deleted_count: number }>;
    return Number(rows[0]?.deleted_count ?? 0);
  }

  async renewJobLease(
    jobId: string,
    workerId: string,
    leaseSeconds: number,
  ): Promise<Date | null> {
    const rows = (await this.dataSource.query(
      `UPDATE async_jobs
       SET locked_until = date_trunc('milliseconds', clock_timestamp())
         + ($3 * INTERVAL '1 second'),
           heartbeat_at = clock_timestamp(),
           updated_at = clock_timestamp()
       WHERE id = $1 AND status = 'leased' AND locked_by = $2
       RETURNING locked_until`,
      [jobId, workerId, leaseSeconds],
    )) as [Array<{ locked_until: Date }>, number];
    return firstUpdatedRow(rows)?.locked_until ?? null;
  }

  private async insertItems(
    manager: EntityManager,
    jobId: string,
    items: RegisterAsyncJobItemOptions[] | undefined,
  ): Promise<void> {
    if (!items || items.length === 0) return;
    const keyed: Array<{ item: RegisterAsyncJobItemOptions; index: number }> =
      [];
    const plain: Array<{ item: RegisterAsyncJobItemOptions; index: number }> =
      [];
    for (const [index, item] of items.entries()) {
      if (item.idempotencyKey !== undefined) keyed.push({ item, index });
      else plain.push({ item, index });
    }
    for (const chunk of chunkArray(keyed, ASYNC_JOB_INSERT_CHUNK_SIZE)) {
      const values: string[] = [];
      const params: unknown[] = [];
      for (const { item, index } of chunk) {
        const base = params.length;
        values.push(
          `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6})`,
        );
        params.push(
          randomUUID(),
          jobId,
          index,
          item.payload ?? {},
          item.idempotencyKey,
          item.maxAttempts ?? 5,
        );
      }
      await manager.query(
        `INSERT INTO async_job_items (id, job_id, input_index, payload, idempotency_key, max_attempts)
         VALUES ${values.join(', ')}
         ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
        params,
      );
    }
    for (const chunk of chunkArray(plain, ASYNC_JOB_INSERT_CHUNK_SIZE)) {
      const values: string[] = [];
      const params: unknown[] = [];
      for (const { item, index } of chunk) {
        const base = params.length;
        values.push(
          `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5})`,
        );
        params.push(
          randomUUID(),
          jobId,
          index,
          item.payload ?? {},
          item.maxAttempts ?? 5,
        );
      }
      await manager.query(
        `INSERT INTO async_job_items (id, job_id, input_index, payload, max_attempts)
         VALUES ${values.join(', ')}`,
        params,
      );
    }
  }
}
