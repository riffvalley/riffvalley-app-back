import { Injectable } from '@nestjs/common';
import {
  CatalogImportsService,
  CatalogImportTransitionError,
} from '../persistence/catalog-imports.service';
import { validateConcertRowShape } from './helpers/validate-event-row';

export type InvalidImportRowDetail = {
  clientRowId: string;
  reasonCode: string;
  message: string;
};

export type ImportValidationSummary = {
  importId: string;
  status: string;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  details: InvalidImportRowDetail[];
};

const ROWS_PAGE_SIZE = 200;

@Injectable()
export class ImportValidationService {
  constructor(private readonly importsService: CatalogImportsService) {}

  async validateImport(
    importId: string,
    ownerId: string,
  ): Promise<ImportValidationSummary> {
    const current = await this.importsService.getImport(importId, ownerId);
    if (current.status !== 'draft') {
      throw new CatalogImportTransitionError(
        `Only draft imports can be validated (current: ${current.status})`,
      );
    }
    await this.importsService.transitionImport(importId, ownerId, 'validating');

    const seenHashes = new Set<string>();
    const details: InvalidImportRowDetail[] = [];
    let invalidRows = 0;
    let duplicateRows = 0;
    let offset = 0;
    for (;;) {
      const page = await this.importsService.listRows(importId, ownerId, {
        limit: ROWS_PAGE_SIZE,
        offset,
      });
      if (page.length === 0) break;
      for (const row of page) {
        if (row.status !== 'pending') continue;
        const raw = row.raw as {
          type?: unknown;
          name?: unknown;
          lineup?: unknown;
          startDate?: unknown;
          endDate?: unknown;
        };
        if (
          raw.type !== 'concert' &&
          raw.type !== 'festival' &&
          raw.type !== 'tour'
        ) {
          const typeIssue = {
            reasonCode: 'INVALID_EVENT_TYPE',
            message: 'Row type must be concert, festival or tour',
          };
          await this.importsService.transitionRow(
            importId,
            row.clientRowId,
            ownerId,
            'invalid',
            typeIssue,
          );
          invalidRows += 1;
          details.push({ clientRowId: row.clientRowId, ...typeIssue });
          continue;
        }
        const issue = validateConcertRowShape({
          type: raw.type,
          name: typeof raw.name === 'string' ? raw.name : null,
          lineup: Array.isArray(raw.lineup)
            ? raw.lineup.filter(
                (entry): entry is { name: string; artistId?: string | null } =>
                  typeof entry === 'object' &&
                  entry !== null &&
                  'name' in entry,
              )
            : undefined,
          startDate: typeof raw.startDate === 'string' ? raw.startDate : '',
          endDate: typeof raw.endDate === 'string' ? raw.endDate : null,
        });
        if (issue) {
          await this.importsService.transitionRow(
            importId,
            row.clientRowId,
            ownerId,
            'invalid',
            { reasonCode: issue.reasonCode, message: issue.message },
          );
          invalidRows += 1;
          details.push({ clientRowId: row.clientRowId, ...issue });
          continue;
        }
        if (seenHashes.has(row.contentHash)) {
          await this.importsService.transitionRow(
            importId,
            row.clientRowId,
            ownerId,
            'conflict',
            {
              reasonCode: 'DUPLICATE_WITHIN_IMPORT',
              message: 'Row duplicates another row in this import',
            },
          );
          duplicateRows += 1;
          details.push({
            clientRowId: row.clientRowId,
            reasonCode: 'DUPLICATE_WITHIN_IMPORT',
            message: 'Row duplicates another row in this import',
          });
          continue;
        }
        seenHashes.add(row.contentHash);
      }
      if (page.length < ROWS_PAGE_SIZE) break;
      offset += page.length;
    }

    const finished = await this.importsService.getImport(importId, ownerId);
    if (finished.progress.pending === 0) {
      await this.importsService.transitionImport(importId, ownerId, 'failed', {
        lastError: 'Validation found no processable rows',
      });
      return {
        importId,
        status: 'failed',
        totalRows: finished.progress.total,
        validRows: 0,
        invalidRows,
        duplicateRows,
        details,
      };
    }
    await this.importsService.transitionImport(importId, ownerId, 'ready');
    return {
      importId,
      status: 'ready',
      totalRows: finished.progress.total,
      validRows: finished.progress.pending,
      invalidRows,
      duplicateRows,
      details,
    };
  }
}
