import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  CatalogImportsService,
  CatalogImportTransitionError,
} from 'src/catalog/import/persistence/catalog-imports.service';
import type { CatalogImportRowSnapshot } from 'src/catalog/import/persistence/catalog-imports.service';

export type ManagementActionType =
  | 'pause'
  | 'resume'
  | 'cancel'
  | 'retry'
  | 'resolve'
  | 'discard'
  | 'reconcile';

export type ManagementActionRecord = {
  id: string;
  action: ManagementActionType;
  actorId: string;
  note: string | null;
  createdAt: Date;
};

export type DiscardRowResult = {
  clientRowId: string;
  status: string;
  reasonCode: string;
};

export type ResolveRowResult = {
  clientRowId: string;
  status: string;
  eventId: string;
};

const DISCARDABLE_ROW_STATUSES = [
  'pending',
  'processing',
  'conflict',
  'invalid',
  'failed',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

@Injectable()
export class CatalogImportManagementService {
  private readonly logger = new Logger(CatalogImportManagementService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly importsService: CatalogImportsService,
  ) {}

  async discardRow(
    importId: string,
    clientRowId: string,
    ownerId: string,
    options: {
      expectedContentHash: string;
      note?: string;
      authorizedBy: string;
    },
  ): Promise<DiscardRowResult> {
    const row = await this.importsService.getRow(
      importId,
      clientRowId,
      ownerId,
    );
    if (!DISCARDABLE_ROW_STATUSES.includes(row.status)) {
      throw new CatalogImportTransitionError(
        `Only open or reviewable rows can be discarded (current: ${row.status})`,
      );
    }
    this.assertContentUnchanged(row, options.expectedContentHash);
    const updated = await this.importsService.transitionRow(
      importId,
      clientRowId,
      ownerId,
      'discarded',
      {
        reasonCode: 'DISCARDED_BY_OPERATOR',
        message: options.note ?? 'Row discarded by operator',
        authorizedBy: options.authorizedBy,
        authorizationNote: options.note ?? 'Row discarded by operator',
      },
    );
    await this.logAction(
      importId,
      'discard',
      options.authorizedBy,
      options.note ?? null,
    );
    this.logger.log(
      `catalog_import_row_discard importId=${importId} clientRowId=${clientRowId} actor=${options.authorizedBy}`,
    );
    return {
      clientRowId: updated.clientRowId,
      status: updated.status,
      reasonCode: updated.reasonCode ?? 'DISCARDED_BY_OPERATOR',
    };
  }

  async resolveRow(
    importId: string,
    clientRowId: string,
    ownerId: string,
    options: {
      expectedContentHash: string;
      eventId: string;
      authorizationNote: string;
      authorizedBy: string;
      note?: string;
    },
  ): Promise<ResolveRowResult> {
    if (options.authorizationNote.trim().length === 0) {
      throw new CatalogImportTransitionError(
        'Resolving a conflict requires an authorization note',
      );
    }
    const row = await this.importsService.getRow(
      importId,
      clientRowId,
      ownerId,
    );
    if (row.status !== 'conflict') {
      throw new CatalogImportTransitionError(
        `Only conflicted rows can be resolved (current: ${row.status})`,
      );
    }
    this.assertContentUnchanged(row, options.expectedContentHash);
    const events = (await this.dataSource.query(
      `SELECT id FROM events WHERE id = $1`,
      [options.eventId],
    )) as Array<{ id: string }>;
    if (!events[0]) {
      throw new CatalogImportTransitionError(
        'The associated event no longer exists',
      );
    }
    const identity = this.readRowIdentity(row);
    if (identity) {
      await this.attachIdentity(
        options.eventId,
        identity,
        importId,
        clientRowId,
      );
    }
    const resolution = {
      by: options.authorizedBy,
      note: options.authorizationNote,
      eventId: options.eventId,
    };
    const updated = await this.importsService.transitionRow(
      importId,
      clientRowId,
      ownerId,
      'unchanged',
      {
        eventId: options.eventId,
        details: { ...(row.details ?? {}), resolution },
        authorizedBy: options.authorizedBy,
        authorizationNote: options.authorizationNote,
      },
    );
    await this.logAction(
      importId,
      'resolve',
      options.authorizedBy,
      options.note ?? options.authorizationNote,
    );
    this.logger.log(
      `catalog_import_row_resolve importId=${importId} clientRowId=${clientRowId} eventId=${options.eventId} actor=${options.authorizedBy}`,
    );
    return {
      clientRowId: updated.clientRowId,
      status: updated.status,
      eventId: options.eventId,
    };
  }

  async listActions(
    importId: string,
    ownerId: string,
  ): Promise<ManagementActionRecord[]> {
    await this.importsService.getImport(importId, ownerId);
    const rows = (await this.dataSource.query(
      `SELECT id, action, actor_id, note, created_at
       FROM catalog_import_actions
       WHERE import_id = $1
       ORDER BY created_at DESC
       LIMIT 200`,
      [importId],
    )) as Array<{
      id: string;
      action: ManagementActionType;
      actor_id: string;
      note: string | null;
      created_at: Date;
    }>;
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      actorId: row.actor_id,
      note: row.note,
      createdAt: row.created_at,
    }));
  }

  async logAction(
    importId: string,
    action: ManagementActionType,
    actorId: string,
    note: string | null,
  ): Promise<void> {
    await this.dataSource.query(
      `INSERT INTO catalog_import_actions (id, import_id, action, actor_id, note)
       VALUES ($1, $2, $3, $4, $5)`,
      [randomUUID(), importId, action, actorId, note],
    );
  }

  private assertContentUnchanged(
    row: CatalogImportRowSnapshot,
    expectedContentHash: string,
  ): void {
    if (row.contentHash !== expectedContentHash) {
      throw new CatalogImportTransitionError(
        'Row content changed since the conflict was presented; reload and decide again',
      );
    }
  }

  private readRowIdentity(row: CatalogImportRowSnapshot): {
    source: string;
    externalId: string;
    url: string | null;
  } | null {
    const provenance = row.provenance;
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

  private async attachIdentity(
    eventId: string,
    identity: { source: string; externalId: string; url: string | null },
    importId: string,
    clientRowId: string,
  ): Promise<void> {
    const linked = (await this.dataSource.query(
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
    const inserted = (await this.dataSource.query(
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
      const relinked = (await this.dataSource.query(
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
}
