import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { CatalogImportsService } from 'src/catalog/import/persistence/catalog-imports.service';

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
    const discarded = await this.importsService.discardRow(
      importId,
      clientRowId,
      ownerId,
      {
        expectedContentHash: options.expectedContentHash,
        authorizedBy: options.authorizedBy,
        authorizationNote: options.note ?? 'Row discarded by operator',
        reasonCode: 'DISCARDED_BY_OPERATOR',
        message: options.note ?? 'Row discarded by operator',
        auditNote: options.note ?? null,
      },
    );
    this.logger.log(
      `catalog_import_row_discard importId=${importId} clientRowId=${clientRowId} actor=${options.authorizedBy}`,
    );
    return {
      clientRowId: discarded.clientRowId,
      status: discarded.status,
      reasonCode: discarded.reasonCode ?? 'DISCARDED_BY_OPERATOR',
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
    const resolved = await this.importsService.resolveConflictedRow(
      importId,
      clientRowId,
      ownerId,
      {
        expectedContentHash: options.expectedContentHash,
        eventId: options.eventId,
        authorizedBy: options.authorizedBy,
        authorizationNote: options.authorizationNote,
        auditNote: options.note ?? null,
      },
    );
    this.logger.log(
      `catalog_import_row_resolve importId=${importId} clientRowId=${clientRowId} eventId=${options.eventId} actor=${options.authorizedBy}`,
    );
    return {
      clientRowId: resolved.clientRowId,
      status: resolved.status,
      eventId: resolved.eventId ?? options.eventId,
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
}
