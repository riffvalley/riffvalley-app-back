import { ConflictException } from '@nestjs/common';
import { AsyncJobTerminalError } from 'src/async-jobs/handlers/async-job-handler';
import { AsyncJobHandlerRegistry } from 'src/async-jobs/registry/async-job-handler-registry.service';
import { CatalogImportExecutionHandler } from '../execution/catalog-import-execution.handler';

function rowSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    id: 'row-1',
    importId: 'import-1',
    clientRowId: 'client-a',
    rowIndex: 0,
    status: 'pending',
    raw: {
      type: 'concert',
      lineup: [{ name: 'Band' }],
      startDate: '2026-06-01',
      city: 'Bilbao',
      venueId: 'venue-1',
    },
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
  };
}

function context(overrides: Record<string, unknown> = {}) {
  return {
    jobId: 'job-1',
    kind: 'catalog-import',
    jobPayload: { importId: 'import-1', ownerId: 'owner-1' },
    itemId: 'item-1',
    inputIndex: 0,
    itemPayload: {
      importId: 'import-1',
      clientRowId: 'client-a',
      ownerId: 'owner-1',
      maxAttempts: 5,
    },
    attemptCount: 1,
    workerId: 'worker-a',
    ...overrides,
  };
}

function createHandler() {
  const importsService = {
    getRow: jest.fn(),
    transitionRow: jest.fn(),
  };
  const receiptsService = { execute: jest.fn() };
  const executionService = {
    ensureRunning: jest.fn(),
    finalizeIfQuiet: jest.fn(),
  };
  const handler = new CatalogImportExecutionHandler(
    new AsyncJobHandlerRegistry(),
    importsService as never,
    receiptsService as never,
    executionService as never,
  );
  return { handler, importsService, receiptsService, executionService };
}

