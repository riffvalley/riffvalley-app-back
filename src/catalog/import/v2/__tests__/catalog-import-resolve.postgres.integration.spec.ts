import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { CreateAsyncJobs1798200000000 } from '../../../../migrations/1798200000000-CreateAsyncJobs';
import { CreateCatalogImports1798300000000 } from '../../../../migrations/1798300000000-CreateCatalogImports';
import { CreateEventSources1798500000000 } from '../../../../migrations/1798500000000-CreateEventSources';
import { CatalogImportAdvancedManagement1798600000000 } from '../../../../migrations/1798600000000-CatalogImportAdvancedManagement';
import {
  CatalogImportNotFoundError,
  CatalogImportsService,
  CatalogImportTransitionError,
} from '../../persistence/catalog-imports.service';
import { CatalogImportManagementService } from '../management/catalog-import-management.service';

const enabled = process.env.CATALOG_IMPORT_PG_INTEGRATION === '1';
const integrationSuite = enabled ? describe : describe.skip;

function assertIsolatedTarget(): void {
  const host = process.env.DB_HOST;
  const database = process.env.DB_NAME;
  if (
    process.env.STAGE === 'prod' ||
    !['127.0.0.1', 'localhost', '::1'].includes(host ?? '') ||
    !database?.startsWith('i1_11b_') ||
    !process.env.DB_USERNAME ||
    !process.env.DB_PASSWORD
  ) {
    throw new Error(
      'Catalog import resolve PostgreSQL integration requires loopback PostgreSQL and a DB_NAME starting with i1_11b_.',
    );
  }
}

type ConflictedRow = {
  importId: string;
  clientRowId: string;
  contentHash: string;
};

