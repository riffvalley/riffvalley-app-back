import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { User } from 'src/identity/auth/entities/user.entity';
import {
  CatalogImportNotFoundError,
  CatalogImportRowConflictError,
  CatalogImportsService,
  CatalogImportTransitionError as PersistenceTransitionError,
} from '../../persistence/catalog-imports.service';
import {
  CatalogImportsV2Controller,
  toRowPayload,
} from '../catalog-imports-v2.controller';
import { AddCatalogImportRowsDto } from '../dto/import-rows.dto';
import { hashImportPayload } from '../../persistence/helpers/canonical-json';
import { ImportValidationService } from '../import-validation.service';
import { CreateCatalogImportDto } from '../dto/create-import.dto';

function createController() {
  const importsService = {
    createImport: jest.fn(),
    addRows: jest.fn(),
    editRow: jest.fn(),
    getRow: jest.fn(),
    getImport: jest.fn(),
    listRows: jest.fn(),
  };
  const validationService = { validateImport: jest.fn() };
  const executionService = {
    startExecution: jest.fn(),
    getExecution: jest.fn(),
    reconcileImport: jest.fn(),
    pauseExecution: jest.fn(),
    resumeExecution: jest.fn(),
    cancelExecution: jest.fn(),
    retryImportRows: jest.fn(),
  };
  const geoService = { prepareGeo: jest.fn(), getGeoStatus: jest.fn() };
  const managementService = {
    discardRow: jest.fn(),
    resolveRow: jest.fn(),
    listActions: jest.fn(),
    logAction: jest.fn(),
  };
  const metricsService = { getMetrics: jest.fn() };
  const workerScaler = { ensureWorkerRunning: jest.fn() };
  const controller = new CatalogImportsV2Controller(
    importsService as never as CatalogImportsService,
    validationService as never as ImportValidationService,
    executionService as never,
    geoService as never,
    managementService as never,
    metricsService as never,
    workerScaler as never,
  );
  return {
    controller,
    importsService,
    validationService,
    executionService,
    geoService,
    managementService,
    metricsService,
    workerScaler,
  };
}

const user = { id: 'owner-1' } as User;