describe('CatalogImportExecutionHandler', () => {
  it('registers itself for the catalog-import kind', () => {
    const { handler } = createHandler();
    const registry = new AsyncJobHandlerRegistry();
    const register = jest.spyOn(registry, 'register');
    const bound = new CatalogImportExecutionHandler(
      registry,
      {} as never,
      {} as never,
      {} as never,
    );

    bound.onModuleInit();

    expect(register).toHaveBeenCalledWith(bound);
    expect(handler.kind).toBe('catalog-import');
  });

  it('replays resolved rows without touching the catalog', async () => {
    const { handler, importsService, receiptsService } = createHandler();
    importsService.getRow.mockResolvedValue(
      rowSnapshot({ status: 'created', eventId: 'event-1' }),
    );

    await handler.handleItem(context());

    expect(receiptsService.execute).not.toHaveBeenCalled();
    expect(importsService.transitionRow).not.toHaveBeenCalled();
  });

  it('rejects resolved rows without an event', async () => {
    const { handler, importsService } = createHandler();
    importsService.getRow.mockResolvedValue(
      rowSnapshot({ status: 'created', eventId: null }),
    );

    await expect(handler.handleItem(context())).rejects.toBeInstanceOf(
      AsyncJobTerminalError,
    );
  });

  it('rejects rows that cannot be executed', async () => {
    const { handler, importsService, receiptsService } = createHandler();
    importsService.getRow.mockResolvedValue(rowSnapshot({ status: 'failed' }));

    await expect(handler.handleItem(context())).rejects.toBeInstanceOf(
      AsyncJobTerminalError,
    );
    expect(receiptsService.execute).not.toHaveBeenCalled();
  });

  it('rejects payloads without an import reference', async () => {
    const { handler, importsService } = createHandler();

    await expect(
      handler.handleItem(context({ itemPayload: { nope: true } })),
    ).rejects.toBeInstanceOf(AsyncJobTerminalError);
    expect(importsService.getRow).not.toHaveBeenCalled();
  });

  it('creates the event and resolves the row on the happy path', async () => {
    const { handler, importsService, receiptsService, executionService } =
      createHandler();
    importsService.getRow
      .mockResolvedValueOnce(rowSnapshot())
      .mockResolvedValueOnce(rowSnapshot({ status: 'processing' }));
    importsService.transitionRow.mockResolvedValue(rowSnapshot());
    receiptsService.execute.mockResolvedValue({
      replayed: false,
      result: { eventId: 'event-1' },
    });

    await handler.handleItem(context());

    expect(receiptsService.execute).toHaveBeenCalledWith(
      {
        editorId: 'owner-1',
        batchId: 'import-1',
        rowId: 'client-a',
        operation: 'create-event',
      },
      expect.objectContaining({ type: 'concert' }),
      expect.any(Function),
    );
    expect(importsService.transitionRow).toHaveBeenCalledWith(
      'import-1',
      'client-a',
      'owner-1',
      'created',
      { eventId: 'event-1' },
    );
    expect(executionService.finalizeIfQuiet).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
    );
  });

  it('marks structurally invalid rows without touching the catalog', async () => {
    const { handler, importsService, receiptsService } = createHandler();
    importsService.getRow.mockResolvedValue(
      rowSnapshot({
        raw: {
          type: 'concert',
          lineup: [],
          startDate: '2026-06-01',
          city: 'Bilbao',
        },
      }),
    );
    importsService.transitionRow.mockResolvedValue(rowSnapshot());

    await expect(handler.handleItem(context())).rejects.toBeInstanceOf(
      AsyncJobTerminalError,
    );
    expect(importsService.transitionRow).toHaveBeenCalledWith(
      'import-1',
      'client-a',
      'owner-1',
      'invalid',
      expect.objectContaining({ reasonCode: 'MISSING_LINEUP' }),
    );
    expect(receiptsService.execute).not.toHaveBeenCalled();
  });

  it('marks rows without a venue as conflicts without retrying', async () => {
    const { handler, importsService, receiptsService } = createHandler();
    importsService.getRow.mockResolvedValue(
      rowSnapshot({
        raw: {
          type: 'concert',
          lineup: [{ name: 'Band' }],
          startDate: '2026-06-01',
          city: 'Bilbao',
        },
      }),
    );
    importsService.transitionRow.mockResolvedValue(rowSnapshot());

    await expect(handler.handleItem(context())).rejects.toBeInstanceOf(
      AsyncJobTerminalError,
    );
    expect(importsService.transitionRow).toHaveBeenCalledWith(
      'import-1',
      'client-a',
      'owner-1',
      'conflict',
      expect.objectContaining({ reasonCode: 'NEEDS_VENUE_RESOLUTION' }),
    );
    expect(receiptsService.execute).not.toHaveBeenCalled();
  });

  it('treats changed content after reservation as a conflict', async () => {
    const { handler, importsService, receiptsService } = createHandler();
    importsService.getRow.mockResolvedValue(
      rowSnapshot({
        raw: {
          type: 'concert',
          lineup: [{ name: 'Band' }],
          startDate: '2026-06-01',
          city: 'Bilbao',
          venueId: 'venue-1',
        },
      }),
    );
    importsService.transitionRow.mockResolvedValue(rowSnapshot());
    receiptsService.execute.mockRejectedValue(
      new ConflictException({
        code: 'IMPORT_OPERATION_ID_REUSED',
        message: 'changed',
      }),
    );

    await expect(handler.handleItem(context())).rejects.toBeInstanceOf(
      AsyncJobTerminalError,
    );
    expect(importsService.transitionRow).toHaveBeenCalledWith(
      'import-1',
      'client-a',
      'owner-1',
      'conflict',
      expect.objectContaining({ reasonCode: 'IMPORT_CONTENT_CHANGED' }),
    );
  });

  it('retries in-progress receipts instead of failing', async () => {
    const { handler, importsService, receiptsService } = createHandler();
    importsService.getRow.mockResolvedValue(
      rowSnapshot({
        raw: {
          type: 'concert',
          lineup: [{ name: 'Band' }],
          startDate: '2026-06-01',
          city: 'Bilbao',
          venueId: 'venue-1',
        },
      }),
    );
    receiptsService.execute.mockRejectedValue(
      new ConflictException({
        code: 'IMPORT_OPERATION_IN_PROGRESS',
        message: 'busy',
      }),
    );

    const error = await handler
      .handleItem(context())
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    expect(error).not.toBeInstanceOf(AsyncJobTerminalError);
    expect(importsService.transitionRow).not.toHaveBeenCalledWith(
      'import-1',
      'client-a',
      'owner-1',
      'failed',
      expect.anything(),
    );
  });

  it('fails the row only when attempts are exhausted', async () => {
    const { handler, importsService, receiptsService } = createHandler();
    importsService.getRow.mockResolvedValue(
      rowSnapshot({
        status: 'processing',
        raw: {
          type: 'concert',
          lineup: [{ name: 'Band' }],
          startDate: '2026-06-01',
          city: 'Bilbao',
          venueId: 'venue-1',
        },
      }),
    );
    receiptsService.execute.mockRejectedValue(new Error('connection reset'));
    importsService.transitionRow.mockResolvedValue(rowSnapshot());

    await expect(
      handler.handleItem(context({ attemptCount: 5 })),
    ).rejects.toBeInstanceOf(AsyncJobTerminalError);
    expect(importsService.transitionRow).toHaveBeenCalledWith(
      'import-1',
      'client-a',
      'owner-1',
      'failed',
      expect.objectContaining({ reasonCode: 'EXECUTION_FAILED' }),
    );
  });

  it('rethrows transient errors without resolving the row', async () => {
    const { handler, importsService, receiptsService } = createHandler();
    importsService.getRow.mockResolvedValue(
      rowSnapshot({
        status: 'processing',
        raw: {
          type: 'concert',
          lineup: [{ name: 'Band' }],
          startDate: '2026-06-01',
          city: 'Bilbao',
          venueId: 'venue-1',
        },
      }),
    );
    receiptsService.execute.mockRejectedValue(new Error('connection reset'));

    await expect(handler.handleItem(context())).rejects.toThrow(
      'connection reset',
    );
    expect(importsService.transitionRow).not.toHaveBeenCalled();
  });
});

