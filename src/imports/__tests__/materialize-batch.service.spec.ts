import { ConflictException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { ImportEntityResolversService } from '../../catalog/import/resolution/import-entity-resolvers.service';
import { ImportRowReceiptsService } from '../../catalog/import/receipts/import-row-receipts.service';
import type { ImportReceiptResult } from '../../catalog/import/receipts/entities/import-row-receipt.entity';
import { MaterializeBatchService } from '../materialize-batch.service';

const EDITOR_ID = 'f80ff09f-37e5-7e5e-bf7f-ee0698bb90a6';
const BATCH_ID = '1ab1221b-5907-9070-d191-001821dd12c8';
const COUNTRY_ID = 'c5dce76c-04b2-4b2b-8ca4-bb7365e86783';
const REGION_ID = 'd6edf87d-15d3-5d3d-9d5d-cc8476f97894';
const LOCALITY_ID = 'e7fee98e-26d4-6d4d-ae6e-dd9587aa8995';

function key(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

interface Harness {
  service: MaterializeBatchService;
  resolvers: ImportEntityResolversService;
  receipts: ImportRowReceiptsService;
  manager: EntityManager;
}

function makeHarness(): Harness {
  const manager = Object.create(EntityManager.prototype) as EntityManager;
  const resolvers = Object.assign(
    Object.create(
      ImportEntityResolversService.prototype,
    ) as ImportEntityResolversService,
    {
      prepareLocalities: jest.fn(async () => []),
      materializeLocality: jest.fn(async () => ({
        status: 'invalid' as const,
        code: 'BACK10B_UNMOCKED',
      })),
      materializeVenue: jest.fn(async () => ({
        status: 'invalid' as const,
        code: 'BACK10B_UNMOCKED',
      })),
      materializeArtist: jest.fn(async () => ({
        status: 'invalid' as const,
        code: 'BACK10B_UNMOCKED',
      })),
      materializeTour: jest.fn(async () => ({
        status: 'invalid' as const,
        code: 'BACK10B_UNMOCKED',
      })),
    },
  );
  const receipts = Object.assign(
    Object.create(
      ImportRowReceiptsService.prototype,
    ) as ImportRowReceiptsService,
    {
      execute: jest.fn(
        async (
          ...args: Parameters<ImportRowReceiptsService['execute']>
        ): Promise<{ replayed: boolean; result: ImportReceiptResult }> => {
          const operation = args[2];
          return { replayed: false, result: await operation(manager) };
        },
      ),
    },
  );
  return {
    service: new MaterializeBatchService(resolvers, receipts),
    resolvers,
    receipts,
    manager,
  };
}

function asMock(fn: unknown): jest.Mock {
  if (typeof fn !== 'function' || !('mock' in fn))
    throw new Error('Expected a jest mock');
  return fn as jest.Mock;
}

function preparedLocality() {
  return {
    input: {},
    resolution: { status: 'created' as const, code: 'LOCALITY_PREPARED' },
    geocoding: { status: 'cached' as const },
  };
}

describe('MaterializeBatchService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('creates one entity per collection and reports creation order', async () => {
    const harness = makeHarness();
    const resolvers = harness.resolvers;
    asMock(resolvers.prepareLocalities).mockResolvedValue([preparedLocality()]);
    asMock(resolvers.materializeLocality).mockResolvedValue({
      status: 'created',
      entity: { id: LOCALITY_ID, name: 'Gernika-Lumo' },
    });
    asMock(resolvers.materializeVenue).mockResolvedValue({
      status: 'created',
      entity: { id: key(10), name: 'Astra' },
    });
    asMock(resolvers.materializeArtist).mockResolvedValue({
      status: 'created',
      entity: { id: key(11), name: 'Belako' },
    });
    asMock(resolvers.materializeTour).mockResolvedValue({
      status: 'created',
      entity: { id: key(12), name: 'Gira 2026' },
    });

    const response = await harness.service.materializeBatch(EDITOR_ID, {
      batchId: BATCH_ID,
      localities: [
        {
          key: key(0),
          name: 'Gernika-Lumo',
          countryId: COUNTRY_ID,
          administrativeRegionId: REGION_ID,
          province: 'Bizkaia',
        },
      ],
      venues: [{ key: key(1), name: 'Astra', localityKey: key(0) }],
      artists: [{ key: key(2), name: 'Belako' }],
      tours: [{ key: key(3), name: 'Gira 2026' }],
    });

    expect(response.batchId).toBe(BATCH_ID);
    expect(response.summary).toMatchObject({
      total: 4,
      created: 4,
      existing: 0,
      replayed: 0,
      failed: 0,
    });
    expect(response.localities[0]).toMatchObject({
      key: key(0),
      status: 'created',
      entity: { id: LOCALITY_ID },
    });
    expect(response.venues[0]).toMatchObject({
      key: key(1),
      status: 'created',
      entity: { id: key(10) },
    });
    expect(resolvers.materializeVenue).toHaveBeenCalledWith(
      'Astra',
      LOCALITY_ID,
      harness.manager,
    );
    const execute = asMock(harness.receipts.execute);
    expect(execute).toHaveBeenCalledTimes(4);
    for (const call of execute.mock.calls) {
      expect(call[0]).toMatchObject({
        editorId: EDITOR_ID,
        batchId: BATCH_ID,
        operation: 'materialize-entity',
      });
    }
  });

  it('associates existing entities without creating them', async () => {
    const harness = makeHarness();
    const resolvers = harness.resolvers;
    asMock(resolvers.prepareLocalities).mockResolvedValue([
      {
        input: {},
        resolution: {
          status: 'existing' as const,
          entity: { id: LOCALITY_ID, name: 'Madrid' },
        },
      },
    ]);
    asMock(resolvers.materializeLocality).mockResolvedValue({
      status: 'existing',
      entity: { id: LOCALITY_ID, name: 'Madrid' },
    });
    asMock(resolvers.materializeVenue).mockResolvedValue({
      status: 'existing',
      entity: { id: key(10), name: 'La Riviera' },
    });

    const response = await harness.service.materializeBatch(EDITOR_ID, {
      batchId: BATCH_ID,
      localities: [{ key: key(0), name: 'Madrid', countryId: COUNTRY_ID }],
      venues: [{ key: key(1), name: 'La Riviera', localityId: LOCALITY_ID }],
    });

    expect(response.localities[0]).toMatchObject({
      status: 'existing',
      entity: { id: LOCALITY_ID, name: 'Madrid' },
    });
    expect(response.venues[0]).toMatchObject({
      status: 'existing',
      entity: { id: key(10), name: 'La Riviera' },
    });
    expect(response.summary).toMatchObject({
      total: 2,
      created: 0,
      existing: 2,
    });
  });

  it('rejects invalid venue locality references without touching receipts', async () => {
    const harness = makeHarness();
    const execute = asMock(harness.receipts.execute);
    const materializeVenue = asMock(harness.resolvers.materializeVenue);

    const response = await harness.service.materializeBatch(EDITOR_ID, {
      batchId: BATCH_ID,
      localities: [{ key: key(0), name: 'Madrid', countryId: COUNTRY_ID }],
      venues: [
        {
          key: key(1),
          name: 'Both',
          localityId: LOCALITY_ID,
          localityKey: key(0),
        },
        { key: key(2), name: 'Neither' },
        { key: key(3), name: 'Unknown', localityKey: key(9) },
      ],
    });

    expect(response.venues[0]).toMatchObject({
      status: 'invalid',
      code: 'VENUE_LOCALITY_REFERENCE_INVALID',
      entity: null,
    });
    expect(response.venues[1]).toMatchObject({
      status: 'invalid',
      code: 'VENUE_LOCALITY_REFERENCE_INVALID',
      entity: null,
    });
    expect(response.venues[2]).toMatchObject({
      status: 'invalid',
      code: 'VENUE_LOCALITY_KEY_NOT_FOUND',
      entity: null,
    });
    expect(execute).not.toHaveBeenCalled();
    expect(materializeVenue).not.toHaveBeenCalled();
  });

  it('blocks venues whose batch locality failed with a dependency error', async () => {
    const harness = makeHarness();
    asMock(harness.resolvers.prepareLocalities).mockResolvedValue([
      preparedLocality(),
    ]);
    asMock(harness.resolvers.materializeLocality).mockResolvedValue({
      status: 'invalid',
      code: 'LOCALITY_CONTEXT_REQUIRED',
    });
    const materializeVenue = asMock(harness.resolvers.materializeVenue);

    const response = await harness.service.materializeBatch(EDITOR_ID, {
      batchId: BATCH_ID,
      localities: [{ key: key(0), name: 'Nowhere', countryId: COUNTRY_ID }],
      venues: [{ key: key(1), name: 'Hall', localityKey: key(0) }],
    });

    expect(response.localities[0]).toMatchObject({
      status: 'invalid',
      code: 'LOCALITY_CONTEXT_REQUIRED',
    });
    expect(response.venues[0]).toMatchObject({
      status: 'failed',
      code: 'VENUE_LOCALITY_DEPENDENCY_FAILED',
      entity: null,
    });
    expect(materializeVenue).not.toHaveBeenCalled();
  });

  it('reports ambiguous artists with candidates and creates nothing automatically', async () => {
    const harness = makeHarness();
    const candidates = [
      { id: key(20), name: 'Belako' },
      { id: key(21), name: 'Belako Tribute' },
    ];
    asMock(harness.resolvers.materializeArtist).mockResolvedValue({
      status: 'ambiguous',
      code: 'ARTIST_AMBIGUOUS',
      candidates,
    });

    const response = await harness.service.materializeBatch(EDITOR_ID, {
      batchId: BATCH_ID,
      artists: [{ key: key(0), name: 'Belako' }],
    });

    expect(response.artists[0]).toEqual({
      key: key(0),
      status: 'ambiguous',
      entity: null,
      code: 'ARTIST_AMBIGUOUS',
      message:
        'Artist name matches several catalog artists; no artist was created or selected automatically',
      candidates,
    });
  });

  it('confirms tours with confirmedTourId and surfaces stale confirmations', async () => {
    const harness = makeHarness();
    const tour = { id: key(30), name: 'Gira 2026' };
    const materializeTour = asMock(harness.resolvers.materializeTour);
    materializeTour.mockImplementation(
      async (name: string, confirmedTourId: string | null) => {
        if (confirmedTourId === tour.id)
          return { status: 'existing', entity: tour };
        return {
          status: 'conflict',
          code: 'TOUR_CONFIRMATION_STALE',
        };
      },
    );

    const response = await harness.service.materializeBatch(EDITOR_ID, {
      batchId: BATCH_ID,
      tours: [
        { key: key(0), name: 'Gira 2026', confirmedTourId: tour.id },
        { key: key(1), name: 'Gira 2026', confirmedTourId: key(31) },
      ],
    });

    expect(response.tours[0]).toMatchObject({
      status: 'existing',
      entity: tour,
    });
    expect(response.tours[1]).toMatchObject({
      status: 'conflict',
      code: 'TOUR_CONFIRMATION_STALE',
      entity: null,
    });
    expect(response.tours[1]).not.toHaveProperty('candidates');
  });

  it('marks every item sharing a duplicated key as invalid', async () => {
    const harness = makeHarness();
    const execute = asMock(harness.receipts.execute);

    const response = await harness.service.materializeBatch(EDITOR_ID, {
      batchId: BATCH_ID,
      artists: [
        { key: key(0), name: 'Belako' },
        { key: key(0), name: 'Belako' },
        { key: key(1), name: 'Willis Drummond' },
      ],
    });

    expect(response.artists[0]).toMatchObject({
      status: 'invalid',
      code: 'MATERIALIZE_KEY_DUPLICATE_IN_BATCH',
    });
    expect(response.artists[1]).toMatchObject({
      status: 'invalid',
      code: 'MATERIALIZE_KEY_DUPLICATE_IN_BATCH',
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('replays an identical retry with the same uuid and a replayed flag', async () => {
    const harness = makeHarness();
    const stored = {
      key: key(0),
      status: 'created',
      entity: { id: key(40), name: 'Belako' },
    };
    const execute = asMock(harness.receipts.execute);
    execute.mockResolvedValueOnce({ replayed: true, result: stored });
    const materializeArtist = asMock(harness.resolvers.materializeArtist);

    const response = await harness.service.materializeBatch(EDITOR_ID, {
      batchId: BATCH_ID,
      artists: [{ key: key(0), name: 'Belako' }],
    });

    expect(response.artists[0]).toEqual({
      ...stored,
      replayed: true,
    });
    expect(materializeArtist).not.toHaveBeenCalled();
    expect(response.summary).toMatchObject({
      total: 1,
      replayed: 1,
      created: 0,
    });
  });

  it('reports a conflict when the same key carries different content', async () => {
    const harness = makeHarness();
    const execute = asMock(harness.receipts.execute);
    execute.mockRejectedValueOnce(
      new ConflictException({
        code: 'IMPORT_OPERATION_ID_REUSED',
        message: 'reused',
      }),
    );

    const response = await harness.service.materializeBatch(EDITOR_ID, {
      batchId: BATCH_ID,
      artists: [{ key: key(0), name: 'Belako Renamed' }],
    });

    expect(response.artists[0]).toMatchObject({
      key: key(0),
      status: 'conflict',
      code: 'IMPORT_IDEMPOTENCY_CONFLICT',
      entity: null,
    });
  });

  it('keeps independent entities when one of them fails persistently', async () => {
    const harness = makeHarness();
    const materializeArtist = asMock(harness.resolvers.materializeArtist);
    materializeArtist.mockImplementation(async (name: string) => {
      if (name === 'Broken') throw new Error('database unavailable');
      return { status: 'created', entity: { id: key(50), name } };
    });

    const response = await harness.service.materializeBatch(EDITOR_ID, {
      batchId: BATCH_ID,
      artists: [
        { key: key(0), name: 'Broken' },
        { key: key(1), name: 'Fine' },
      ],
    });

    expect(response.artists[0]).toMatchObject({
      status: 'failed',
      code: 'MATERIALIZE_PERSISTENCE_FAILED',
      entity: null,
    });
    expect(response.artists[1]).toMatchObject({
      status: 'created',
      entity: { id: key(50), name: 'Fine' },
    });
    expect(response.summary).toMatchObject({ total: 2, created: 1, failed: 1 });
  });

  it('marks localities as failed when the geocoding preflight throws', async () => {
    const harness = makeHarness();
    asMock(harness.resolvers.prepareLocalities).mockRejectedValue(
      new Error('geocoder unavailable'),
    );

    const response = await harness.service.materializeBatch(EDITOR_ID, {
      batchId: BATCH_ID,
      localities: [
        { key: key(0), name: 'Gernika-Lumo', countryId: COUNTRY_ID },
      ],
      venues: [{ key: key(1), name: 'Astra', localityKey: key(0) }],
    });

    expect(response.localities[0]).toMatchObject({
      status: 'failed',
      code: 'MATERIALIZE_PREFLIGHT_FAILED',
    });
    expect(response.venues[0]).toMatchObject({
      status: 'failed',
      code: 'VENUE_LOCALITY_DEPENDENCY_FAILED',
    });
  });

  it('never delegates an empty venue name to the generic-venue path', async () => {
    const harness = makeHarness();
    const execute = asMock(harness.receipts.execute);
    const materializeVenue = asMock(harness.resolvers.materializeVenue);

    const response = await harness.service.materializeBatch(EDITOR_ID, {
      batchId: BATCH_ID,
      venues: [{ key: key(0), name: '   ', localityId: LOCALITY_ID }],
    });

    expect(response.venues[0]).toMatchObject({
      status: 'invalid',
      code: 'VENUE_NAME_INVALID',
    });
    expect(materializeVenue).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('fails closed when a stored receipt cannot be parsed', async () => {
    const harness = makeHarness();
    const execute = asMock(harness.receipts.execute);
    execute.mockResolvedValueOnce({ replayed: false, result: { bogus: true } });

    const response = await harness.service.materializeBatch(EDITOR_ID, {
      batchId: BATCH_ID,
      artists: [{ key: key(0), name: 'Belako' }],
    });

    expect(response.artists[0]).toMatchObject({
      status: 'failed',
      code: 'MATERIALIZE_RECEIPT_INVALID',
    });
  });

  it('hashes the full content so renames cannot replay silently', async () => {
    const harness = makeHarness();
    asMock(harness.resolvers.materializeTour).mockResolvedValue({
      status: 'created',
      entity: { id: key(60), name: 'Gira' },
    });
    const execute = asMock(harness.receipts.execute);

    await harness.service.materializeBatch(EDITOR_ID, {
      batchId: BATCH_ID,
      tours: [{ key: key(0), name: 'Gira', confirmedTourId: key(61) }],
    });

    expect(execute).toHaveBeenCalledTimes(1);
    const content: unknown = execute.mock.calls[0][1];
    expect(content).toEqual({
      kind: 'tour',
      name: 'Gira',
      confirmedTourId: key(61),
    });
  });
});
