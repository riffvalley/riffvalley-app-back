import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  CatalogImportsService,
  type ImportProgress,
} from 'src/catalog/import/persistence/catalog-imports.service';
import { CatalogImportExecutionService } from '../execution/catalog-import-execution.service';
import {
  CatalogImportGeoService,
  type GeoRunStatus,
} from '../geography/catalog-import-geo.service';

export type CatalogImportMetricsTimings = {
  prepareMs: number | null;
  queueWaitMs: number | null;
  executionMs: number | null;
  totalMs: number;
};

export type CatalogImportMetricsRates = {
  processed: number;
  rowsPerSecond: number | null;
  avgMsPerRow: number | null;
};

export type CatalogImportMetricsAttempts = {
  rowAttempts: number;
  rowsExecuted: number;
  itemAttempts: number;
  jobAttemptCount: number | null;
};

export type CatalogImportMetricsOutcome = {
  status: string;
  reasonCode: string | null;
  rows: number;
};

export type CatalogImportMetrics = {
  importId: string;
  status: string;
  progress: ImportProgress;
  retryRounds: number;
  timings: CatalogImportMetricsTimings;
  rates: CatalogImportMetricsRates;
  attempts: CatalogImportMetricsAttempts;
  reconciliations: number;
  outcomes: CatalogImportMetricsOutcome[];
  geo: (GeoRunStatus & { durationMs: number | null }) | null;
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

function toMs(value: Date | string | null): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function diffMs(
  from: Date | null,
  to: Date | null,
  now: number,
): number | null {
  const fromMs = toMs(from);
  if (fromMs === null) return null;
  const toMsValue = to === null ? now : toMs(to);
  if (toMsValue === null) return null;
  return Math.max(0, toMsValue - fromMs);
}

function phaseMs(from: Date | null, to: Date | null): number | null {
  const fromMs = toMs(from);
  const toMsValue = toMs(to);
  if (fromMs === null || toMsValue === null) return null;
  return Math.max(0, toMsValue - fromMs);
}

@Injectable()
export class CatalogImportMetricsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly importsService: CatalogImportsService,
    private readonly executionService: CatalogImportExecutionService,
    private readonly geoService: CatalogImportGeoService,
  ) {}

  async getMetrics(
    importId: string,
    ownerId: string,
  ): Promise<CatalogImportMetrics> {
    const now = Date.now();
    const [current, execution] = await Promise.all([
      this.importsService.getImport(importId, ownerId),
      this.executionService.getExecution(importId, ownerId),
    ]);

    const retryRows = (await this.dataSource.query(
      `SELECT retry_count FROM catalog_imports WHERE id = $1`,
      [importId],
    )) as Array<{ retry_count: number }>;
    const attemptRows = (await this.dataSource.query(
      `SELECT COALESCE(SUM(attempt_count), 0)::integer AS total,
              COUNT(*) FILTER (WHERE attempt_count > 0)::integer AS executed
       FROM catalog_import_rows
       WHERE import_id = $1`,
      [importId],
    )) as Array<{ total: number; executed: number }>;
    const outcomeRows = (await this.dataSource.query(
      `SELECT status, reason_code, COUNT(*)::integer AS total
       FROM catalog_import_rows
       WHERE import_id = $1
       GROUP BY status, reason_code
       ORDER BY status, reason_code`,
      [importId],
    )) as Array<{ status: string; reason_code: string | null; total: number }>;
    const reconcileRows = (await this.dataSource.query(
      `SELECT COUNT(*)::integer AS total
       FROM catalog_import_actions
       WHERE import_id = $1 AND action = 'reconcile'`,
      [importId],
    )) as Array<{ total: number }>;
    const itemAttemptRows = execution.asyncJobId
      ? ((await this.dataSource.query(
          `SELECT COALESCE(SUM(attempt_count), 0)::integer AS total
           FROM async_job_items
           WHERE job_id = $1`,
          [execution.asyncJobId],
        )) as Array<{ total: number }>)
      : [{ total: 0 }];

    const geoStatus = await this.geoService.getGeoStatus(importId, ownerId);
    const geoRunRows = (await this.dataSource.query(
      `SELECT created_at, finished_at
       FROM catalog_import_geo_runs
       WHERE import_id = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [importId],
    )) as Array<{ created_at: Date | null; finished_at: Date | null }>;
    const geoRun = geoRunRows[0] ?? null;

    const executionMs = diffMs(current.startedAt, current.finishedAt, now);
    const processed = current.progress.processed;
    const rates: CatalogImportMetricsRates = {
      processed,
      rowsPerSecond:
        executionMs !== null && executionMs > 0 && processed > 0
          ? processed / (executionMs / 1000)
          : null,
      avgMsPerRow:
        executionMs !== null && processed > 0 ? executionMs / processed : null,
    };

    return {
      importId: current.id,
      status: current.status,
      progress: current.progress,
      retryRounds: retryRows[0]?.retry_count ?? 0,
      timings: {
        prepareMs: phaseMs(current.createdAt, current.validatedAt),
        queueWaitMs: phaseMs(current.validatedAt, current.startedAt),
        executionMs,
        totalMs: diffMs(current.createdAt, current.finishedAt, now) ?? 0,
      },
      rates,
      attempts: {
        rowAttempts: attemptRows[0]?.total ?? 0,
        rowsExecuted: attemptRows[0]?.executed ?? 0,
        itemAttempts: itemAttemptRows[0]?.total ?? 0,
        jobAttemptCount: execution.job?.attemptCount ?? null,
      },
      reconciliations: reconcileRows[0]?.total ?? 0,
      outcomes: outcomeRows.map((row) => ({
        status: row.status,
        reasonCode: row.reason_code,
        rows: row.total,
      })),
      geo:
        geoStatus === null
          ? null
          : {
              ...geoStatus,
              durationMs:
                geoRun === null
                  ? null
                  : diffMs(geoRun.created_at, geoRun.finished_at, now),
            },
      job: execution.job,
    };
  }
}
