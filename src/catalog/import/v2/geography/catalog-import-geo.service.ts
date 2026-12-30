import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AsyncJobsService } from 'src/async-jobs/async-jobs.service';
import {
  CatalogImportsService,
  CatalogImportTransitionError,
} from 'src/catalog/import/persistence/catalog-imports.service';
import { normalizeGeography } from 'src/catalog/geography/helpers/normalize-geography';
import { upsertGeoCache } from './geo-cache';

export const CATALOG_IMPORT_GEO_JOB_KIND = 'catalog-import-geo';

export type GeoPrepareResult = {
  runId: string;
  jobId: string | null;
  replayed: boolean;
  totalKeys: number;
  enqueuedKeys: number;
  reusedKeys: number;
  skippedRows: number;
};

export type GeoRunStatus = {
  runId: string;
  importId: string;
  totalKeys: number;
  finished: boolean;
  job: {
    id: string;
    status: string;
    attemptCount: number;
    maxAttempts: number;
    lastError: string | null;
    finishedAt: Date | null;
  } | null;
  items: { queued: number; leased: number; succeeded: number; failed: number };
  outcomes: Record<string, number>;
};

export type GeoTarget = {
  key: string;
  localityId: string | null;
  city: string | null;
  province: string | null;
  regionId: string | null;
  region: string | null;
};

type GeoCacheEntry = {
  key: string;
  status: string;
  last_attempt_at: Date | string | null;
  next_retry_at: Date | string | null;
};

type GeoRunRow = {
  id: string;
  import_id: string;
  async_job_id: string | null;
  total_keys: number;
  keys: string[];
  finished_at: Date | null;
};

const ROWS_PAGE_SIZE = 200;
const LOOKUP_CHUNK_SIZE = 500;
const NOT_FOUND_TTL_DAYS = 30;

function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().replace(/\s+/gu, ' ');
  return cleaned === '' ? null : cleaned;
}

@Injectable()
export class CatalogImportGeoService {
  private readonly logger = new Logger(CatalogImportGeoService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly importsService: CatalogImportsService,
    private readonly asyncJobsService: AsyncJobsService,
  ) {}

  async prepareGeo(
    importId: string,
    ownerId: string,
  ): Promise<GeoPrepareResult> {
    await this.importsService.getImport(importId, ownerId);
    const openRun = await this.findOpenRun(importId);
    if (openRun?.async_job_id) {
      const job = await this.asyncJobsService.getJob(openRun.async_job_id);
      if (job) {
        const items = await this.asyncJobsService.countItemsByStatus(job.id);
        const active =
          job.status === 'queued' ||
          job.status === 'leased' ||
          items.queued > 0 ||
          items.leased > 0;
        if (active) {
          return {
            runId: openRun.id,
            jobId: job.id,
            replayed: true,
            totalKeys: openRun.total_keys,
            enqueuedKeys: openRun.total_keys,
            reusedKeys: 0,
            skippedRows: 0,
          };
        }
      }
      await this.finishRun(openRun.id);
    }

    const collected = await this.collectTargets(importId, ownerId);
    const fresh = await this.loadFreshCacheKeys(
      collected.targets.map((target) => target.key),
    );
    const uncached = collected.targets.filter(
      (target) => !fresh.has(target.key),
    );
    const { remaining: pending, reused } =
      await this.extractReusableLocalities(uncached);
    const reusedKeys = fresh.size + reused;

    const runId = openRun?.id ?? (await this.createRun(importId));
    await this.dataSource.query(
      `UPDATE catalog_import_geo_runs
       SET async_job_id = NULL, total_keys = $2, keys = $3, updated_at = clock_timestamp()
       WHERE id = $1`,
      [runId, pending.length, pending.map((target) => target.key)],
    );
    if (pending.length === 0) {
      await this.finishRun(runId);
      this.logger.log(
        `catalog_import_geo_prepare importId=${importId} runId=${runId} totalKeys=0 reusedKeys=${collected.targets.length} skippedRows=${collected.skippedRows}`,
      );
      return {
        runId,
        jobId: null,
        replayed: false,
        totalKeys: 0,
        enqueuedKeys: 0,
        reusedKeys: collected.targets.length,
        skippedRows: collected.skippedRows,
      };
    }

    const registered = await this.asyncJobsService.registerJob({
      kind: CATALOG_IMPORT_GEO_JOB_KIND,
      payload: { importId, runId },
      idempotencyKey: `catalog-import-geo:${runId}`,
      maxAttempts: 5,
      items: pending.map((target) => ({
        payload: {
          runId,
          importId,
          geoKey: target.key,
          localityId: target.localityId,
          city: target.city,
          province: target.province,
          regionId: target.regionId,
          region: target.region,
        },
        idempotencyKey: `catalog-import-geo:${runId}:${target.key}`,
        maxAttempts: 5,
      })),
    });
    if (registered.replayed) {
      throw new CatalogImportTransitionError(
        'Geo preparation was already registered for this run',
      );
    }
    await this.dataSource.query(
      `UPDATE catalog_import_geo_runs
       SET async_job_id = $2, updated_at = clock_timestamp()
       WHERE id = $1`,
      [runId, registered.jobId],
    );
    this.logger.log(
      `catalog_import_geo_prepare importId=${importId} runId=${runId} jobId=${registered.jobId} totalKeys=${pending.length} reusedKeys=${reusedKeys} skippedRows=${collected.skippedRows}`,
    );
    return {
      runId,
      jobId: registered.jobId,
      replayed: false,
      totalKeys: pending.length,
      enqueuedKeys: pending.length,
      reusedKeys,
      skippedRows: collected.skippedRows,
    };
  }

