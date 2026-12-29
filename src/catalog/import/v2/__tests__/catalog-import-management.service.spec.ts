import { CatalogImportManagementService } from '../management/catalog-import-management.service';
import { CatalogImportsService } from '../../persistence/catalog-imports.service';

const HASH = 'a'.repeat(64);

function rowSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    id: 'row-1',
    importId: 'import-1',
    clientRowId: 'client-a',
    rowIndex: 0,
    status: 'conflict',
    raw: { type: 'concert' },
    normalized: null,
    contentHash: HASH,
    provenance: null,
    reasonCode: 'VENUE_DATE_CONFLICT',
    message: 'A different event already exists',
    details: { existingEventId: 'event-9' },
    eventId: null,
    asyncJobItemId: 'item-1',
    authorizedBy: null,
    authorizedAt: null,
    authorizationNote: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function createManagement() {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const query = jest.fn(async (sql: string, params: unknown[]) => {
    queries.push({ sql, params: params ?? [] });
    return [];
  });
  const dataSource = { query };
  const importsService = {
    getImport: jest.fn(),
    getRow: jest.fn(),
    transitionRow: jest.fn(),
    resolveConflictedRow: jest.fn(),
    discardRow: jest.fn(),
  };
  const service = new CatalogImportManagementService(
    dataSource as never,
    importsService as never as CatalogImportsService,
  );
  return { service, query, queries, importsService };
}

describe('CatalogImportManagementService.discardRow', () => {
  it('delegates to the atomic discard operation with audit mapping', async () => {
    const { service, importsService } = createManagement();
    importsService.discardRow.mockResolvedValue(
      rowSnapshot({
        status: 'discarded',
        reasonCode: 'DISCARDED_BY_OPERATOR',
      }),
    );

    const result = await service.discardRow('import-1', 'client-a', 'owner-1', {
      expectedContentHash: HASH,
      note: 'Not our venue',
      authorizedBy: 'owner-1',
    });

    expect(importsService.discardRow).toHaveBeenCalledWith(
      'import-1',
      'client-a',
      'owner-1',
      {
        expectedContentHash: HASH,
        authorizedBy: 'owner-1',
        authorizationNote: 'Not our venue',
        reasonCode: 'DISCARDED_BY_OPERATOR',
        message: 'Not our venue',
        auditNote: 'Not our venue',
      },
    );
    expect(importsService.transitionRow).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      clientRowId: 'client-a',
      status: 'discarded',
      reasonCode: 'DISCARDED_BY_OPERATOR',
    });
  });

  it('defaults the operator note when none is provided', async () => {
    const { service, importsService } = createManagement();
    importsService.discardRow.mockResolvedValue(
      rowSnapshot({
        status: 'discarded',
        reasonCode: 'DISCARDED_BY_OPERATOR',
      }),
    );

    await service.discardRow('import-1', 'client-a', 'owner-1', {
      expectedContentHash: HASH,
      authorizedBy: 'owner-1',
    });

    expect(importsService.discardRow).toHaveBeenCalledWith(
      'import-1',
      'client-a',
      'owner-1',
      expect.objectContaining({
        authorizationNote: 'Row discarded by operator',
        message: 'Row discarded by operator',
        auditNote: null,
      }),
    );
  });

  it('propagates persistence rejections without extra writes', async () => {
    const { service, importsService, queries } = createManagement();
    importsService.discardRow.mockRejectedValue(
      new Error(
        'Only open or reviewable rows can be discarded (current: created)',
      ),
    );

    await expect(
      service.discardRow('import-1', 'client-a', 'owner-1', {
        expectedContentHash: HASH,
        authorizedBy: 'owner-1',
      }),
    ).rejects.toThrow('Only open or reviewable rows');
    expect(
      queries.some((entry) =>
        entry.sql.includes('INSERT INTO catalog_import_actions'),
      ),
    ).toBe(false);
  });
});

describe('CatalogImportManagementService.resolveRow', () => {
  it('delegates to the atomic conflict resolution ending in updated', async () => {
    const { service, importsService } = createManagement();
    importsService.resolveConflictedRow.mockResolvedValue(
      rowSnapshot({ status: 'updated', eventId: 'event-9' }),
    );

    const result = await service.resolveRow('import-1', 'client-a', 'owner-1', {
      expectedContentHash: HASH,
      eventId: 'event-9',
      authorizationNote: 'Confirmed same concert',
      authorizedBy: 'owner-1',
    });

    expect(importsService.resolveConflictedRow).toHaveBeenCalledWith(
      'import-1',
      'client-a',
      'owner-1',
      {
        expectedContentHash: HASH,
        eventId: 'event-9',
        authorizedBy: 'owner-1',
        authorizationNote: 'Confirmed same concert',
        auditNote: null,
      },
    );
    expect(importsService.transitionRow).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      clientRowId: 'client-a',
      status: 'updated',
      eventId: 'event-9',
    });
  });

  it('forwards the operator note to the audit trail', async () => {
    const { service, importsService } = createManagement();
    importsService.resolveConflictedRow.mockResolvedValue(
      rowSnapshot({ status: 'updated', eventId: 'event-9' }),
    );

    await service.resolveRow('import-1', 'client-a', 'owner-1', {
      expectedContentHash: HASH,
      eventId: 'event-9',
      authorizationNote: 'Confirmed same concert',
      authorizedBy: 'owner-1',
      note: 'Operator remark',
    });

    expect(importsService.resolveConflictedRow).toHaveBeenCalledWith(
      'import-1',
      'client-a',
      'owner-1',
      expect.objectContaining({ auditNote: 'Operator remark' }),
    );
  });

  it('propagates persistence rejections without extra writes', async () => {
    const { service, importsService, queries } = createManagement();
    importsService.resolveConflictedRow.mockRejectedValue(
      new Error('Only conflicted rows can be resolved (current: failed)'),
    );

    await expect(
      service.resolveRow('import-1', 'client-a', 'owner-1', {
        expectedContentHash: HASH,
        eventId: 'event-9',
        authorizationNote: 'note',
        authorizedBy: 'owner-1',
      }),
    ).rejects.toThrow('Only conflicted rows');
    expect(
      queries.some((entry) =>
        entry.sql.includes('INSERT INTO catalog_import_actions'),
      ),
    ).toBe(false);
  });
});

describe('CatalogImportManagementService.listActions', () => {
  it('reads the audit trail scoped to the owned import', async () => {
    const { service, importsService, query } = createManagement();
    importsService.getImport.mockResolvedValue({ id: 'import-1' });
    query.mockResolvedValue([
      {
        id: 'action-1',
        action: 'pause',
        actor_id: 'owner-1',
        note: null,
        created_at: new Date('2026-01-01T00:00:00Z'),
      },
    ]);

    const actions = await service.listActions('import-1', 'owner-1');

    expect(importsService.getImport).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
    );
    expect(actions).toEqual([
      expect.objectContaining({ id: 'action-1', action: 'pause' }),
    ]);
  });
});
