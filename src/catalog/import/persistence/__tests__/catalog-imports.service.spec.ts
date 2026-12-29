import {
  CatalogImportNotFoundError,
  CatalogImportRowConflictError,
  CatalogImportTransitionError,
  CatalogImportsService,
} from '../catalog-imports.service';
import { hashImportPayload } from '../helpers/canonical-json';

function createService(query: jest.Mock) {
  const dataSource = {
    query,
    transaction: (callback: (manager: { query: jest.Mock }) => unknown) =>
      callback({ query }),
  } as never;
  return new CatalogImportsService(dataSource);
}

function importRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'import-1',
    owner_id: 'owner-1',
    source: 'manual',
    title: null,
    status: 'draft',
    config: {},
    metadata: {},
    async_job_id: null,
    total_rows: 1,
    pending_rows: 1,
    processing_rows: 0,
    created_rows: 0,
    unchanged_rows: 0,
    updated_rows: 0,
    conflict_rows: 0,
    invalid_rows: 0,
    failed_rows: 0,
    processed_rows: 0,
    version: 2,
    last_error: null,
    created_at: new Date(),
    updated_at: new Date(),
    validated_at: null,
    started_at: null,
    finished_at: null,
    ...overrides,
  };
}

describe('CatalogImportsService ownership', () => {
  it('scopes reads to the owner', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const service = createService(query);

    await expect(
      service.getImport('import-1', 'owner-1'),
    ).rejects.toBeInstanceOf(CatalogImportNotFoundError);
    expect(query.mock.calls[0]?.[1]).toEqual(['import-1', 'owner-1']);
  });

  it('computes progress from stored counters', async () => {
    const query = jest
      .fn()
      .mockResolvedValue([
        importRow({ total_rows: 4, processed_rows: 3, created_rows: 3 }),
      ]);
    const service = createService(query);

    const snapshot = await service.getImport('import-1', 'owner-1');

    expect(snapshot.progress).toMatchObject({ total: 4, processed: 3 });
    expect(snapshot.progress.progressPct).toBe(75);
  });
});

describe('CatalogImportsService.addRows', () => {
  it('registers rows with content hashes and bumps counters', async () => {
    const query = jest.fn();
    query.mockResolvedValueOnce([importRow({ status: 'draft' })]);
    query.mockResolvedValueOnce([{ id: 'row-a' }]);
    query.mockResolvedValueOnce([{ id: 'row-b' }]);
    query.mockResolvedValueOnce([]);
    const service = createService(query);

    const result = await service.addRows('import-1', 'owner-1', [
      { clientRowId: 'client-a', raw: { title: 'A' } },
      { clientRowId: 'client-b', raw: { title: 'B' } },
    ]);

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      clientRowId: 'client-a',
      replayed: false,
    });
    const insertCall = query.mock.calls[1];
    expect(insertCall?.[0]).toContain(
      'ON CONFLICT (import_id, client_row_id) DO NOTHING',
    );
    expect(insertCall?.[1]?.[6]).toMatch(/^[a-f0-9]{64}$/);
    const counterCall = query.mock.calls[query.mock.calls.length - 1];
    expect(counterCall?.[0]).toContain('total_rows = total_rows + $2');
    expect(counterCall?.[1]).toEqual(['import-1', 2]);
  });

  it('replays duplicate client rows without moving counters', async () => {
    const query = jest.fn();
    query.mockResolvedValueOnce([importRow({ status: 'draft' })]);
    query.mockResolvedValueOnce([]);
    query.mockResolvedValueOnce([
      { id: 'row-a', content_hash: hashImportPayload({ title: 'A' }, null) },
    ]);
    const service = createService(query);

    const result = await service.addRows('import-1', 'owner-1', [
      { clientRowId: 'client-a', raw: { title: 'A' } },
    ]);

    expect(result).toEqual([
      { clientRowId: 'client-a', id: 'row-a', replayed: true },
    ]);
    expect(query).toHaveBeenCalledTimes(3);
  });

  it('rejects a reused row identifier with different content', async () => {
    const query = jest.fn();
    query.mockResolvedValueOnce([importRow({ status: 'draft' })]);
    query.mockResolvedValueOnce([]);
    query.mockResolvedValueOnce([
      { id: 'row-a', content_hash: 'b'.repeat(64) },
    ]);
    const service = createService(query);

    await expect(
      service.addRows('import-1', 'owner-1', [
        { clientRowId: 'client-a', raw: { title: 'B' } },
      ]),
    ).rejects.toBeInstanceOf(CatalogImportRowConflictError);
  });

  it('refuses rows outside draft', async () => {
    const query = jest.fn();
    query.mockResolvedValueOnce([importRow({ status: 'ready' })]);
    const service = createService(query);

    await expect(
      service.addRows('import-1', 'owner-1', [
        { clientRowId: 'client-a', raw: {} },
      ]),
    ).rejects.toBeInstanceOf(CatalogImportTransitionError);
  });
});

function pendingRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'row-1',
    import_id: 'import-1',
    import_status: 'draft',
    client_row_id: 'client-a',
    row_index: 0,
    status: 'pending',
    raw: { title: 'A' },
    normalized: null,
    content_hash: hashImportPayload({ title: 'A' }, null),
    provenance: null,
    reason_code: null,
    message: null,
    details: null,
    attempt_count: 0,
    last_attempt_at: null,
    event_id: null,
    async_job_item_id: null,
    authorized_by: null,
    authorized_at: null,
    authorization_note: null,
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  };
}

describe('CatalogImportsService.editRow', () => {
  it('edits pending rows in draft imports and recalculates the hash', async () => {
    const query = jest.fn();
    query.mockResolvedValueOnce([importRow({ status: 'draft' })]);
    query.mockResolvedValueOnce([pendingRow()]);
    const edited = pendingRow({
      raw: { title: 'B' },
      content_hash: hashImportPayload({ title: 'B' }, null),
    });
    query.mockResolvedValueOnce([[edited], 1]);
    query.mockResolvedValueOnce([]);
    const service = createService(query);

    const snapshot = await service.editRow('import-1', 'client-a', 'owner-1', {
      raw: { title: 'B' },
    });

    expect(snapshot.raw).toEqual({ title: 'B' });
    expect(snapshot.contentHash).toBe(hashImportPayload({ title: 'B' }, null));
  });

  it('refuses editions outside draft imports or non-pending rows', async () => {
    const readyQuery = jest.fn();
    readyQuery.mockResolvedValueOnce([importRow({ status: 'ready' })]);
    const readyService = createService(readyQuery);
    await expect(
      readyService.editRow('import-1', 'client-a', 'owner-1', {
        raw: { title: 'B' },
      }),
    ).rejects.toThrow('draft import');

    const processedQuery = jest.fn();
    processedQuery.mockResolvedValueOnce([importRow({ status: 'draft' })]);
    processedQuery.mockResolvedValueOnce([pendingRow({ status: 'created' })]);
    const processedService = createService(processedQuery);
    await expect(
      processedService.editRow('import-1', 'client-a', 'owner-1', {
        raw: { title: 'B' },
      }),
    ).rejects.toThrow('pending rows');
  });

  it('requires at least one field without touching the database', async () => {
    const query = jest.fn();
    const service = createService(query);

    await expect(
      service.editRow('import-1', 'client-a', 'owner-1', {}),
    ).rejects.toThrow('at least one field');
    expect(query).not.toHaveBeenCalled();
  });
});

describe('CatalogImportsService.linkExecution', () => {
  it('rejects linking a second, different execution', async () => {
    const query = jest.fn();
    query.mockResolvedValueOnce([
      importRow({ status: 'ready', async_job_id: 'job-1' }),
    ]);
    const service = createService(query);

    await expect(
      service.linkExecution('import-1', 'owner-1', 'job-2'),
    ).rejects.toThrow('different execution');
  });

  it('replays the same execution link idempotently', async () => {
    const query = jest.fn();
    query.mockResolvedValueOnce([
      importRow({ status: 'ready', async_job_id: 'job-1' }),
    ]);
    query.mockResolvedValueOnce([[importRow({ status: 'ready' })], 1]);
    const service = createService(query);

    const snapshot = await service.linkExecution(
      'import-1',
      'owner-1',
      'job-1',
    );

    expect(snapshot.status).toBe('ready');
  });
});

