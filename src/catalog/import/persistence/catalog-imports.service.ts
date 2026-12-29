import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import type { CatalogImportRowStatus } from './entities/catalog-import-row.entity';
import type { CatalogImportStatus } from './entities/catalog-import.entity';
import {
  assertCatalogImportRowTransitionAllowed,
  assertCatalogImportTransitionAllowed,
  assertExplicitRowUpdateAllowed,
} from './helpers/catalog-import-transitions';
import { hashImportPayload } from './helpers/canonical-json';

export class CatalogImportNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CatalogImportNotFoundError';
  }
}

export class CatalogImportTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CatalogImportTransitionError';
  }
}

export class CatalogImportRowConflictError extends Error {
  readonly clientRowId: string;
  readonly existingId: string;

  constructor(clientRowId: string, existingId: string) {
    super(
      `Catalog import row already registered with different content: ${clientRowId}`,
    );
    this.name = 'CatalogImportRowConflictError';
    this.clientRowId = clientRowId;
    this.existingId = existingId;
  }
}

export type CreateImportOptions = {
  ownerId: string;
  source: string;
  title?: string;
  config?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
};

export type AddImportRowInput = {
  clientRowId: string;
  raw: Record<string, unknown>;
  normalized?: Record<string, unknown> | null;
  provenance?: Record<string, unknown> | null;
};

export type RegisteredImportRow = {
  clientRowId: string;
  id: string;
  replayed: boolean;
};

export type EditImportRowInput = {
  raw?: Record<string, unknown>;
  normalized?: Record<string, unknown> | null;
  provenance?: Record<string, unknown> | null;
};

export type TransitionRowOptions = {
  reasonCode?: string;
  message?: string;
  details?: Record<string, unknown> | null;
  eventId?: string;
  authorizedBy?: string;
  authorizationNote?: string;
};

export type AuthorizedRowUpdateOptions = {
  eventId: string;
  authorizedBy: string;
  authorizationNote: string;
  reasonCode?: string;
  message?: string;
  details?: Record<string, unknown> | null;
};

export type DiscardRowOptions = {
  expectedContentHash: string;
  authorizedBy: string;
  authorizationNote: string;
  reasonCode?: string;
  message?: string;
  auditNote?: string | null;
};

export type ResolveConflictedRowOptions = {
  expectedContentHash: string;
  eventId: string;
  authorizedBy: string;
  authorizationNote: string;
  auditNote?: string | null;
};