describe('CatalogImportExecutionHandler duplicate classification', () => {
  function slotManager(existingLineup: Array<Record<string, unknown>>) {
    const query = jest.fn(async (sql: string) => {
      if (sql.includes('FROM venues')) {
        return [{ id: 'venue-1', locality_id: 'loc-1' }];
      }
      if (sql.includes('pg_advisory_xact_lock')) return [];
      if (sql.includes('FROM events')) return [{ id: 'event-9' }];
      if (sql.includes('FROM event_artists')) return existingLineup;
      if (sql.includes('FROM tours')) return [];
      if (sql.includes('FROM artists')) return [{ id: 'artist-1' }];
      return [];
    });
    return { query, getRepository: jest.fn() };
  }

  async function runSlot(manager: {
    query: jest.Mock;
    getRepository: jest.Mock;
  }) {
    const { handler, importsService, receiptsService } = createHandler();
    importsService.getRow
      .mockResolvedValueOnce(rowSnapshot())
      .mockResolvedValueOnce(rowSnapshot({ status: 'processing' }));
    importsService.transitionRow.mockResolvedValue(rowSnapshot());
    receiptsService.execute.mockImplementation(
      async (
        _identity: unknown,
        _hash: unknown,
        callback: (manager: unknown) => Promise<unknown>,
      ) => ({ replayed: false, result: await callback(manager) }),
    );

    await expect(handler.handleItem(context())).rejects.toBeInstanceOf(
      AsyncJobTerminalError,
    );
    return importsService.transitionRow.mock.calls;
  }

  it('marks identical lineups as DUPLICATE_CONCERT', async () => {
    const calls = await runSlot(
      slotManager([{ artist_id: null, name: 'Band' }]),
    );

    expect(calls).toContainEqual([
      'import-1',
      'client-a',
      'owner-1',
      'conflict',
      expect.objectContaining({ reasonCode: 'DUPLICATE_CONCERT' }),
    ]);
  });

  it('keeps different lineups as VENUE_DATE_CONFLICT', async () => {
    const calls = await runSlot(
      slotManager([{ artist_id: null, name: 'Other Band' }]),
    );

    expect(calls).toContainEqual([
      'import-1',
      'client-a',
      'owner-1',
      'conflict',
      expect.objectContaining({ reasonCode: 'VENUE_DATE_CONFLICT' }),
    ]);
  });
});