describe('CatalogImportsV2Controller', () => {
  it('creates imports scoped to the authenticated user', async () => {
    const { controller, importsService } = createController();
    importsService.createImport.mockResolvedValue({ id: 'import-1' });
    const dto = new CreateCatalogImportDto();
    dto.source = 'manual';

    const result = await controller.createImport(dto, user);

    expect(importsService.createImport).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: 'owner-1', source: 'manual' }),
    );
    expect(result).toEqual({ data: { id: 'import-1' } });
  });

  it('maps missing imports to 404 and state conflicts to 409', async () => {
    const { controller, importsService } = createController();
    importsService.getImport.mockRejectedValue(
      new CatalogImportNotFoundError('nope'),
    );
    importsService.addRows.mockRejectedValue(
      new CatalogImportRowConflictError('client-a', 'row-a'),
    );

    await expect(controller.getImport('import-1', user)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      controller.addRows('import-1', { rows: [] } as never, user),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('maps invalid transitions to 409', async () => {
    const { controller, validationService } = createController();
    validationService.validateImport.mockRejectedValue(
      new PersistenceTransitionError('Only draft imports can be validated'),
    );

    await expect(
      controller.validateImport('import-1', user),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('starts executions and reports their state', async () => {
    const { controller, executionService, workerScaler } = createController();
    executionService.startExecution.mockResolvedValue({
      jobId: 'job-1',
      replayed: false,
      status: 'queued',
      totalItems: 2,
    });
    executionService.getExecution.mockResolvedValue({
      importId: 'import-1',
      importStatus: 'running',
      asyncJobId: 'job-1',
      job: { id: 'job-1', status: 'leased' },
    });

    await expect(controller.startExecution('import-1', user)).resolves.toEqual({
      data: {
        jobId: 'job-1',
        replayed: false,
        status: 'queued',
        totalItems: 2,
      },
    });
    expect(workerScaler.ensureWorkerRunning).toHaveBeenCalledWith(
      'import-start',
    );
    await expect(controller.getExecution('import-1', user)).resolves.toEqual({
      data: {
        importId: 'import-1',
        importStatus: 'running',
        asyncJobId: 'job-1',
        job: { id: 'job-1', status: 'leased' },
      },
    });
    expect(executionService.startExecution).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
    );
  });

  it('maps start conflicts to 409', async () => {
    const { controller, executionService } = createController();
    executionService.startExecution.mockRejectedValue(
      new PersistenceTransitionError('Only ready imports can start execution'),
    );

    await expect(
      controller.startExecution('import-1', user),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('returns rows with stable pagination metadata', async () => {
    const { controller, importsService } = createController();
    importsService.listRows.mockResolvedValue([{ id: 'row-1' }]);
    importsService.getImport.mockResolvedValue({
      progress: { total: 1000 },
    });

    const result = await controller.listRows(
      'import-1',
      { limit: 200, offset: 200 },
      user,
    );

    expect(importsService.listRows).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      expect.objectContaining({ limit: 200, offset: 200 }),
    );
    expect(result).toEqual({
      data: [{ id: 'row-1' }],
      pagination: { total: 1000, limit: 200, offset: 200 },
    });
  });
});

describe('reconcile endpoint', () => {
  it('returns the reconcile report for the owned import and audits it', async () => {
    const { controller, executionService, managementService } =
      createController();
    executionService.reconcileImport.mockResolvedValue({
      importId: 'import-1',
      importStatusBefore: 'running',
      importStatusAfter: 'failed',
      jobStatus: 'missing',
      openRows: 2,
      countersFixed: false,
      requeued: { jobs: 0, items: 0 },
      exhausted: { jobs: 0, items: 0 },
      actions: ['failed-stuck'],
      message: 'stuck',
    });

    await expect(controller.reconcile('import-1', user)).resolves.toEqual({
      data: expect.objectContaining({ importStatusAfter: 'failed' }),
    });
    expect(executionService.reconcileImport).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
    );
    expect(managementService.logAction).toHaveBeenCalledWith(
      'import-1',
      'reconcile',
      'owner-1',
      'failed-stuck',
    );
  });

  it('exposes import metrics scoped to the authenticated user', async () => {
    const { controller, metricsService } = createController();
    metricsService.getMetrics.mockResolvedValue({
      importId: 'import-1',
      status: 'succeeded',
    });

    await expect(controller.getMetrics('import-1', user)).resolves.toEqual({
      data: expect.objectContaining({ importId: 'import-1' }),
    });
    expect(metricsService.getMetrics).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
    );
  });
});

describe('geo endpoints', () => {
  it('prepares geography and reports its status', async () => {
    const { controller, geoService, workerScaler } = createController();
    geoService.prepareGeo.mockResolvedValue({
      runId: 'run-1',
      jobId: 'job-1',
      replayed: false,
      totalKeys: 2,
      enqueuedKeys: 2,
      reusedKeys: 1,
      skippedRows: 0,
    });
    geoService.getGeoStatus.mockResolvedValue({
      runId: 'run-1',
      importId: 'import-1',
      totalKeys: 2,
      finished: false,
      job: { id: 'job-1', status: 'leased' },
      items: { queued: 0, leased: 2, succeeded: 0, failed: 0 },
      outcomes: {},
    });

    await expect(controller.prepareGeo('import-1', user)).resolves.toEqual({
      data: expect.objectContaining({ runId: 'run-1', totalKeys: 2 }),
    });
    await expect(controller.getGeoStatus('import-1', user)).resolves.toEqual({
      data: expect.objectContaining({ runId: 'run-1' }),
    });
    expect(geoService.prepareGeo).toHaveBeenCalledWith('import-1', 'owner-1');
    expect(geoService.getGeoStatus).toHaveBeenCalledWith('import-1', 'owner-1');
    expect(workerScaler.ensureWorkerRunning).toHaveBeenCalledWith(
      'geo-prepare',
    );
  });

  it('skips the worker request when geography needs no job', async () => {
    const { controller, geoService, workerScaler } = createController();
    geoService.prepareGeo.mockResolvedValue({
      runId: 'run-1',
      jobId: null,
      replayed: false,
      totalKeys: 0,
      enqueuedKeys: 0,
      reusedKeys: 3,
      skippedRows: 0,
    });

    await expect(controller.prepareGeo('import-1', user)).resolves.toEqual({
      data: expect.objectContaining({ jobId: null }),
    });
    expect(workerScaler.ensureWorkerRunning).not.toHaveBeenCalled();
  });

  it('maps missing imports to 404', async () => {
    const { controller, geoService } = createController();
    geoService.prepareGeo.mockRejectedValue(
      new CatalogImportNotFoundError('nope'),
    );

    await expect(
      controller.prepareGeo('import-1', user),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('management endpoints', () => {
  it('pauses, resumes, cancels and retries through the execution service', async () => {
    const { controller, executionService, managementService, workerScaler } =
      createController();
    executionService.pauseExecution.mockResolvedValue({
      status: 'paused',
      jobPaused: true,
    });
    executionService.resumeExecution.mockResolvedValue({
      jobId: 'job-1',
      replayed: true,
      status: 'running',
      totalItems: 2,
    });
    executionService.cancelExecution.mockResolvedValue({
      status: 'cancelling',
      jobCancelled: true,
    });
    executionService.retryImportRows.mockResolvedValue({
      jobId: 'job-2',
      round: 1,
      retried: ['a'],
      skipped: [],
      totalItems: 1,
    });

    await expect(controller.pause('import-1', user)).resolves.toEqual({
      data: expect.objectContaining({ status: 'paused' }),
    });
    await expect(controller.resume('import-1', user)).resolves.toEqual({
      data: expect.objectContaining({ status: 'running' }),
    });
    await expect(controller.cancel('import-1', user)).resolves.toEqual({
      data: expect.objectContaining({ status: 'cancelling' }),
    });
    await expect(controller.retryRows('import-1', {}, user)).resolves.toEqual({
      data: expect.objectContaining({ jobId: 'job-2' }),
    });
    expect(managementService.logAction).toHaveBeenCalledTimes(4);
    expect(workerScaler.ensureWorkerRunning).toHaveBeenCalledWith(
      'import-resume',
    );
    expect(workerScaler.ensureWorkerRunning).toHaveBeenCalledWith(
      'import-retry',
    );
    expect(workerScaler.ensureWorkerRunning).toHaveBeenCalledTimes(2);
  });

  it('skips the worker request when a retry enqueues nothing', async () => {
    const { controller, executionService, workerScaler } = createController();
    executionService.retryImportRows.mockResolvedValue({
      jobId: null,
      round: 0,
      retried: [],
      skipped: [{ clientRowId: 'a', reason: 'not-retryable:created' }],
      totalItems: 0,
    });

    await expect(
      controller.retryRows('import-1', { clientRowIds: ['a'] }, user),
    ).resolves.toEqual({
      data: expect.objectContaining({ jobId: null }),
    });
    expect(workerScaler.ensureWorkerRunning).not.toHaveBeenCalled();
  });

  it('discards and resolves rows with content guards', async () => {
    const { controller, managementService } = createController();
    managementService.discardRow.mockResolvedValue({
      clientRowId: 'a',
      status: 'discarded',
      reasonCode: 'DISCARDED_BY_OPERATOR',
    });
    managementService.resolveRow.mockResolvedValue({
      clientRowId: 'a',
      status: 'updated',
      eventId: 'event-9',
    });

    await expect(
      controller.discardRow(
        'import-1',
        'a',
        { expectedContentHash: 'h' },
        user,
      ),
    ).resolves.toEqual({
      data: expect.objectContaining({ status: 'discarded' }),
    });
    await expect(
      controller.resolveRow(
        'import-1',
        'a',
        {
          expectedContentHash: 'h',
          eventId: 'event-9',
          authorizationNote: 'ok',
        },
        user,
      ),
    ).resolves.toEqual({
      data: expect.objectContaining({ status: 'updated' }),
    });
  });

  it('reads rows and the audit trail', async () => {
    const { controller, importsService, managementService } =
      createController();
    importsService.getRow.mockResolvedValue({ clientRowId: 'a' });
    managementService.listActions.mockResolvedValue([
      { id: 'action-1', action: 'pause' },
    ]);

    await expect(controller.getRow('import-1', 'a', user)).resolves.toEqual({
      data: expect.objectContaining({ clientRowId: 'a' }),
    });
    await expect(controller.listActions('import-1', user)).resolves.toEqual({
      data: [expect.objectContaining({ action: 'pause' })],
    });
  });

  it('maps transition conflicts to 409', async () => {
    const { controller, executionService } = createController();
    executionService.pauseExecution.mockRejectedValue(
      new PersistenceTransitionError('nope'),
    );

    await expect(controller.pause('import-1', user)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('maps resolve guard failures to 409', async () => {
    const { controller, managementService } = createController();
    managementService.resolveRow.mockRejectedValue(
      new PersistenceTransitionError(
        'Row content changed since the conflict was presented',
      ),
    );

    await expect(
      controller.resolveRow(
        'import-1',
        'a',
        {
          expectedContentHash: 'h',
          eventId: 'event-9',
          authorizationNote: 'ok',
        },
        user,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('toRowPayload', () => {
  it('emits plain JSON so pipe-transformed lineups hash without 500s', async () => {
    const dto = plainToInstance(AddCatalogImportRowsDto, {
      rows: [
        {
          clientRowId: '11111111-1111-4111-8111-111111111111',
          type: 'concert',
          lineup: [{ name: 'Band', artistId: null }],
          startDate: '2026-06-01',
          city: 'Bilbao',
          region: 'Pais Vasco',
        },
      ],
    });
    const row = dto.rows[0];
    if (!row) throw new Error('unreachable');

    const payload = toRowPayload(row);

    expect(payload['lineup']).toEqual([{ name: 'Band', artistId: null }]);
    expect(Object.getPrototypeOf(payload['lineup'])).toBe(Array.prototype);
    expect(() => hashImportPayload(payload, null)).not.toThrow();
    expect(payload['region']).toBe('Pais Vasco');
  });
});