describe('CatalogImportsService transitions', () => {
  it('rejects skipped states and version conflicts', async () => {
    const query = jest.fn();
    query.mockResolvedValue([importRow({ status: 'draft', version: 2 })]);
    const service = createService(query);

    await expect(
      service.transitionImport('import-1', 'owner-1', 'ready'),
    ).rejects.toBeInstanceOf(CatalogImportTransitionError);
    await expect(
      service.transitionImport('import-1', 'owner-1', 'validating', {
        expectedVersion: 3,
      }),
    ).rejects.toThrow('version conflict');
  });

  it('requires event ids for created rows and reason codes for conflicts', async () => {
    const query = jest.fn();
    query.mockResolvedValue([
      {
        id: 'row-1',
        import_id: 'import-1',
        import_status: 'running',
        client_row_id: 'client-a',
        row_index: 0,
        status: 'processing',
        raw: {},
        normalized: null,
        content_hash: 'a'.repeat(64),
        provenance: null,
        reason_code: null,
        message: null,
        details: null,
        attempt_count: 1,
        last_attempt_at: null,
        event_id: null,
        async_job_item_id: null,
        authorized_by: null,
        authorized_at: null,
        authorization_note: null,
        created_at: new Date(),
        updated_at: new Date(),
      },
    ]);
    const service = createService(query);

    await expect(
      service.transitionRow('import-1', 'client-a', 'owner-1', 'created'),
    ).rejects.toThrow('requires the resulting event id');
    await expect(
      service.transitionRow('import-1', 'client-a', 'owner-1', 'conflict'),
    ).rejects.toThrow('requires a reason code');
  });

  it('forbids direct transitions to updated', async () => {
    const query = jest.fn();
    const service = createService(query);

    await expect(
      service.transitionRow('import-1', 'client-a', 'owner-1', 'updated'),
    ).rejects.toThrow('explicitly authorized update');
    expect(query).not.toHaveBeenCalled();
  });

  it('unwraps TypeORM update tuples on row transitions', async () => {
    const query = jest.fn();
    query.mockResolvedValueOnce([
      pendingRow({ status: 'processing', import_status: 'running' }),
    ]);
    query.mockResolvedValueOnce([
      [
        pendingRow({
          status: 'created',
          event_id: 'event-1',
          import_status: 'running',
        }),
      ],
      1,
    ]);
    query.mockResolvedValueOnce([]);
    const service = createService(query);

    const snapshot = await service.transitionRow(
      'import-1',
      'client-a',
      'owner-1',
      'created',
      { eventId: 'event-1' },
    );

    expect(snapshot.status).toBe('created');
    expect(snapshot.eventId).toBe('event-1');
  });

  it('unwraps TypeORM update tuples on import transitions', async () => {
    const query = jest.fn();
    query.mockResolvedValueOnce([importRow({ status: 'draft' })]);
    query.mockResolvedValueOnce([[importRow({ status: 'validating' })], 1]);
    const service = createService(query);

    const snapshot = await service.transitionImport(
      'import-1',
      'owner-1',
      'validating',
    );

    expect(snapshot.status).toBe('validating');
  });

  it('requires an authorization note for explicit updates', async () => {
    const query = jest.fn();
    const service = createService(query);

    await expect(
      service.applyAuthorizedUpdate('import-1', 'client-a', 'owner-1', {
        eventId: 'event-1',
        authorizedBy: 'owner-1',
        authorizationNote: '   ',
      }),
    ).rejects.toThrow('authorization note');
    expect(query).not.toHaveBeenCalled();
  });
});

describe('CatalogImportsService advanced management', () => {
  function importDbRow(overrides: Record<string, unknown> = {}) {
    return {
      id: 'import-1',
      owner_id: 'owner-1',
      source: 'api',
      title: null,
      status: 'ready',
      config: {},
      metadata: {},
      async_job_id: null,
      version: 1,
      last_error: null,
      created_at: new Date(),
      updated_at: new Date(),
      validated_at: null,
      started_at: null,
      finished_at: null,
      total_rows: 0,
      pending_rows: 0,
      processing_rows: 0,
      created_rows: 0,
      unchanged_rows: 0,
      updated_rows: 0,
      conflict_rows: 0,
      invalid_rows: 0,
      failed_rows: 0,
      discarded_rows: 0,
      processed_rows: 0,
      retry_count: 0,
      ...overrides,
    };
  }

  it('increments the retry round under the import lock', async () => {
    const query = jest.fn(async (sql: string) => {
      if (sql.includes('FOR UPDATE')) {
        return [importDbRow({ status: 'failed' })];
      }
      if (sql.includes('retry_count = retry_count + 1')) {
        return [[{ retry_count: 3 }], 1];
      }
      return [];
    });
    const service = createService(query);

    await expect(
      service.prepareRetryRound('import-1', 'owner-1'),
    ).resolves.toBe(3);
  });

  it('relinks executions only when explicitly allowed', async () => {
    const query = jest.fn(async (sql: string) => {
      if (sql.includes('FOR UPDATE')) {
        return [importDbRow({ status: 'queued', async_job_id: 'job-old' })];
      }
      return [[importDbRow({ status: 'queued', async_job_id: 'job-new' })], 1];
    });
    const service = createService(query);

    await expect(
      service.linkExecution('import-1', 'owner-1', 'job-new'),
    ).rejects.toMatchObject({ name: 'CatalogImportTransitionError' });
    const linked = await service.linkExecution(
      'import-1',
      'owner-1',
      'job-new',
      {
        allowRelink: true,
      },
    );
    expect(linked.asyncJobId).toBe('job-new');
  });
});