type RowIdentity = {
  source: string;
  externalId: string;
  url: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRowIdentity(
  provenance: Record<string, unknown> | null,
): RowIdentity | null {
  if (!isRecord(provenance)) return null;
  const sourceValue = provenance['source'];
  const externalValue = provenance['externalId'];
  const urlValue = provenance['url'];
  if (typeof sourceValue !== 'string' || typeof externalValue !== 'string') {
    return null;
  }
  const source = sourceValue.trim().toLowerCase();
  const externalId = externalValue.trim();
  if (!source || !externalId) return null;
  return {
    source,
    externalId,
    url:
      typeof urlValue === 'string' && urlValue.trim() !== ''
        ? urlValue.trim()
        : null,
  };
}

export type ImportCounters = {
  total: number;
  pending: number;
  processing: number;
  created: number;
  unchanged: number;
  updated: number;
  conflict: number;
  invalid: number;
  failed: number;
  discarded: number;
  processed: number;
};

export type ImportProgress = ImportCounters & {
  progressPct: number;
};

export type CatalogImportSnapshot = {
  id: string;
  ownerId: string;
  source: string;
  title: string | null;
  status: CatalogImportStatus;
  config: Record<string, unknown>;
  metadata: Record<string, unknown>;
  asyncJobId: string | null;
  version: number;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
  validatedAt: Date | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  progress: ImportProgress;
};

export type CatalogImportRowSnapshot = {
  id: string;
  importId: string;
  clientRowId: string;
  rowIndex: number;
  status: CatalogImportRowStatus;
  raw: Record<string, unknown>;
  normalized: Record<string, unknown> | null;
  contentHash: string;
  provenance: Record<string, unknown> | null;
  reasonCode: string | null;
  message: string | null;
  details: Record<string, unknown> | null;
  attemptCount: number;
  lastAttemptAt: Date | null;
  eventId: string | null;
  asyncJobItemId: string | null;
  authorizedBy: string | null;
  authorizedAt: Date | null;
  authorizationNote: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type ImportDbRow = {
  id: string;
  owner_id: string;
  source: string;
  title: string | null;
  status: CatalogImportStatus;
  config: Record<string, unknown>;
  metadata: Record<string, unknown>;
  async_job_id: string | null;
  total_rows: number;
  pending_rows: number;
  processing_rows: number;
  created_rows: number;
  unchanged_rows: number;
  updated_rows: number;
  conflict_rows: number;
  invalid_rows: number;
  failed_rows: number;
  discarded_rows: number;
  processed_rows: number;
  retry_count: number;
  version: number;
  last_error: string | null;
  created_at: Date;
  updated_at: Date;
  validated_at: Date | null;
  started_at: Date | null;
  finished_at: Date | null;
};

type RowDbRow = {
  id: string;
  import_id: string;
  import_status: CatalogImportStatus;
  client_row_id: string;
  row_index: number;
  status: CatalogImportRowStatus;
  raw: Record<string, unknown>;
  normalized: Record<string, unknown> | null;
  content_hash: string;
  provenance: Record<string, unknown> | null;
  reason_code: string | null;
  message: string | null;
  details: Record<string, unknown> | null;
  attempt_count: number;
  last_attempt_at: Date | null;
  event_id: string | null;
  async_job_item_id: string | null;
  authorized_by: string | null;
  authorized_at: Date | null;
  authorization_note: string | null;
  created_at: Date;
  updated_at: Date;
};

const ROW_COUNTER_COLUMNS: Record<CatalogImportRowStatus, string> = {
  pending: 'pending_rows',
  processing: 'processing_rows',
  created: 'created_rows',
  unchanged: 'unchanged_rows',
  updated: 'updated_rows',
  conflict: 'conflict_rows',
  invalid: 'invalid_rows',
  failed: 'failed_rows',
  discarded: 'discarded_rows',
};

const DISCARDABLE_ROW_STATUSES: CatalogImportRowStatus[] = [
  'pending',
  'processing',
  'conflict',
  'invalid',
  'failed',
];

const TERMINAL_OUTCOME_STATUSES: CatalogImportRowStatus[] = [
  'created',
  'unchanged',
  'updated',
  'conflict',
  'invalid',
  'failed',
  'discarded',
];

const OUTCOME_STATUSES_REQUIRING_EVENT: CatalogImportRowStatus[] = [
  'created',
  'unchanged',
  'updated',
];

const OUTCOME_STATUSES_REQUIRING_REASON: CatalogImportRowStatus[] = [
  'conflict',
  'invalid',
  'failed',
  'discarded',
];

function truncateText(value: string, maxLength: number): string {
  return value.length > maxLength ? value.slice(0, maxLength) : value;
}

/**
 * TypeORM raw queries resolve UPDATE/DELETE statements to a
 * `[rows, affectedCount]` tuple and SELECT/INSERT ones to plain row arrays.
 * Every `UPDATE ... RETURNING` read must go through this helper.
 */
function firstUpdatedRecord<T>(result: [T[], number]): T | undefined {
  return result[0]?.[0];
}

function toImportSnapshot(row: ImportDbRow): CatalogImportSnapshot {
  const progress: ImportProgress = {
    total: row.total_rows,
    pending: row.pending_rows,
    processing: row.processing_rows,
    created: row.created_rows,
    unchanged: row.unchanged_rows,
    updated: row.updated_rows,
    conflict: row.conflict_rows,
    invalid: row.invalid_rows,
    failed: row.failed_rows,
    discarded: row.discarded_rows,
    processed: row.processed_rows,
    progressPct:
      row.total_rows === 0
        ? 0
        : Math.round((row.processed_rows / row.total_rows) * 10000) / 100,
  };
  return {
    id: row.id,
    ownerId: row.owner_id,
    source: row.source,
    title: row.title,
    status: row.status,
    config: row.config,
    metadata: row.metadata,
    asyncJobId: row.async_job_id,
    version: row.version,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    validatedAt: row.validated_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    progress,
  };
}

function toRowSnapshot(row: RowDbRow): CatalogImportRowSnapshot {
  return {
    id: row.id,
    importId: row.import_id,
    clientRowId: row.client_row_id,
    rowIndex: row.row_index,
    status: row.status,
    raw: row.raw,
    normalized: row.normalized,
    contentHash: row.content_hash,
    provenance: row.provenance,
    reasonCode: row.reason_code,
    message: row.message,
    details: row.details,
    attemptCount: row.attempt_count,
    lastAttemptAt: row.last_attempt_at,
    eventId: row.event_id,
    asyncJobItemId: row.async_job_item_id,
    authorizedBy: row.authorized_by,
    authorizedAt: row.authorized_at,
    authorizationNote: row.authorization_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

@Injectable()
export class CatalogImportsService {
  constructor(private readonly dataSource: DataSource) {}

  async createImport(
    options: CreateImportOptions,
  ): Promise<CatalogImportSnapshot> {
    const rows = (await this.dataSource.query(
      `INSERT INTO catalog_imports (id, owner_id, source, title, config, metadata)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        randomUUID(),
        options.ownerId,
        options.source,
        options.title ?? null,
        options.config ?? {},
        options.metadata ?? {},
      ],
    )) as ImportDbRow[];
    const row = rows[0];
    if (!row) throw new Error('Catalog import creation returned no row');
    return toImportSnapshot(row);
  }

  async getImport(
    importId: string,
    ownerId: string,
  ): Promise<CatalogImportSnapshot> {
    const rows = (await this.dataSource.query(
      `SELECT * FROM catalog_imports WHERE id = $1 AND owner_id = $2`,
      [importId, ownerId],
    )) as ImportDbRow[];
    const row = rows[0];
    if (!row) {
      throw new CatalogImportNotFoundError(
        `Catalog import not found: ${importId}`,
      );
    }
    return toImportSnapshot(row);
  }

  async addRows(
    importId: string,
    ownerId: string,
    rows: AddImportRowInput[],
  ): Promise<RegisteredImportRow[]> {
    return this.dataSource.transaction(async (manager) => {
      const locked = await this.lockImport(manager, importId, ownerId);
      if (locked.status !== 'draft') {
        throw new CatalogImportTransitionError(
          `Rows can only be added to a draft import (current: ${locked.status})`,
        );
      }
      const registered: RegisteredImportRow[] = [];
      let inserted = 0;
      for (const [position, input] of rows.entries()) {
        const contentHash = hashImportPayload(
          input.raw,
          input.normalized ?? null,
        );
        const created = (await manager.query(
          `INSERT INTO catalog_import_rows
             (id, import_id, client_row_id, row_index, raw, normalized, content_hash, provenance)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (import_id, client_row_id) DO NOTHING
           RETURNING id`,
          [
            randomUUID(),
            importId,
            input.clientRowId,
            locked.total_rows + position,
            input.raw,
            input.normalized ?? null,
            contentHash,
            input.provenance ?? null,
          ],
        )) as Array<{ id: string }>;
        const id = created[0]?.id;
        if (id === undefined) {
          const existing = (await manager.query(
            `SELECT id, content_hash FROM catalog_import_rows
             WHERE import_id = $1 AND client_row_id = $2`,
            [importId, input.clientRowId],
          )) as Array<{ id: string; content_hash: string }>;
          const existingId = existing[0]?.id;
          if (existingId === undefined) {
            throw new Error('Catalog import row replay lookup failed');
          }
          if (existing[0]?.content_hash !== contentHash) {
            throw new CatalogImportRowConflictError(
              input.clientRowId,
              existingId,
            );
          }
          registered.push({
            clientRowId: input.clientRowId,
            id: existingId,
            replayed: true,
          });
          continue;
        }
        inserted += 1;
        registered.push({
          clientRowId: input.clientRowId,
          id,
          replayed: false,
        });
      }
      if (inserted > 0) {
        await manager.query(
          `UPDATE catalog_imports
           SET total_rows = total_rows + $2,
               pending_rows = pending_rows + $2,
               version = version + 1,
               updated_at = clock_timestamp()
           WHERE id = $1`,
          [importId, inserted],
        );
      }
      return registered;
    });
  }

  async editRow(
    importId: string,
    clientRowId: string,
    ownerId: string,
    input: EditImportRowInput,
  ): Promise<CatalogImportRowSnapshot> {
    if (
      input.raw === undefined &&
      input.normalized === undefined &&
      input.provenance === undefined
    ) {
      throw new CatalogImportTransitionError(
        'Row edition requires at least one field to update',
      );
    }
    return this.dataSource.transaction(async (manager) => {
      const locked = await this.lockImport(manager, importId, ownerId);
      if (locked.status !== 'draft') {
        throw new CatalogImportTransitionError(
          `Rows can only be edited in a draft import (current: ${locked.status})`,
        );
      }
      const row = await this.lockRow(manager, importId, clientRowId, ownerId);
      if (row.status !== 'pending') {
        throw new CatalogImportTransitionError(
          `Only pending rows can be edited (current: ${row.status})`,
        );
      }
      const raw = input.raw ?? row.raw;
      const normalized =
        input.normalized === undefined ? row.normalized : input.normalized;
      const provenance =
        input.provenance === undefined ? row.provenance : input.provenance;
      const contentHash = hashImportPayload(raw, normalized);
      const updated = (await manager.query(
        `UPDATE catalog_import_rows
         SET raw = $3,
             normalized = $4,
             content_hash = $5,
             provenance = COALESCE($6, provenance),
             updated_at = clock_timestamp()
         WHERE id = $1 AND import_id = $2 AND status = 'pending'
         RETURNING *`,
        [row.id, importId, raw, normalized, contentHash, provenance ?? null],
      )) as [Array<RowDbRow & { import_status: CatalogImportStatus }>, number];
      const snapshot = firstUpdatedRecord(updated);
      if (!snapshot) {
        throw new CatalogImportTransitionError(
          'Row changed concurrently during edition',
        );
      }
      await manager.query(
        `UPDATE catalog_imports
         SET version = version + 1, updated_at = clock_timestamp()
         WHERE id = $1`,
        [importId],
      );
      return toRowSnapshot({ ...snapshot, import_status: row.import_status });
    });
  }

  async transitionImport(
    importId: string,
    ownerId: string,
    to: CatalogImportStatus,
    options: { expectedVersion?: number; lastError?: string } = {},
  ): Promise<CatalogImportSnapshot> {
    return this.dataSource.transaction(async (manager) => {
      const locked = await this.lockImport(manager, importId, ownerId);
      if (
        options.expectedVersion !== undefined &&
        locked.version !== options.expectedVersion
      ) {
        throw new CatalogImportTransitionError(
          `Catalog import version conflict: expected ${options.expectedVersion}, found ${locked.version}`,
        );
      }
      try {
        assertCatalogImportTransitionAllowed(locked.status, to);
      } catch (error: unknown) {
        throw new CatalogImportTransitionError(
          error instanceof Error ? error.message : 'Invalid transition',
        );
      }
      const now = new Date();
      const rows = (await manager.query(
        `UPDATE catalog_imports
         SET status = $2::text,
             version = version + 1,
             last_error = COALESCE($4, last_error),
             validated_at = CASE WHEN $2 = 'ready' THEN $3 ELSE validated_at END,
             started_at = CASE WHEN $2 = 'running' AND started_at IS NULL THEN $3 ELSE started_at END,
             finished_at = CASE WHEN $2 IN ('cancelled', 'succeeded', 'partially_succeeded', 'failed') THEN $3 ELSE NULL END,
             updated_at = clock_timestamp()
         WHERE id = $1
         RETURNING *`,
        [importId, to, now, options.lastError ?? null],
      )) as [ImportDbRow[], number];
      const row = firstUpdatedRecord(rows);
      if (!row) throw new Error('Catalog import transition returned no row');
      return toImportSnapshot(row);
    });
  }

  async transitionRow(
    importId: string,
    clientRowId: string,
    ownerId: string,
    to: CatalogImportRowStatus,
    options: TransitionRowOptions = {},
  ): Promise<CatalogImportRowSnapshot> {
    if (to === 'updated') {
      throw new CatalogImportTransitionError(
        'Rows reach updated only through an explicitly authorized update',
      );
    }
    return this.dataSource.transaction(async (manager) => {
      const row = await this.lockRow(manager, importId, clientRowId, ownerId);
      try {
        assertCatalogImportRowTransitionAllowed(row.status, to);
      } catch (error: unknown) {
        throw new CatalogImportTransitionError(
          error instanceof Error ? error.message : 'Invalid transition',
        );
      }
      if (
        OUTCOME_STATUSES_REQUIRING_EVENT.includes(to) &&
        options.eventId === undefined
      ) {
        throw new CatalogImportTransitionError(
          `Transition to ${to} requires the resulting event id`,
        );
      }
      if (
        OUTCOME_STATUSES_REQUIRING_REASON.includes(to) &&
        options.reasonCode === undefined
      ) {
        throw new CatalogImportTransitionError(
          `Transition to ${to} requires a reason code`,
        );
      }
      const deltas = this.buildCounterDeltas(row.status, to);
      const updated = (await manager.query(
        `UPDATE catalog_import_rows
         SET status = $2::text,
             reason_code = COALESCE($4, reason_code),
             message = COALESCE($5, message),
             details = COALESCE($6, details),
             event_id = COALESCE($7, event_id),
             authorized_by = COALESCE($8, authorized_by),
             authorized_at = CASE WHEN $8 IS NULL THEN authorized_at ELSE clock_timestamp() END,
             authorization_note = COALESCE($9, authorization_note),
             attempt_count = attempt_count + CASE WHEN $2 = 'processing' THEN 1 ELSE 0 END,
             last_attempt_at = CASE WHEN $2 = 'processing' THEN clock_timestamp() ELSE last_attempt_at END,
             updated_at = clock_timestamp()
         WHERE id = $1 AND import_id = $3
         RETURNING *`,
        [
          row.id,
          to,
          importId,
          options.reasonCode ?? null,
          options.message === undefined
            ? null
            : truncateText(options.message, 2000),
          options.details ?? null,
          options.eventId ?? null,
          options.authorizedBy ?? null,
          options.authorizationNote === undefined
            ? null
            : truncateText(options.authorizationNote, 2000),
        ],
      )) as [Array<RowDbRow & { import_status: CatalogImportStatus }>, number];
      await manager.query(
        `UPDATE catalog_imports
         SET ${deltas
           .map(
             (delta) => `${delta.column} = ${delta.column} + (${delta.value})`,
           )
           .join(', ')},
             version = version + 1,
             updated_at = clock_timestamp()
         WHERE id = $1`,
        [importId],
      );
      const snapshot = firstUpdatedRecord(updated);
      if (!snapshot)
        throw new Error('Catalog import row update returned no row');
      return toRowSnapshot({ ...snapshot, import_status: row.import_status });
    });
  }

  async applyAuthorizedUpdate(
    importId: string,
    clientRowId: string,
    ownerId: string,
    options: AuthorizedRowUpdateOptions,
  ): Promise<CatalogImportRowSnapshot> {
    if (options.authorizationNote.trim().length === 0) {
      throw new CatalogImportTransitionError(
        'An explicit update requires an authorization note',
      );
    }
    return this.dataSource.transaction(async (manager) => {
      const row = await this.lockRow(manager, importId, clientRowId, ownerId);
      try {
        assertExplicitRowUpdateAllowed(row.status);
      } catch (error: unknown) {
        throw new CatalogImportTransitionError(
          error instanceof Error ? error.message : 'Invalid transition',
        );
      }
      const updated = (await manager.query(
        `UPDATE catalog_import_rows
         SET status = 'updated',
             event_id = $4,
             reason_code = COALESCE($5, reason_code),
             message = COALESCE($6, message),
             details = COALESCE(details, '{}'::jsonb) || COALESCE($9::jsonb, '{}'::jsonb),
             authorized_by = $7,
             authorized_at = clock_timestamp(),
             authorization_note = $8,
             updated_at = clock_timestamp()
         WHERE id = $1 AND import_id = $2 AND status = $3
         RETURNING *`,
        [
          row.id,
          importId,
          row.status,
          options.eventId,
          options.reasonCode ?? null,
          options.message === undefined
            ? null
            : truncateText(options.message, 2000),
          options.authorizedBy,
          truncateText(options.authorizationNote, 2000),
          options.details ?? null,
        ],
      )) as [Array<RowDbRow & { import_status: CatalogImportStatus }>, number];
      const snapshot = firstUpdatedRecord(updated);
      if (!snapshot) {
        throw new CatalogImportTransitionError(
          'Row changed concurrently during the authorized update',
        );
      }
      await manager.query(
        `UPDATE catalog_imports
         SET ${ROW_COUNTER_COLUMNS[row.status]} = ${ROW_COUNTER_COLUMNS[row.status]} - 1,
             updated_rows = updated_rows + 1,
             version = version + 1,
             updated_at = clock_timestamp()
         WHERE id = $1`,
        [importId],
      );
      return toRowSnapshot({ ...snapshot, import_status: row.import_status });
    });
  }

  async resolveConflictedRow(
    importId: string,
    clientRowId: string,
    ownerId: string,
    options: ResolveConflictedRowOptions,
  ): Promise<CatalogImportRowSnapshot> {
    if (options.authorizationNote.trim().length === 0) {
      throw new CatalogImportTransitionError(
        'Resolving a conflict requires an authorization note',
      );
    }
    return this.dataSource.transaction(async (manager) => {
      const row = await this.lockRow(manager, importId, clientRowId, ownerId);
      if (row.status !== 'conflict') {
        throw new CatalogImportTransitionError(
          `Only conflicted rows can be resolved (current: ${row.status})`,
        );
      }
      if (row.content_hash !== options.expectedContentHash) {
        throw new CatalogImportTransitionError(
          'Row content changed since the conflict was presented; reload and decide again',
        );
      }
      const events = (await manager.query(
        `SELECT id FROM events WHERE id = $1`,
        [options.eventId],
      )) as Array<{ id: string }>;
      if (!events[0]) {
        throw new CatalogImportTransitionError(
          'The associated event no longer exists',
        );
      }
      const identity = readRowIdentity(row.provenance);
      if (identity) {
        await this.linkIdentity(
          manager,
          options.eventId,
          identity,
          importId,
          clientRowId,
        );
      }
      const updated = (await manager.query(
        `UPDATE catalog_import_rows
         SET status = 'updated',
             event_id = $3,
             details = COALESCE(details, '{}'::jsonb) || $4::jsonb,
             authorized_by = $5,
             authorized_at = clock_timestamp(),
             authorization_note = $6,
             updated_at = clock_timestamp()
         WHERE id = $1 AND import_id = $2 AND status = 'conflict'
         RETURNING *`,
        [
          row.id,
          importId,
          options.eventId,
          {
            resolution: {
              by: options.authorizedBy,
              note: options.authorizationNote,
              eventId: options.eventId,
            },
          },
          options.authorizedBy,
          truncateText(options.authorizationNote, 2000),
        ],
      )) as [Array<RowDbRow & { import_status: CatalogImportStatus }>, number];
      const snapshot = firstUpdatedRecord(updated);
      if (!snapshot) {
        throw new CatalogImportTransitionError(
          'Row changed concurrently during conflict resolution',
        );
      }
      await manager.query(
        `UPDATE catalog_imports
         SET conflict_rows = conflict_rows - 1,
             updated_rows = updated_rows + 1,
             version = version + 1,
             updated_at = clock_timestamp()
         WHERE id = $1`,
        [importId],
      );
      await manager.query(
        `INSERT INTO catalog_import_actions (id, import_id, action, actor_id, note)
         VALUES ($1, $2, 'resolve', $3, $4)`,
        [
          randomUUID(),
          importId,
          options.authorizedBy,
          options.auditNote ?? options.authorizationNote,
        ],
      );
      return toRowSnapshot({ ...snapshot, import_status: row.import_status });
    });
  }

  private async linkIdentity(
    manager: EntityManager,
    eventId: string,
    identity: RowIdentity,
    importId: string,
    clientRowId: string,
  ): Promise<void> {
    const linked = (await manager.query(
      `SELECT event_id FROM event_sources
       WHERE source = $1 AND external_id = $2
       LIMIT 1`,
      [identity.source, identity.externalId],
    )) as Array<{ event_id: string }>;
    if (linked[0] && linked[0].event_id !== eventId) {
      throw new CatalogImportTransitionError(
        'This external identity is already linked to a different event; moving links is not supported',
      );
    }
    if (linked[0]) return;
    const inserted = (await manager.query(
      `INSERT INTO event_sources (id, event_id, source, external_id, url, metadata)
       VALUES ($1, $2, $3, $4, NULLIF($5, ''), $6::jsonb)
       ON CONFLICT DO NOTHING
       RETURNING event_id`,
      [
        randomUUID(),
        eventId,
        identity.source,
        identity.externalId,
        identity.url,
        JSON.stringify({ importId, clientRowId }),
      ],
    )) as Array<{ event_id: string }>;
    if (!inserted[0]) {
      const relinked = (await manager.query(
        `SELECT event_id FROM event_sources
         WHERE source = $1 AND external_id = $2
         LIMIT 1`,
        [identity.source, identity.externalId],
      )) as Array<{ event_id: string }>;
      if (!relinked[0] || relinked[0].event_id !== eventId) {
        throw new CatalogImportTransitionError(
          'This external identity is already linked to a different event; moving links is not supported',
        );
      }
    }
  }

  async discardRow(
    importId: string,
    clientRowId: string,
    ownerId: string,
    options: DiscardRowOptions,
  ): Promise<CatalogImportRowSnapshot> {
    return this.dataSource.transaction(async (manager) => {
      const row = await this.lockRow(manager, importId, clientRowId, ownerId);
      if (!DISCARDABLE_ROW_STATUSES.includes(row.status)) {
        throw new CatalogImportTransitionError(
          `Only open or reviewable rows can be discarded (current: ${row.status})`,
        );
      }
      if (row.content_hash !== options.expectedContentHash) {
        throw new CatalogImportTransitionError(
          'Row content changed since the conflict was presented; reload and decide again',
        );
      }
      const deltas = this.buildCounterDeltas(row.status, 'discarded');
      const updated = (await manager.query(
        `UPDATE catalog_import_rows
         SET status = 'discarded',
             reason_code = COALESCE($3, reason_code),
             message = COALESCE($4, message),
             authorized_by = $5,
             authorized_at = clock_timestamp(),
             authorization_note = $6,
             updated_at = clock_timestamp()
         WHERE id = $1 AND import_id = $2 AND status = $7
         RETURNING *`,
        [
          row.id,
          importId,
          options.reasonCode ?? null,
          options.message === undefined
            ? null
            : truncateText(options.message, 2000),
          options.authorizedBy,
          truncateText(options.authorizationNote, 2000),
          row.status,
        ],
      )) as [Array<RowDbRow & { import_status: CatalogImportStatus }>, number];
      const snapshot = firstUpdatedRecord(updated);
      if (!snapshot) {
        throw new CatalogImportTransitionError(
          'Row changed concurrently while discarding',
        );
      }
      await manager.query(
        `UPDATE catalog_imports
         SET ${deltas
           .map(
             (delta) => `${delta.column} = ${delta.column} + (${delta.value})`,
           )
           .join(', ')},
             version = version + 1,
             updated_at = clock_timestamp()
         WHERE id = $1`,
        [importId],
      );
      await manager.query(
        `INSERT INTO catalog_import_actions (id, import_id, action, actor_id, note)
         VALUES ($1, $2, 'discard', $3, $4)`,
        [
          randomUUID(),
          importId,
          options.authorizedBy,
          options.auditNote ?? null,
        ],
      );
      return toRowSnapshot({ ...snapshot, import_status: row.import_status });
    });
  }

  async linkExecution(
    importId: string,
    ownerId: string,
    asyncJobId: string,
    options: { allowRelink?: boolean } = {},
  ): Promise<CatalogImportSnapshot> {
    return this.dataSource.transaction(async (manager) => {
      const locked = await this.lockImport(manager, importId, ownerId);
      if (locked.status !== 'ready' && locked.status !== 'queued') {
        throw new CatalogImportTransitionError(
          `Execution can only be linked to a ready or queued import (current: ${locked.status})`,
        );
      }
      if (
        locked.async_job_id !== null &&
        locked.async_job_id !== asyncJobId &&
        !options.allowRelink
      ) {
        throw new CatalogImportTransitionError(
          'Import already linked to a different execution; create a new import to retry',
        );
      }
      const rows = (await manager.query(
        `UPDATE catalog_imports
         SET async_job_id = $2,
             version = version + 1,
             updated_at = clock_timestamp()
         WHERE id = $1
         RETURNING *`,
        [importId, asyncJobId],
      )) as [ImportDbRow[], number];
      const row = firstUpdatedRecord(rows);
      if (!row) throw new Error('Catalog import link returned no row');
      return toImportSnapshot(row);
    });
  }

  async linkRowItem(
    importId: string,
    clientRowId: string,
    ownerId: string,
    asyncJobItemId: string,
  ): Promise<CatalogImportRowSnapshot> {
    return this.dataSource.transaction(async (manager) => {
      const row = await this.lockRow(manager, importId, clientRowId, ownerId);
      const updated = (await manager.query(
        `UPDATE catalog_import_rows
         SET async_job_item_id = $4,
             updated_at = clock_timestamp()
         WHERE id = $1 AND import_id = $2 AND status = $3
         RETURNING *`,
        [row.id, importId, row.status, asyncJobItemId],
      )) as [Array<RowDbRow & { import_status: CatalogImportStatus }>, number];
      const snapshot = firstUpdatedRecord(updated);
      if (!snapshot) {
        throw new CatalogImportTransitionError(
          'Row changed concurrently while linking its execution unit',
        );
      }
      return toRowSnapshot({ ...snapshot, import_status: row.import_status });
    });
  }

  async prepareRetryRound(importId: string, ownerId: string): Promise<number> {
    return this.dataSource.transaction(async (manager) => {
      await this.lockImport(manager, importId, ownerId);
      const rows = (await manager.query(
        `UPDATE catalog_imports
         SET retry_count = retry_count + 1,
             updated_at = clock_timestamp()
         WHERE id = $1
         RETURNING retry_count`,
        [importId],
      )) as [Array<{ retry_count: number }>, number];
      const round = firstUpdatedRecord(rows)?.retry_count;
      if (round === undefined) {
        throw new Error('Catalog import retry round update returned no row');
      }
      return round;
    });
  }

  async reconcileCounters(
    importId: string,
    ownerId: string,
  ): Promise<{
    fixed: boolean;
    stored: ImportCounters;
    actual: ImportCounters;
  }> {
    return this.dataSource.transaction(async (manager) => {
      const locked = await this.lockImport(manager, importId, ownerId);
      const counts = (await manager.query(
        `SELECT status, COUNT(*)::integer AS count
         FROM catalog_import_rows
         WHERE import_id = $1
         GROUP BY status`,
        [importId],
      )) as Array<{ status: CatalogImportRowStatus; count: number }>;
      const actual: ImportCounters = {
        total: 0,
        pending: 0,
        processing: 0,
        created: 0,
        unchanged: 0,
        updated: 0,
        conflict: 0,
        invalid: 0,
        failed: 0,
        discarded: 0,
        processed: 0,
      };
      const keys = Object.keys(actual) as Array<keyof ImportCounters>;
      for (const entry of counts) {
        if (entry.status in ROW_COUNTER_COLUMNS) {
          const key = entry.status as keyof ImportCounters;
          actual[key] = entry.count;
        }
      }
      for (const outcome of TERMINAL_OUTCOME_STATUSES) {
        actual.processed += actual[outcome];
      }
      actual.total = actual.pending + actual.processing + actual.processed;
      const stored: ImportCounters = {
        total: locked.total_rows,
        pending: locked.pending_rows,
        processing: locked.processing_rows,
        created: locked.created_rows,
        unchanged: locked.unchanged_rows,
        updated: locked.updated_rows,
        conflict: locked.conflict_rows,
        invalid: locked.invalid_rows,
        failed: locked.failed_rows,
        discarded: locked.discarded_rows,
        processed: locked.processed_rows,
      };
      const fixed = keys.some((key) => stored[key] !== actual[key]);
      if (fixed) {
        await manager.query(
          `UPDATE catalog_imports
           SET total_rows = $2,
               pending_rows = $3,
               processing_rows = $4,
               created_rows = $5,
               unchanged_rows = $6,
               updated_rows = $7,
               conflict_rows = $8,
               invalid_rows = $9,
               failed_rows = $10,
               discarded_rows = $11,
               processed_rows = $12,
               version = version + 1,
               updated_at = clock_timestamp()
           WHERE id = $1`,
          [
            importId,
            actual.total,
            actual.pending,
            actual.processing,
            actual.created,
            actual.unchanged,
            actual.updated,
            actual.conflict,
            actual.invalid,
            actual.failed,
            actual.discarded,
            actual.processed,
          ],
        );
      }
      return { fixed, stored, actual };
    });
  }

  async getRow(
    importId: string,
    clientRowId: string,
    ownerId: string,
  ): Promise<CatalogImportRowSnapshot> {
    const rows = (await this.dataSource.query(
      `SELECT row.*, imp.status AS import_status
       FROM catalog_import_rows AS row
       JOIN catalog_imports AS imp ON imp.id = row.import_id
       WHERE row.import_id = $1 AND row.client_row_id = $2 AND imp.owner_id = $3`,
      [importId, clientRowId, ownerId],
    )) as Array<RowDbRow & { import_status: CatalogImportStatus }>;
    const row = rows[0];
    if (!row) {
      throw new CatalogImportNotFoundError(
        `Catalog import row not found: ${clientRowId}`,
      );
    }
    return toRowSnapshot(row);
  }

  async listRows(
    importId: string,
    ownerId: string,
    options: {
      status?: CatalogImportRowStatus;
      reasonCode?: string;
      limit?: number;
      offset?: number;
    } = {},
  ): Promise<CatalogImportRowSnapshot[]> {
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const offset = Math.max(options.offset ?? 0, 0);
    await this.getImport(importId, ownerId);
    const rows = (await this.dataSource.query(
      `SELECT row.*, imp.status AS import_status
       FROM catalog_import_rows AS row
       JOIN catalog_imports AS imp ON imp.id = row.import_id
       WHERE row.import_id = $1
         AND ($2::text IS NULL OR row.status = $2::text)
         AND ($3::text IS NULL OR row.reason_code = $3::text)
       ORDER BY row.row_index
       LIMIT $4 OFFSET $5`,
      [
        importId,
        options.status ?? null,
        options.reasonCode ?? null,
        limit,
        offset,
      ],
    )) as Array<RowDbRow & { import_status: CatalogImportStatus }>;
    return rows.map((row) => toRowSnapshot(row));
  }

  private async lockImport(
    manager: EntityManager,
    importId: string,
    ownerId: string,
  ): Promise<ImportDbRow> {
    const rows = (await manager.query(
      `SELECT * FROM catalog_imports
       WHERE id = $1 AND owner_id = $2
       FOR UPDATE`,
      [importId, ownerId],
    )) as ImportDbRow[];
    const row = rows[0];
    if (!row) {
      throw new CatalogImportNotFoundError(
        `Catalog import not found: ${importId}`,
      );
    }
    return row;
  }

  private async lockRow(
    manager: EntityManager,
    importId: string,
    clientRowId: string,
    ownerId: string,
  ): Promise<RowDbRow & { import_status: CatalogImportStatus }> {
    const rows = (await manager.query(
      `SELECT row.*, imp.status AS import_status
       FROM catalog_import_rows AS row
       JOIN catalog_imports AS imp ON imp.id = row.import_id
       WHERE row.import_id = $1 AND row.client_row_id = $2 AND imp.owner_id = $3
       FOR UPDATE OF row`,
      [importId, clientRowId, ownerId],
    )) as Array<RowDbRow & { import_status: CatalogImportStatus }>;
    const row = rows[0];
    if (!row) {
      throw new CatalogImportNotFoundError(
        `Catalog import row not found: ${clientRowId}`,
      );
    }
    return row;
  }

  private buildCounterDeltas(
    from: CatalogImportRowStatus,
    to: CatalogImportRowStatus,
  ): Array<{ column: string; value: number }> {
    const deltas = new Map<string, number>();
    const add = (column: string, value: number): void => {
      deltas.set(column, (deltas.get(column) ?? 0) + value);
    };
    add(ROW_COUNTER_COLUMNS[from], -1);
    add(ROW_COUNTER_COLUMNS[to], 1);
    if (
      TERMINAL_OUTCOME_STATUSES.includes(to) &&
      !TERMINAL_OUTCOME_STATUSES.includes(from)
    ) {
      add('processed_rows', 1);
    }
    if (
      (from === 'conflict' || from === 'invalid' || from === 'failed') &&
      to === 'pending'
    ) {
      add('processed_rows', -1);
    }
    return [...deltas.entries()].map(([column, value]) => ({ column, value }));
  }
}
