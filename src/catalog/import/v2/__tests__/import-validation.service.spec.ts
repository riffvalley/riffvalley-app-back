import {
  CatalogImportsService,
  CatalogImportTransitionError,
} from '../../persistence/catalog-imports.service';
import type {
  CatalogImportRowSnapshot,
  CatalogImportSnapshot,
} from '../../persistence/catalog-imports.service';
import { ImportValidationService } from '../import-validation.service';

function importSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    id: 'import-1',
    ownerId: 'owner-1',
    source: 'manual',
    title: null,
    status: 'draft',
    config: {},
    metadata: {},
    asyncJobId: null,
    version: 1,
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    validatedAt: null,
    startedAt: null,
    finishedAt: null,
    progress: {
      total: 0,
      pending: 0,
      processing: 0,
      created: 0,
      unchanged: 0,
      updated: 0,
      conflict: 0,
      invalid: 0,
      failed: 0,
      processed: 0,
      progressPct: 0,
    },
    ...overrides,
  } as CatalogImportSnapshot;
}

function rowSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    id: 'row-1',
    importId: 'import-1',
    clientRowId: 'client-1',
    rowIndex: 0,
    status: 'pending',
    raw: { type: 'concert' },
    normalized: null,
    contentHash: 'a'.repeat(64),
    provenance: null,
    reasonCode: null,
    message: null,
    details: null,
    attemptCount: 0,
    lastAttemptAt: null,
    eventId: null,
    asyncJobItemId: null,
    authorizedBy: null,
    authorizedAt: null,
    authorizationNote: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as CatalogImportRowSnapshot;
}

function createService() {
  const importsService = {
    getImport: jest.fn(),
    transitionImport: jest.fn(),
    listRows: jest.fn(),
    transitionRow: jest.fn(),
  };
  const service = new ImportValidationService(
    importsService as never as CatalogImportsService,
  );
  return { service, importsService };
}

describe('ImportValidationService', () => {
  it('validates structurally sound rows and marks the rest', async () => {
    const { service, importsService } = createService();
    importsService.getImport
      .mockResolvedValueOnce(
        importSnapshot({ progress: { total: 3, pending: 3, progressPct: 0 } }),
      )
      .mockResolvedValueOnce(
        importSnapshot({
          status: 'validating',
          progress: { total: 3, pending: 1, processed: 2, progressPct: 66 },
        }),
      );
    importsService.listRows.mockResolvedValueOnce([
      rowSnapshot({
        clientRowId: 'good',
        contentHash: 'a'.repeat(64),
        raw: {
          type: 'concert',
          lineup: [{ name: 'Band' }],
          startDate: '2026-06-01',
          city: 'Bilbao',
        },
      }),
      rowSnapshot({
        clientRowId: 'bad-dates',
        contentHash: 'b'.repeat(64),
        raw: {
          type: 'concert',
          lineup: [{ name: 'Band' }],
          startDate: '2026-06-02',
          endDate: '2026-06-01',
          city: 'Bilbao',
        },
      }),
      rowSnapshot({
        clientRowId: 'dupe',
        contentHash: 'a'.repeat(64),
        raw: {
          type: 'concert',
          lineup: [{ name: 'Band' }],
          startDate: '2026-06-01',
          city: 'Bilbao',
        },
      }),
    ]);
    importsService.transitionRow.mockResolvedValue(rowSnapshot());

    const summary = await service.validateImport('import-1', 'owner-1');

    expect(importsService.transitionRow).toHaveBeenCalledWith(
      'import-1',
      'bad-dates',
      'owner-1',
      'invalid',
      expect.objectContaining({ reasonCode: 'INVALID_DATE_RANGE' }),
    );
    expect(importsService.transitionRow).toHaveBeenCalledWith(
      'import-1',
      'dupe',
      'owner-1',
      'conflict',
      expect.objectContaining({ reasonCode: 'DUPLICATE_WITHIN_IMPORT' }),
    );
    expect(importsService.transitionImport).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      'ready',
    );
    expect(summary).toMatchObject({
      status: 'ready',
      totalRows: 3,
      validRows: 1,
      invalidRows: 1,
      duplicateRows: 1,
    });
    expect(summary.details.map((detail) => detail.clientRowId).sort()).toEqual([
      'bad-dates',
      'dupe',
    ]);
  });

  it('fails validation when no row remains processable', async () => {
    const { service, importsService } = createService();
    importsService.getImport
      .mockResolvedValueOnce(importSnapshot())
      .mockResolvedValueOnce(
        importSnapshot({
          status: 'validating',
          progress: { total: 1, pending: 0, processed: 1, progressPct: 100 },
        }),
      );
    importsService.listRows.mockResolvedValueOnce([
      rowSnapshot({
        raw: { type: 'concert', startDate: '2026-06-01', city: 'Bilbao' },
      }),
    ]);
    importsService.transitionRow.mockResolvedValue(rowSnapshot());

    const summary = await service.validateImport('import-1', 'owner-1');

    expect(summary.status).toBe('failed');
    expect(importsService.transitionImport).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      'failed',
      expect.objectContaining({ lastError: expect.any(String) }),
    );
  });

  it('only validates draft imports', async () => {
    const { service, importsService } = createService();
    importsService.getImport.mockResolvedValue(
      importSnapshot({ status: 'ready' }),
    );

    await expect(
      service.validateImport('import-1', 'owner-1'),
    ).rejects.toBeInstanceOf(CatalogImportTransitionError);
    expect(importsService.listRows).not.toHaveBeenCalled();
  });

  it('pages through thousands of rows without loading them at once', async () => {
    const { service, importsService } = createService();
    importsService.getImport.mockResolvedValue(importSnapshot());
    const page = Array.from({ length: 200 }, (_, index) =>
      rowSnapshot({
        id: `row-${index}`,
        clientRowId: `client-${index}`,
        contentHash: `${index}`.padStart(64, '0'),
        raw: {
          type: 'concert',
          lineup: [{ name: 'Band' }],
          startDate: '2026-06-01',
          city: 'Bilbao',
        },
      }),
    );
    importsService.listRows
      .mockResolvedValueOnce(page)
      .mockResolvedValueOnce([]);
    importsService.transitionRow.mockResolvedValue(rowSnapshot());

    await service.validateImport('import-1', 'owner-1');

    expect(importsService.listRows).toHaveBeenCalledTimes(2);
    expect(importsService.listRows).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      expect.objectContaining({ limit: 200, offset: 200 }),
    );
  });
});
