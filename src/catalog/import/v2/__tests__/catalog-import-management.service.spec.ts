import { CatalogImportManagementService } from '../management/catalog-import-management.service';
import { CatalogImportsService } from '../../persistence/catalog-imports.service';

const HASH = 'a'.repeat(64);
const OTHER_HASH = 'b'.repeat(64);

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
  };
  const service = new CatalogImportManagementService(
    dataSource as never,
    importsService as never as CatalogImportsService,
  );
  return { service, query, queries, importsService };
}

describe('CatalogImportManagementService.discardRow', () => {
  it('discards a conflicted row with an audit note', async () => {
    const { service, importsService, queries } = createManagement();
    importsService.getRow.mockResolvedValue(rowSnapshot());
    importsService.transitionRow.mockResolvedValue(
      rowSnapshot({ status: 'discarded' }),
    );

    const result = await service.discardRow('import-1', 'client-a', 'owner-1', {
      expectedContentHash: HASH,
      note: 'Not our venue',
      authorizedBy: 'owner-1',
    });

    expect(importsService.transitionRow).toHaveBeenCalledWith(
      'import-1',
      'client-a',
      'owner-1',
      'discarded',
      expect.objectContaining({
        reasonCode: 'DISCARDED_BY_OPERATOR',
        authorizedBy: 'owner-1',
      }),
    );
    expect(
      queries.some((entry) =>
        entry.sql.includes('INSERT INTO catalog_import_actions'),
      ),
    ).toBe(true);
    expect(result).toMatchObject({
      clientRowId: 'client-a',
      status: 'discarded',
    });
  });

  it('refuses to discard resolved rows', async () => {
    const { service, importsService } = createManagement();
    importsService.getRow.mockResolvedValue(rowSnapshot({ status: 'created' }));

    await expect(
      service.discardRow('import-1', 'client-a', 'owner-1', {
        expectedContentHash: HASH,
        authorizedBy: 'owner-1',
      }),
    ).rejects.toMatchObject({ name: 'CatalogImportTransitionError' });
    expect(importsService.transitionRow).not.toHaveBeenCalled();
  });

  it('rejects decisions on stale content', async () => {
    const { service, importsService } = createManagement();
    importsService.getRow.mockResolvedValue(rowSnapshot());

    await expect(
      service.discardRow('import-1', 'client-a', 'owner-1', {
        expectedContentHash: OTHER_HASH,
        authorizedBy: 'owner-1',
      }),
    ).rejects.toThrow('changed since the conflict was presented');
  });
});

describe('CatalogImportManagementService.resolveRow', () => {
  it('associates a conflicted row with an existing event', async () => {
    const { service, importsService, query } = createManagement();
    importsService.getRow.mockResolvedValue(rowSnapshot());
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM events')) return [{ id: 'event-9' }];
      if (sql.includes('FROM event_sources')) return [];
      if (sql.includes('INSERT INTO event_sources')) {
        return [{ event_id: 'event-9' }];
      }
      return [];
    });
    importsService.transitionRow.mockResolvedValue(
      rowSnapshot({ status: 'unchanged' }),
    );

    const result = await service.resolveRow('import-1', 'client-a', 'owner-1', {
      expectedContentHash: HASH,
      eventId: 'event-9',
      authorizationNote: 'Confirmed same concert',
      authorizedBy: 'owner-1',
    });

    expect(importsService.transitionRow).toHaveBeenCalledWith(
      'import-1',
      'client-a',
      'owner-1',
      'unchanged',
      expect.objectContaining({
        eventId: 'event-9',
        authorizedBy: 'owner-1',
      }),
    );
    expect(result).toMatchObject({
      clientRowId: 'client-a',
      status: 'unchanged',
      eventId: 'event-9',
    });
  });

  it('attaches a new external identity when resolving', async () => {
    const { service, importsService, query } = createManagement();
    importsService.getRow.mockResolvedValue(
      rowSnapshot({
        provenance: { source: 'TicketMaster', url: null, externalId: 'tm-1' },
      }),
    );
    const inserts: unknown[][] = [];
    query.mockImplementation(async (sql: string, params: unknown[]) => {
      if (sql.includes('FROM events')) return [{ id: 'event-9' }];
      if (sql.includes('FROM event_sources')) return [];
      if (sql.includes('INSERT INTO event_sources')) {
        inserts.push(params ?? []);
        return [{ event_id: 'event-9' }];
      }
      return [];
    });
    importsService.transitionRow.mockResolvedValue(
      rowSnapshot({ status: 'unchanged' }),
    );

    await service.resolveRow('import-1', 'client-a', 'owner-1', {
      expectedContentHash: HASH,
      eventId: 'event-9',
      authorizationNote: 'Confirmed same concert',
      authorizedBy: 'owner-1',
    });

    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toEqual(
      expect.arrayContaining(['event-9', 'ticketmaster', 'tm-1']),
    );
  });

  it('refuses to move an identity linked elsewhere', async () => {
    const { service, importsService, query } = createManagement();
    importsService.getRow.mockResolvedValue(
      rowSnapshot({
        provenance: { source: 'TicketMaster', url: null, externalId: 'tm-1' },
      }),
    );
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM events')) return [{ id: 'event-9' }];
      if (sql.includes('FROM event_sources')) {
        return [{ event_id: 'event-other' }];
      }
      return [];
    });

    await expect(
      service.resolveRow('import-1', 'client-a', 'owner-1', {
        expectedContentHash: HASH,
        eventId: 'event-9',
        authorizationNote: 'Confirmed same concert',
        authorizedBy: 'owner-1',
      }),
    ).rejects.toThrow('already linked to a different event');
    expect(importsService.transitionRow).not.toHaveBeenCalled();
  });

  it('requires conflicts, matching content, notes and live events', async () => {
    const { service, importsService } = createManagement();

    importsService.getRow.mockResolvedValue(rowSnapshot({ status: 'failed' }));
    await expect(
      service.resolveRow('import-1', 'client-a', 'owner-1', {
        expectedContentHash: HASH,
        eventId: 'event-9',
        authorizationNote: 'note',
        authorizedBy: 'owner-1',
      }),
    ).rejects.toThrow('Only conflicted rows');

    importsService.getRow.mockResolvedValue(rowSnapshot());
    await expect(
      service.resolveRow('import-1', 'client-a', 'owner-1', {
        expectedContentHash: OTHER_HASH,
        eventId: 'event-9',
        authorizationNote: 'note',
        authorizedBy: 'owner-1',
      }),
    ).rejects.toThrow('changed since the conflict was presented');

    await expect(
      service.resolveRow('import-1', 'client-a', 'owner-1', {
        expectedContentHash: HASH,
        eventId: 'event-9',
        authorizationNote: '   ',
        authorizedBy: 'owner-1',
      }),
    ).rejects.toThrow('authorization note');

    importsService.getRow.mockResolvedValue(rowSnapshot());
    await expect(
      service.resolveRow('import-1', 'client-a', 'owner-1', {
        expectedContentHash: HASH,
        eventId: 'event-missing',
        authorizationNote: 'note',
        authorizedBy: 'owner-1',
      }),
    ).rejects.toThrow('no longer exists');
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
