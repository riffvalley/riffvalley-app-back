import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { CreateCatalogImports1798300000000 } from '../../../../migrations/1798300000000-CreateCatalogImports';
import {
  CatalogImportRowConflictError,
  CatalogImportsService,
} from '../../persistence/catalog-imports.service';
import { ImportValidationService } from '../import-validation.service';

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
      'Catalog import PostgreSQL integration requires loopback PostgreSQL and a DB_NAME starting with i1_11b_.',
    );
  }
}

function concertRow(
  clientRowId: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    clientRowId,
    raw: {
      type: 'concert',
      lineup: [{ name: 'Band' }],
      startDate: '2026-06-01',
      city: 'Bilbao',
      ...overrides,
    },
  };
}

integrationSuite('Catalog imports V2 preparation PostgreSQL', () => {
  let adminDataSource: DataSource;
  let dataSource: DataSource;
  let service: CatalogImportsService;
  let validation: ImportValidationService;
  let schemaName: string;
  const ownerId = randomUUID();

  beforeAll(async () => {
    assertIsolatedTarget();
    schemaName = `i1_11b_${randomUUID().replaceAll('-', '')}`;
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

    dataSource = new DataSource({
      ...connectionOptions,
      schema: schemaName,
      extra: { max: 4, options: `-c search_path=${schemaName},public` },
    });
    await dataSource.initialize();
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query(`CREATE TABLE "users" ("id" uuid PRIMARY KEY)`);
      await runner.query(`CREATE TABLE "events" ("id" uuid PRIMARY KEY)`);
      await runner.query(`INSERT INTO "users" ("id") VALUES ('${ownerId}')`);
      await new CreateCatalogImports1798300000000().up(runner);
      await runner.commitTransaction();
    } catch (error) {
      await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
    service = new CatalogImportsService(dataSource);
    validation = new ImportValidationService(service);
  });

  afterAll(async () => {
    await dataSource?.destroy();
    if (adminDataSource?.isInitialized) {
      await adminDataSource.query(
        `DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`,
      );
      await adminDataSource.destroy();
    }
  });

  it('prepares an import end to end without touching the catalog', async () => {
    const created = await service.createImport({ ownerId, source: 'api' });
    await service.addRows(created.id, ownerId, [
      concertRow(randomUUID()),
      concertRow(randomUUID(), { endDate: '2026-05-01' }),
      concertRow(randomUUID(), { lineup: [] }),
    ]);

    const summary = await validation.validateImport(created.id, ownerId);

    expect(summary).toMatchObject({
      status: 'ready',
      totalRows: 3,
      validRows: 1,
      invalidRows: 2,
      duplicateRows: 0,
    });
    const stored = await service.getImport(created.id, ownerId);
    expect(stored.status).toBe('ready');
    expect(stored.progress).toMatchObject({
      total: 3,
      pending: 1,
      invalid: 2,
      processed: 2,
    });
    const events = (await dataSource.query(
      `SELECT COUNT(*)::integer AS count FROM "events"`,
    )) as Array<{ count: number }>;
    expect(events[0]?.count).toBe(0);
  });

  it('recalculates the hash on edition and conflicts on divergent replay', async () => {
    const created = await service.createImport({ ownerId, source: 'manual' });
    const clientRowId = randomUUID();
    await service.addRows(created.id, ownerId, [concertRow(clientRowId)]);
    const before = await service.getRow(created.id, clientRowId, ownerId);

    const edited = await service.editRow(created.id, clientRowId, ownerId, {
      raw: {
        type: 'concert',
        lineup: [{ name: 'Band' }],
        startDate: '2026-06-02',
        city: 'Bilbao',
      },
    });
    expect(edited.contentHash).not.toBe(before.contentHash);

    await expect(
      service.addRows(created.id, ownerId, [concertRow(clientRowId)]),
    ).rejects.toBeInstanceOf(CatalogImportRowConflictError);
  });
});