describe('CatalogImportExecutionHandler provenance', () => {
  const provenanceRaw = (provenance: Record<string, unknown>) => ({
    ...rowSnapshot().raw,
    provenance,
  });

  function provenanceManager(options: {
    linked?: Array<{ event_id: string }>;
    slot?: Array<Record<string, unknown>>;
    slotHit?: Array<{ id: string }>;
    lineup?: Array<Record<string, unknown>>;
    attach?: Array<{ event_id: string }>;
    venue?: { id: string; locality_id: string | null };
  }) {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const query = jest.fn(async (sql: string, params: unknown[]) => {
      queries.push({ sql, params: params ?? [] });
      if (sql.includes('FROM event_sources')) return options.linked ?? [];
      if (sql.includes('SELECT venue_id, start_date'))
        return options.slot ?? [];
      if (sql.includes('FROM events')) return options.slotHit ?? [];
      if (sql.includes('FROM venues')) {
        return [options.venue ?? { id: 'venue-1', locality_id: 'loc-1' }];
      }
      if (sql.includes('pg_advisory_xact_lock')) return [];
      if (sql.includes('INSERT INTO event_sources'))
        return options.attach ?? [{ event_id: 'event-new' }];
      if (sql.includes('FROM event_artists')) return options.lineup ?? [];
      if (sql.includes('FROM tours')) return [];
      if (sql.includes('FROM artists')) return [];
      return [];
    });
    const save = jest.fn(async (value: unknown) => value);
    const getRepository = jest.fn(() => ({
      create: jest.fn((value: unknown) => ({
        ...(value as Record<string, unknown>),
        id: 'event-new',
      })),
      save,
      findOneBy: jest.fn(),
    }));
    return { query, queries, save, getRepository };
  }

  async function runProvenanceRow(
    raw: Record<string, unknown>,
    manager: { query: jest.Mock; getRepository: jest.Mock },
  ) {
    const { handler, importsService, receiptsService } = createHandler();
    importsService.getRow
      .mockResolvedValueOnce(rowSnapshot({ raw }))
      .mockResolvedValueOnce(rowSnapshot({ raw, status: 'processing' }));
    importsService.transitionRow.mockResolvedValue(rowSnapshot());
    receiptsService.execute.mockImplementation(
      async (
        _identity: unknown,
        _hash: unknown,
        callback: (manager: unknown) => Promise<unknown>,
      ) => ({ replayed: false, result: await callback(manager) }),
    );
    const outcome = await handler.handleItem(context()).then(
      () => 'ok',
      (error: unknown) => error,
    );
    return { outcome, calls: importsService.transitionRow.mock.calls };
  }

  function lastOutcomeCall(
    calls: unknown[][],
  ): [string, string, string, string, Record<string, unknown>] {
    const call = calls[calls.length - 1];
    if (!call) throw new Error('Expected a row transition');
    return call as [string, string, string, string, Record<string, unknown>];
  }

  const identity = {
    source: 'TicketMaster ',
    url: 'https://example.test/e/1',
    externalId: ' ext-1 ',
  };

  it('registers provenance when creating an event', async () => {
    const manager = provenanceManager({});
    const { outcome, calls } = await runProvenanceRow(
      provenanceRaw(identity),
      manager,
    );

    expect(outcome).toBe('ok');
    const insert = manager.queries.find((entry) =>
      entry.sql.includes('INSERT INTO event_sources'),
    );
    expect(insert?.params).toEqual(
      expect.arrayContaining([
        expect.any(String),
        'event-new',
        'ticketmaster',
        'ext-1',
        'https://example.test/e/1',
        JSON.stringify({ importId: 'import-1', clientRowId: 'client-a' }),
      ]),
    );
    const [, , , to] = lastOutcomeCall(calls);
    expect(to).toBe('created');
  });

  it('ignores provenance without an external id', async () => {
    const manager = provenanceManager({});
    const { outcome } = await runProvenanceRow(
      provenanceRaw({ source: 'api' }),
      manager,
    );

    expect(outcome).toBe('ok');
    expect(
      manager.queries.some((entry) =>
        entry.sql.includes('INSERT INTO event_sources'),
      ),
    ).toBe(false);
  });

  it('recognizes a known identity without changes', async () => {
    const manager = provenanceManager({
      linked: [{ event_id: 'event-9' }],
      slot: [
        {
          venue_id: 'venue-1',
          start_date: '2026-06-01',
          type: 'concert',
          name: null,
        },
      ],
    });
    const { outcome, calls } = await runProvenanceRow(
      provenanceRaw(identity),
      manager,
    );

    expect(outcome).toBe('ok');
    expect(manager.save).not.toHaveBeenCalled();
    const update = manager.queries.find((entry) =>
      entry.sql.includes('UPDATE event_sources'),
    );
    expect(update?.params).toEqual(
      expect.arrayContaining(['ticketmaster', 'ext-1']),
    );
    const [, , , to, options] = lastOutcomeCall(calls);
    expect(to).toBe('unchanged');
    expect(options).toMatchObject({ eventId: 'event-9' });
  });

  it('conflicts when an identity points to another event', async () => {
    const manager = provenanceManager({
      linked: [{ event_id: 'event-9' }],
      slot: [
        {
          venue_id: 'venue-2',
          start_date: '2026-06-01',
          type: 'concert',
          name: null,
        },
      ],
    });
    const { outcome, calls } = await runProvenanceRow(
      provenanceRaw(identity),
      manager,
    );

    expect(outcome).toBeInstanceOf(AsyncJobTerminalError);
    expect(manager.save).not.toHaveBeenCalled();
    const [, , , to, options] = lastOutcomeCall(calls);
    expect(to).toBe('conflict');
    expect(options).toMatchObject({
      reasonCode: 'EXTERNAL_IDENTITY_CONFLICT',
      details: { existingEventId: 'event-9', source: 'ticketmaster' },
      eventId: 'event-9',
    });
  });

  it('attaches a new identity on an exact duplicate', async () => {
    const manager = provenanceManager({
      slotHit: [{ id: 'event-9' }],
      lineup: [{ artist_id: null, name: 'Band' }],
      attach: [{ event_id: 'event-9' }],
    });
    const { outcome, calls } = await runProvenanceRow(
      provenanceRaw(identity),
      manager,
    );

    expect(outcome).toBe('ok');
    const [, , , to, options] = lastOutcomeCall(calls);
    expect(to).toBe('unchanged');
    expect(options).toMatchObject({ eventId: 'event-9' });
  });

  it('keeps venue-date conflicts without attaching identities', async () => {
    const manager = provenanceManager({
      slotHit: [{ id: 'event-9' }],
      lineup: [{ artist_id: null, name: 'Other Band' }],
    });
    const { outcome, calls } = await runProvenanceRow(
      provenanceRaw(identity),
      manager,
    );

    expect(outcome).toBeInstanceOf(AsyncJobTerminalError);
    expect(
      manager.queries.some((entry) =>
        entry.sql.includes('INSERT INTO event_sources'),
      ),
    ).toBe(false);
    const [, , , to, options] = lastOutcomeCall(calls);
    expect(to).toBe('conflict');
    expect(options).toMatchObject({ reasonCode: 'VENUE_DATE_CONFLICT' });
  });

  it('conflicts when the attach loses a race to another event', async () => {
    const manager = provenanceManager({ attach: [] });
    const findLinked = manager.query;
    findLinked.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM event_sources')) {
        return [{ event_id: 'event-other' }];
      }
      if (sql.includes('INSERT INTO event_sources')) return [];
      if (sql.includes('FROM venues')) {
        return [{ id: 'venue-1', locality_id: 'loc-1' }];
      }
      if (sql.includes('pg_advisory_xact_lock')) return [];
      return [];
    });
    const { outcome, calls } = await runProvenanceRow(
      provenanceRaw(identity),
      manager,
    );

    expect(outcome).toBeInstanceOf(AsyncJobTerminalError);
    const [, , , to, options] = lastOutcomeCall(calls);
    expect(to).toBe('conflict');
    expect(options).toMatchObject({
      reasonCode: 'EXTERNAL_IDENTITY_CONFLICT',
      details: { existingEventId: 'event-other' },
    });
  });

  it('rejects malformed provenance', async () => {
    const manager = provenanceManager({});
    const { outcome, calls } = await runProvenanceRow(
      { ...rowSnapshot().raw, provenance: 'nope' },
      manager,
    );

    expect(outcome).toBeInstanceOf(AsyncJobTerminalError);
    const [, , , to, options] = lastOutcomeCall(calls);
    expect(to).toBe('invalid');
    expect(options).toMatchObject({ reasonCode: 'PROVENANCE_INVALID' });
  });
});

describe('CatalogImportExecutionHandler discarded rows', () => {
  it('skips discarded rows without touching receipts', async () => {
    const { handler, importsService, receiptsService } = createHandler();
    importsService.getRow.mockResolvedValue(
      rowSnapshot({ status: 'discarded' }),
    );

    await handler.handleItem(context());

    expect(receiptsService.execute).not.toHaveBeenCalled();
    expect(importsService.transitionRow).not.toHaveBeenCalled();
  });

  it('completes the item quietly when a row is discarded mid-flight', async () => {
    const { handler, importsService, receiptsService } = createHandler();
    importsService.getRow
      .mockResolvedValueOnce(rowSnapshot())
      .mockResolvedValue(rowSnapshot({ status: 'discarded' }));
    importsService.transitionRow.mockResolvedValue(rowSnapshot());
    receiptsService.execute.mockResolvedValue({
      replayed: false,
      result: { eventId: 'event-1' },
    });

    await handler.handleItem(context());

    expect(importsService.transitionRow).toHaveBeenCalledTimes(1);
    expect(importsService.transitionRow).toHaveBeenCalledWith(
      'import-1',
      'client-a',
      'owner-1',
      'processing',
    );
  });
});