  async finalizeGeoRunIfQuiet(runId: string): Promise<void> {
    const runs = (await this.dataSource.query(
      `SELECT id, async_job_id, keys, finished_at
       FROM catalog_import_geo_runs
       WHERE id = $1`,
      [runId],
    )) as GeoRunRow[];
    const run = runs[0];
    if (!run || run.finished_at || run.keys.length === 0) return;
    const missing = (await this.dataSource.query(
      `SELECT COUNT(*)::integer AS total
       FROM unnest($1::text[]) AS pending(key)
       LEFT JOIN geo_lookup_cache AS cache
         ON cache.key = pending.key
         AND cache.status IN ('resolved', 'needs_review', 'not_found')
       WHERE cache.key IS NULL`,
      [run.keys],
    )) as Array<{ total: number }>;
    if ((missing[0]?.total ?? 1) > 0) return;
    await this.finishRun(runId);
  }

  async getGeoStatus(
    importId: string,
    ownerId: string,
  ): Promise<GeoRunStatus | null> {
    await this.importsService.getImport(importId, ownerId);
    const runs = (await this.dataSource.query(
      `SELECT id, import_id, async_job_id, total_keys, keys, finished_at
       FROM catalog_import_geo_runs
       WHERE import_id = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [importId],
    )) as GeoRunRow[];
    const run = runs[0];
    if (!run) return null;
    const job = run.async_job_id
      ? await this.asyncJobsService.getJob(run.async_job_id)
      : null;
    const items = job
      ? await this.asyncJobsService.countItemsByStatus(job.id)
      : { queued: 0, leased: 0, succeeded: 0, failed: 0 };
    const outcomes: Record<string, number> = {};
    if (run.keys.length > 0) {
      const outcomeRows = (await this.dataSource.query(
        `SELECT status, COUNT(*)::integer AS total
         FROM geo_lookup_cache
         WHERE key = ANY($1)
         GROUP BY status`,
        [run.keys],
      )) as Array<{ status: string; total: number }>;
      for (const row of outcomeRows) outcomes[row.status] = row.total;
    }
    return {
      runId: run.id,
      importId: run.import_id,
      totalKeys: run.total_keys,
      finished: run.finished_at !== null,
      job: job
        ? {
            id: job.id,
            status: job.status,
            attemptCount: job.attemptCount,
            maxAttempts: job.maxAttempts,
            lastError: job.lastError,
            finishedAt: job.finishedAt,
          }
        : null,
      items,
      outcomes,
    };
  }

  private async findOpenRun(importId: string): Promise<GeoRunRow | null> {
    const runs = (await this.dataSource.query(
      `SELECT id, import_id, async_job_id, total_keys, keys, finished_at
       FROM catalog_import_geo_runs
       WHERE import_id = $1 AND finished_at IS NULL
       ORDER BY created_at DESC
       LIMIT 1`,
      [importId],
    )) as GeoRunRow[];
    return runs[0] ?? null;
  }

  private async createRun(importId: string): Promise<string> {
    const runId = randomUUID();
    await this.dataSource.query(
      `INSERT INTO catalog_import_geo_runs (id, import_id, total_keys, keys)
       VALUES ($1, $2, 0, '{}')`,
      [runId, importId],
    );
    return runId;
  }

  private async finishRun(runId: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE catalog_import_geo_runs
       SET finished_at = clock_timestamp(), updated_at = clock_timestamp()
       WHERE id = $1`,
      [runId],
    );
  }

  private async collectTargets(
    importId: string,
    ownerId: string,
  ): Promise<{ targets: GeoTarget[]; skippedRows: number }> {
    const targets = new Map<string, GeoTarget>();
    let skippedRows = 0;
    let offset = 0;
    const venueIds = new Set<string>();
    const rowVenues: Array<{ key: string; venueId: string }> = [];
    for (;;) {
      const page = await this.importsService.listRows(importId, ownerId, {
        limit: ROWS_PAGE_SIZE,
        offset,
      });
      if (page.length === 0) break;
      for (const row of page) {
        const raw = row.raw;
        const localityId = cleanText(raw['localityId']);
        const venueId = cleanText(raw['venueId']);
        const city = cleanText(raw['city']);
        if (localityId) {
          const key = `locality:${localityId}`;
          if (!targets.has(key)) {
            targets.set(key, {
              key,
              localityId,
              city: null,
              province: null,
              regionId: null,
              region: null,
            });
          }
          continue;
        }
        if (venueId) {
          venueIds.add(venueId);
          rowVenues.push({ key: venueId, venueId });
          continue;
        }
        if (city) {
          const province = cleanText(raw['province']);
          const regionId = cleanText(raw['administrativeRegionId']);
          const region = cleanText(raw['region']);
          const key =
            `place:${normalizeGeography(city)}:${normalizeGeography(province ?? '')}:${regionId ?? ''}` +
            (region ? `:${normalizeGeography(region)}` : '');
          if (!targets.has(key)) {
            targets.set(key, {
              key,
              localityId: null,
              city,
              province,
              regionId,
              region,
            });
          }
          continue;
        }
        skippedRows += 1;
      }
      if (page.length < ROWS_PAGE_SIZE) break;
      offset += page.length;
    }
    if (venueIds.size > 0) {
      const venueLocalities = await this.loadVenueLocalities([...venueIds]);
      for (const { venueId } of rowVenues) {
        const localityId = venueLocalities.get(venueId);
        if (!localityId) {
          skippedRows += 1;
          continue;
        }
        const key = `locality:${localityId}`;
        if (!targets.has(key)) {
          targets.set(key, {
            key,
            localityId,
            city: null,
            province: null,
            regionId: null,
            region: null,
          });
        }
      }
    }
    return { targets: [...targets.values()], skippedRows };
  }

  private async loadVenueLocalities(
    venueIds: string[],
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    for (let start = 0; start < venueIds.length; start += LOOKUP_CHUNK_SIZE) {
      const chunk = venueIds.slice(start, start + LOOKUP_CHUNK_SIZE);
      const rows = (await this.dataSource.query(
        `SELECT id, locality_id FROM venues WHERE id = ANY($1)`,
        [chunk],
      )) as Array<{ id: string; locality_id: string | null }>;
      for (const row of rows) {
        if (row.locality_id) map.set(row.id, row.locality_id);
      }
    }
    return map;
  }

  private async loadFreshCacheKeys(keys: string[]): Promise<Set<string>> {
    const fresh = new Set<string>();
    for (let start = 0; start < keys.length; start += LOOKUP_CHUNK_SIZE) {
      const chunk = keys.slice(start, start + LOOKUP_CHUNK_SIZE);
      const rows = (await this.dataSource.query(
        `SELECT key, status, last_attempt_at, next_retry_at
         FROM geo_lookup_cache
         WHERE key = ANY($1)`,
        [chunk],
      )) as GeoCacheEntry[];
      for (const row of rows) {
        if (this.isFreshCacheEntry(row)) fresh.add(row.key);
      }
    }
    return fresh;
  }

  private isFreshCacheEntry(entry: GeoCacheEntry): boolean {
    if (entry.status === 'resolved' || entry.status === 'needs_review') {
      return true;
    }
    if (entry.status === 'not_found') {
      if (!entry.last_attempt_at) return false;
      const ageMs = Date.now() - new Date(entry.last_attempt_at).getTime();
      return ageMs < NOT_FOUND_TTL_DAYS * 24 * 60 * 60 * 1000;
    }
    if (entry.status === 'transient_error') {
      if (!entry.next_retry_at) return false;
      return new Date(entry.next_retry_at).getTime() > Date.now();
    }
    return false;
  }

  private async extractReusableLocalities(
    uncached: GeoTarget[],
  ): Promise<{ remaining: GeoTarget[]; reused: number }> {
    const byId = uncached.filter((target) => target.localityId !== null);
    const reusableKeys = new Set<string>();
    for (let start = 0; start < byId.length; start += LOOKUP_CHUNK_SIZE) {
      const chunk = byId.slice(start, start + LOOKUP_CHUNK_SIZE);
      const ids = chunk.map((target) => target.localityId ?? '');
      const rows = (await this.dataSource.query(
        `SELECT id, latitude, longitude, osm_type, osm_id
         FROM localities
         WHERE id = ANY($1)`,
        [ids],
      )) as Array<{
        id: string;
        latitude: number | null;
        longitude: number | null;
        osm_type: string | null;
        osm_id: string | null;
      }>;
      for (const row of rows) {
        if (row.latitude !== null && row.longitude !== null) {
          reusableKeys.add(`locality:${row.id}`);
          await upsertGeoCache(this.dataSource, {
            key: `locality:${row.id}`,
            localityId: row.id,
            status: 'resolved',
            latitude: Number(row.latitude),
            longitude: Number(row.longitude),
            osmType: row.osm_type,
            osmId: row.osm_id,
            lastError: null,
            nextRetryAt: null,
            query: `locality:${row.id}`,
          });
        }
      }
    }
    return {
      remaining: uncached.filter((target) => !reusableKeys.has(target.key)),
      reused: reusableKeys.size,
    };
  }
}