integrationSuite('Catalog import conflict resolution PostgreSQL', () => {
  let adminDataSource: DataSource;
  let dataSource: DataSource;
  let peerDataSource: DataSource;
  let schemaName: string;
  const ownerId = randomUUID();
  const foreignOwnerId = randomUUID();

  let importsService: CatalogImportsService;
  let managementService: CatalogImportManagementService;

  async function countTable(table: string, where = ''): Promise<number> {
    const rows = (await dataSource.query(
      `SELECT COUNT(*)::integer AS count FROM ${table}${where ? ` WHERE ${where}` : ''}`,
    )) as Array<{ count: number }>;
    return rows[0]?.count ?? 0;
  }

  async function createEvent(name: string): Promise<string> {
    const venueId = randomUUID();
    const eventId = randomUUID();
    await dataSource.query(
      `INSERT INTO venues (id, locality_id) VALUES ('${venueId}', '${randomUUID()}')`,
    );
    await dataSource.query(
      `INSERT INTO events (id, type, name, start_date, venue_id)
       VALUES ('${eventId}', 'concert', '${name}', '2026-06-01', '${venueId}')`,
    );
    return eventId;
  }

  async function createConflictedRow(
    provenance: Record<string, unknown> | null = null,
  ): Promise<ConflictedRow> {
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const clientRowId = randomUUID();
    await importsService.addRows(created.id, ownerId, [
      {
        clientRowId,
        raw: {
          type: 'concert',
          lineup: [{ name: 'Band' }],
          startDate: '2026-06-01',
          city: 'Bilbao',
        },
        provenance,
      },
    ]);
    await importsService.transitionRow(
      created.id,
      clientRowId,
      ownerId,
      'processing',
    );
    await importsService.transitionRow(
      created.id,
      clientRowId,
      ownerId,
      'conflict',
      {
        reasonCode: 'VENUE_DATE_CONFLICT',
        message: 'A different event already exists',
      },
    );
    const row = await importsService.getRow(created.id, clientRowId, ownerId);
    return { importId: created.id, clientRowId, contentHash: row.contentHash };
  }

  async function captureRejection(attempt: Promise<unknown>): Promise<unknown> {
    try {
      await attempt;
    } catch (error: unknown) {
      return error;
    }
    throw new Error('Expected the resolution to be rejected');
  }

  beforeAll(async () => {
    assertIsolatedTarget();
    schemaName = `i1_11b_resolve_${randomUUID().replaceAll('-', '')}`;
    const connectionOptions = {
      type: 'postgres' as const,
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT),
      database: process.env.DB_NAME,
      username: process.env.DB_USERNAME,
      password: process.env.DB_PASSWORD,
      synchronize: false,
      migrationsRun: false,
    };
    adminDataSource = new DataSource(connectionOptions);
    await adminDataSource.initialize();
    await adminDataSource.query(`CREATE SCHEMA "${schemaName}"`);

    const schemaOptions = {
      ...connectionOptions,
      schema: schemaName,
      extra: { max: 8, options: `-c search_path=${schemaName},public` },
    };
    dataSource = new DataSource(schemaOptions);
    peerDataSource = new DataSource({
      ...schemaOptions,
      extra: { max: 2, options: `-c search_path=${schemaName},public` },
    });
    await dataSource.initialize();
    await peerDataSource.initialize();
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query(`CREATE TABLE users (id uuid PRIMARY KEY)`);
      await runner.query(
        `CREATE TABLE venues (id uuid PRIMARY KEY, locality_id uuid)`,
      );
      await runner.query(
        `CREATE TABLE events (
           id uuid PRIMARY KEY,
           type text NOT NULL,
           name varchar(240),
           start_date date NOT NULL,
           end_date date,
           venue_id uuid NOT NULL REFERENCES venues(id),
           tour_id uuid,
           price text,
           other_info text,
           created_at timestamptz NOT NULL DEFAULT now(),
           updated_at timestamptz NOT NULL DEFAULT now()
         )`,
      );
      await runner.query(
        `INSERT INTO users (id) VALUES ('${ownerId}'), ('${foreignOwnerId}')`,
      );
      await new CreateAsyncJobs1798200000000().up(runner);
      await new CreateCatalogImports1798300000000().up(runner);
      await new CreateEventSources1798500000000().up(runner);
      await new CatalogImportAdvancedManagement1798600000000().up(runner);
      await runner.commitTransaction();
    } catch (error) {
      await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }

    importsService = new CatalogImportsService(dataSource);
    managementService = new CatalogImportManagementService(
      dataSource,
      importsService,
    );
  });

  afterAll(async () => {
    await peerDataSource?.destroy();
    await dataSource?.destroy();
    if (adminDataSource?.isInitialized) {
      await adminDataSource.query(
        `DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`,
      );
      await adminDataSource.destroy();
    }
  });

  it('resolves a conflicted row into updated with consistent counters', async () => {
    const { importId, clientRowId, contentHash } = await createConflictedRow();
    const eventId = await createEvent('Same Night');
    const eventsBefore = await countTable('events');

    const resolved = await managementService.resolveRow(
      importId,
      clientRowId,
      ownerId,
      {
        expectedContentHash: contentHash,
        eventId,
        authorizationNote: 'Same concert confirmed by editor',
        authorizedBy: ownerId,
      },
    );

    expect(resolved).toEqual({ clientRowId, status: 'updated', eventId });

    const row = await importsService.getRow(importId, clientRowId, ownerId);
    expect(row.status).toBe('updated');
    expect(row.eventId).toBe(eventId);
    expect(row.authorizedBy).toBe(ownerId);
    expect(row.authorizedAt).toBeInstanceOf(Date);
    expect(row.authorizationNote).toBe('Same concert confirmed by editor');
    expect(row.details).toMatchObject({
      resolution: {
        by: ownerId,
        note: 'Same concert confirmed by editor',
        eventId,
      },
    });

    const stored = await importsService.getImport(importId, ownerId);
    expect(stored.progress).toMatchObject({
      total: 1,
      conflict: 0,
      updated: 1,
      processed: 1,
    });

    expect(await countTable('events')).toBe(eventsBefore);

    const actions = await managementService.listActions(importId, ownerId);
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      action: 'resolve',
      actorId: ownerId,
      note: 'Same concert confirmed by editor',
    });

    const reconciled = await importsService.reconcileCounters(
      importId,
      ownerId,
    );
    expect(reconciled.fixed).toBe(false);
  });

  it('records the audit note separately from the authorization note', async () => {
    const { importId, clientRowId, contentHash } = await createConflictedRow();
    const eventId = await createEvent('Audited Night');

    await managementService.resolveRow(importId, clientRowId, ownerId, {
      expectedContentHash: contentHash,
      eventId,
      authorizationNote: 'Identity verified against the venue agenda',
      authorizedBy: ownerId,
      note: 'Operator remark for the audit trail',
    });

    const row = await importsService.getRow(importId, clientRowId, ownerId);
    expect(row.authorizationNote).toBe(
      'Identity verified against the venue agenda',
    );

    const actions = await managementService.listActions(importId, ownerId);
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      action: 'resolve',
      actorId: ownerId,
      note: 'Operator remark for the audit trail',
    });
  });

  it('links a new external identity without modifying the event', async () => {
    const { importId, clientRowId, contentHash } = await createConflictedRow({
      source: 'TicketMaster',
      externalId: 'tm-100',
      url: 'https://example.test/tm-100',
    });
    const eventId = await createEvent('Linked Night');
    const before = (await dataSource.query(
      `SELECT updated_at FROM events WHERE id = '${eventId}'`,
    )) as Array<{ updated_at: Date }>;
    const updatedBefore = before[0]?.updated_at;
    if (!updatedBefore) throw new Error('Expected the event to exist');

    await managementService.resolveRow(importId, clientRowId, ownerId, {
      expectedContentHash: contentHash,
      eventId,
      authorizationNote: 'External identity confirmed',
      authorizedBy: ownerId,
    });

    const links = (await dataSource.query(
      `SELECT source, external_id, event_id, url, metadata FROM event_sources
       WHERE source = 'ticketmaster' AND external_id = 'tm-100'`,
    )) as Array<{
      source: string;
      external_id: string;
      event_id: string;
      url: string | null;
      metadata: Record<string, unknown>;
    }>;
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      source: 'ticketmaster',
      external_id: 'tm-100',
      event_id: eventId,
      url: 'https://example.test/tm-100',
    });
    expect(links[0]?.metadata).toMatchObject({ importId, clientRowId });

    const after = (await dataSource.query(
      `SELECT updated_at FROM events WHERE id = '${eventId}'`,
    )) as Array<{ updated_at: Date }>;
    expect(after[0]?.updated_at.getTime()).toBe(updatedBefore.getTime());
  });

  it('reuses a pre-existing identity link for the same event', async () => {
    const eventId = await createEvent('Known Night');
    await dataSource.query(
      `INSERT INTO event_sources (id, event_id, source, external_id, url, metadata)
       VALUES ('${randomUUID()}', '${eventId}', 'ticketmaster', 'tm-200', NULL, '{}')`,
    );
    const { importId, clientRowId, contentHash } = await createConflictedRow({
      source: 'TicketMaster',
      externalId: 'tm-200',
      url: null,
    });

    const resolved = await managementService.resolveRow(
      importId,
      clientRowId,
      ownerId,
      {
        expectedContentHash: contentHash,
        eventId,
        authorizationNote: 'Already linked identity',
        authorizedBy: ownerId,
      },
    );

    expect(resolved.status).toBe('updated');
    expect(
      await countTable(
        'event_sources',
        `source = 'ticketmaster' AND external_id = 'tm-200'`,
      ),
    ).toBe(1);
  });

  it('rejects rows that are no longer in conflict', async () => {
    const { importId, clientRowId, contentHash } = await createConflictedRow();
    const eventId = await createEvent('Settled Night');

    const draft = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const pendingRowId = randomUUID();
    await importsService.addRows(draft.id, ownerId, [
      { clientRowId: pendingRowId, raw: { type: 'concert' } },
    ]);
    const pending = await importsService.getRow(
      draft.id,
      pendingRowId,
      ownerId,
    );
    const pendingError = await captureRejection(
      managementService.resolveRow(draft.id, pendingRowId, ownerId, {
        expectedContentHash: pending.contentHash,
        eventId,
        authorizationNote: 'note',
        authorizedBy: ownerId,
      }),
    );
    expect(pendingError).toBeInstanceOf(CatalogImportTransitionError);
    if (pendingError instanceof Error) {
      expect(pendingError.message).toMatch('Only conflicted rows');
    }

    await expect(
      managementService.resolveRow(importId, clientRowId, foreignOwnerId, {
        expectedContentHash: contentHash,
        eventId,
        authorizationNote: 'note',
        authorizedBy: foreignOwnerId,
      }),
    ).rejects.toBeInstanceOf(CatalogImportNotFoundError);

    await managementService.resolveRow(importId, clientRowId, ownerId, {
      expectedContentHash: contentHash,
      eventId,
      authorizationNote: 'First decision',
      authorizedBy: ownerId,
    });
    const secondError = await captureRejection(
      managementService.resolveRow(importId, clientRowId, ownerId, {
        expectedContentHash: contentHash,
        eventId,
        authorizationNote: 'Second decision',
        authorizedBy: ownerId,
      }),
    );
    expect(secondError).toBeInstanceOf(CatalogImportTransitionError);

    const row = await importsService.getRow(importId, clientRowId, ownerId);
    expect(row).toMatchObject({
      status: 'updated',
      eventId,
      authorizationNote: 'First decision',
    });
  });

  it('rejects stale content hashes without applying any change', async () => {
    const { importId, clientRowId } = await createConflictedRow({
      source: 'TicketMaster',
      externalId: 'tm-300',
      url: null,
    });
    const eventId = await createEvent('Stale Night');
    const before = await importsService.getImport(importId, ownerId);

    const error = await captureRejection(
      managementService.resolveRow(importId, clientRowId, ownerId, {
        expectedContentHash: 'b'.repeat(64),
        eventId,
        authorizationNote: 'note',
        authorizedBy: ownerId,
      }),
    );
    expect(error).toBeInstanceOf(CatalogImportTransitionError);
    if (error instanceof Error) {
      expect(error.message).toMatch('changed since the conflict was presented');
    }

    const row = await importsService.getRow(importId, clientRowId, ownerId);
    expect(row).toMatchObject({
      status: 'conflict',
      eventId: null,
      authorizedBy: null,
      authorizationNote: null,
    });
    const after = await importsService.getImport(importId, ownerId);
    expect(after.progress).toEqual(before.progress);
    expect(
      await countTable(
        'event_sources',
        `source = 'ticketmaster' AND external_id = 'tm-300'`,
      ),
    ).toBe(0);
    expect(await managementService.listActions(importId, ownerId)).toHaveLength(
      0,
    );
  });

  it('rejects unknown events without applying any change', async () => {
    const { importId, clientRowId, contentHash } = await createConflictedRow({
      source: 'Songkick',
      externalId: 'sk-100',
      url: null,
    });
    const before = await importsService.getImport(importId, ownerId);

    const error = await captureRejection(
      managementService.resolveRow(importId, clientRowId, ownerId, {
        expectedContentHash: contentHash,
        eventId: randomUUID(),
        authorizationNote: 'note',
        authorizedBy: ownerId,
      }),
    );
    expect(error).toBeInstanceOf(CatalogImportTransitionError);
    if (error instanceof Error) {
      expect(error.message).toMatch('no longer exists');
    }

    const row = await importsService.getRow(importId, clientRowId, ownerId);
    expect(row).toMatchObject({ status: 'conflict', eventId: null });
    const after = await importsService.getImport(importId, ownerId);
    expect(after.progress).toEqual(before.progress);
    expect(
      await countTable(
        'event_sources',
        `source = 'songkick' AND external_id = 'sk-100'`,
      ),
    ).toBe(0);
    expect(await managementService.listActions(importId, ownerId)).toHaveLength(
      0,
    );
  });

  it('rejects identities linked to another event without moving links', async () => {
    const targetId = await createEvent('Target Night');
    const otherId = await createEvent('Other Night');
    await dataSource.query(
      `INSERT INTO event_sources (id, event_id, source, external_id, url, metadata)
       VALUES ('${randomUUID()}', '${otherId}', 'bandcamp', 'bc-1', NULL, '{}')`,
    );
    const { importId, clientRowId, contentHash } = await createConflictedRow({
      source: 'Bandcamp',
      externalId: 'bc-1',
      url: null,
    });
    const before = await importsService.getImport(importId, ownerId);

    const error = await captureRejection(
      managementService.resolveRow(importId, clientRowId, ownerId, {
        expectedContentHash: contentHash,
        eventId: targetId,
        authorizationNote: 'note',
        authorizedBy: ownerId,
      }),
    );
    expect(error).toBeInstanceOf(CatalogImportTransitionError);
    if (error instanceof Error) {
      expect(error.message).toMatch('already linked to a different event');
    }

    const row = await importsService.getRow(importId, clientRowId, ownerId);
    expect(row).toMatchObject({ status: 'conflict', eventId: null });
    const kept = (await dataSource.query(
      `SELECT event_id FROM event_sources
       WHERE source = 'bandcamp' AND external_id = 'bc-1'`,
    )) as Array<{ event_id: string }>;
    expect(kept).toHaveLength(1);
    expect(kept[0]?.event_id).toBe(otherId);
    const after = await importsService.getImport(importId, ownerId);
    expect(after.progress).toEqual(before.progress);
    expect(await managementService.listActions(importId, ownerId)).toHaveLength(
      0,
    );
  });

  it('serializes concurrent resolutions of the same row', async () => {
    const peerImports = new CatalogImportsService(peerDataSource);
    const peerManagement = new CatalogImportManagementService(
      peerDataSource,
      peerImports,
    );
    const { importId, clientRowId, contentHash } = await createConflictedRow();
    const eventId = await createEvent('Race Night');
    const options = {
      expectedContentHash: contentHash,
      eventId,
      authorizationNote: 'Race decision',
      authorizedBy: ownerId,
    };

    const outcomes = await Promise.allSettled([
      managementService.resolveRow(importId, clientRowId, ownerId, options),
      peerManagement.resolveRow(importId, clientRowId, ownerId, options),
    ]);

    expect(
      outcomes.filter((outcome) => outcome.status === 'fulfilled'),
    ).toHaveLength(1);
    const loser = outcomes.find((outcome) => outcome.status === 'rejected');
    expect(loser?.status).toBe('rejected');
    if (loser?.status === 'rejected') {
      expect(loser.reason).toBeInstanceOf(CatalogImportTransitionError);
    }

    const row = await importsService.getRow(importId, clientRowId, ownerId);
    expect(row).toMatchObject({ status: 'updated', eventId });
    expect(await managementService.listActions(importId, ownerId)).toHaveLength(
      1,
    );
    const stored = await importsService.getImport(importId, ownerId);
    expect(stored.progress).toMatchObject({ conflict: 0, updated: 1 });
    const reconciled = await importsService.reconcileCounters(
      importId,
      ownerId,
    );
    expect(reconciled.fixed).toBe(false);
  });

  it('links a shared identity once across concurrent rows', async () => {
    const peerImports = new CatalogImportsService(peerDataSource);
    const peerManagement = new CatalogImportManagementService(
      peerDataSource,
      peerImports,
    );
    const created = await importsService.createImport({
      ownerId,
      source: 'api',
    });
    const provenance = { source: 'DICE', externalId: 'dice-1', url: null };
    const firstRowId = randomUUID();
    const secondRowId = randomUUID();
    const raw = {
      type: 'concert',
      lineup: [{ name: 'Band' }],
      startDate: '2026-06-01',
      city: 'Bilbao',
    };
    await importsService.addRows(created.id, ownerId, [
      { clientRowId: firstRowId, raw, provenance },
      { clientRowId: secondRowId, raw, provenance },
    ]);
    for (const clientRowId of [firstRowId, secondRowId]) {
      await importsService.transitionRow(
        created.id,
        clientRowId,
        ownerId,
        'processing',
      );
      await importsService.transitionRow(
        created.id,
        clientRowId,
        ownerId,
        'conflict',
        { reasonCode: 'VENUE_DATE_CONFLICT' },
      );
    }
    const first = await importsService.getRow(created.id, firstRowId, ownerId);
    const second = await importsService.getRow(
      created.id,
      secondRowId,
      ownerId,
    );
    const eventId = await createEvent('Shared Night');

    const outcomes = await Promise.allSettled([
      managementService.resolveRow(created.id, firstRowId, ownerId, {
        expectedContentHash: first.contentHash,
        eventId,
        authorizationNote: 'Shared identity, first row',
        authorizedBy: ownerId,
      }),
      peerManagement.resolveRow(created.id, secondRowId, ownerId, {
        expectedContentHash: second.contentHash,
        eventId,
        authorizationNote: 'Shared identity, second row',
        authorizedBy: ownerId,
      }),
    ]);

    expect(outcomes.every((outcome) => outcome.status === 'fulfilled')).toBe(
      true,
    );
    expect(
      await countTable(
        'event_sources',
        `source = 'dice' AND external_id = 'dice-1'`,
      ),
    ).toBe(1);
    const stored = await importsService.getImport(created.id, ownerId);
    expect(stored.progress).toMatchObject({ conflict: 0, updated: 2 });
    expect(
      await managementService.listActions(created.id, ownerId),
    ).toHaveLength(2);
    const reconciled = await importsService.reconcileCounters(
      created.id,
      ownerId,
    );
    expect(reconciled.fixed).toBe(false);
  });

  it('rolls back the whole resolution when the audit write fails', async () => {
    const { importId, clientRowId, contentHash } = await createConflictedRow({
      source: 'Songkick',
      externalId: 'sk-1',
      url: null,
    });
    const eventId = await createEvent('Rollback Night');
    const before = await importsService.getImport(importId, ownerId);

    await dataSource.query(`DROP TABLE catalog_import_actions`);

    const error = await captureRejection(
      managementService.resolveRow(importId, clientRowId, ownerId, {
        expectedContentHash: contentHash,
        eventId,
        authorizationNote: 'Will roll back',
        authorizedBy: ownerId,
      }),
    );
    expect(error).toBeInstanceOf(Error);
    if (error instanceof Error) {
      expect(error.message).toMatch('catalog_import_actions');
    }

    const row = await importsService.getRow(importId, clientRowId, ownerId);
    expect(row).toMatchObject({
      status: 'conflict',
      eventId: null,
      authorizedBy: null,
      authorizationNote: null,
    });
    const after = await importsService.getImport(importId, ownerId);
    expect(after.progress).toEqual(before.progress);
    expect(
      await countTable(
        'event_sources',
        `source = 'songkick' AND external_id = 'sk-1'`,
      ),
    ).toBe(0);

    await dataSource.query(`
      CREATE TABLE "catalog_import_actions" (
        "id" uuid NOT NULL,
        "import_id" uuid NOT NULL,
        "action" text NOT NULL,
        "actor_id" uuid NOT NULL,
        "note" text,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_catalog_import_actions" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_catalog_import_actions_action"
          CHECK ("action" IN ('pause', 'resume', 'cancel', 'retry', 'resolve', 'discard')),
        CONSTRAINT "FK_catalog_import_actions_import"
          FOREIGN KEY ("import_id") REFERENCES "catalog_imports"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await dataSource.query(`
      CREATE INDEX "IDX_catalog_import_actions_import_created"
      ON "catalog_import_actions" ("import_id", "created_at" DESC)
    `);

    expect(await managementService.listActions(importId, ownerId)).toHaveLength(
      0,
    );
    const reconciled = await importsService.reconcileCounters(
      importId,
      ownerId,
    );
    expect(reconciled.fixed).toBe(false);
  });
});
