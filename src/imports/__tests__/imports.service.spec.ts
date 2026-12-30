import { ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ArtistCatalogService } from '../../catalog/artists/catalog/artist-catalog.service';
import { ToursService } from '../../catalog/tours/tours.service';
import { LocalitiesService } from '../../catalog/venues/localities/localities.service';
import { VenuesService } from '../../catalog/venues/venues.service';
import {
  InspectBatchDto,
  MAX_INSPECT_BATCH_ITEMS,
} from '../dto/inspect-batch.dto';
import { ImportsService } from '../imports.service';

const COUNTRY_ID = 'c5dce76c-04b2-4b2b-8ca4-bb7365e86783';
const REGION_ID = 'd6edf87d-15c3-5c3c-9d5d-cc8476f97894';
const LOCALITY_ID = 'e7fee98e-26d4-6d4d-ae6e-dd9587aa8995';
const ARTIST_ID = 'f80ff09f-37e5-7e5e-bf7f-ee0698bb90a6';
const VENUE_ID = '09a0110a-48f6-8f6f-c080-ff1709cc01b7';
const TOUR_ID = '1ab1221b-5907-9070-d191-001821dd12c8';

function existingLocalityResult(index: number, input: object) {
  return {
    index,
    input,
    status: 'existing' as const,
    locality: {
      id: LOCALITY_ID,
      name: 'Madrid',
      province: null,
      country: { id: COUNTRY_ID, name: 'España' },
      administrativeRegion: { id: REGION_ID, name: 'Madrid' },
    },
    candidates: [],
  };
}

describe('ImportsService inspectBatch', () => {
  const localitiesService = { inspectBatch: jest.fn() };
  const artistCatalogService = { inspectExactNames: jest.fn() };
  const venuesService = { resolveBatch: jest.fn() };
  const toursService = { resolveBatch: jest.fn() };
  let service: ImportsService;
  let moduleRef: TestingModule;

  beforeEach(async () => {
    jest.clearAllMocks();
    localitiesService.inspectBatch.mockResolvedValue({ results: [] });
    artistCatalogService.inspectExactNames.mockResolvedValue([]);
    venuesService.resolveBatch.mockResolvedValue({ results: [] });
    toursService.resolveBatch.mockResolvedValue({ results: [] });
    moduleRef = await Test.createTestingModule({
      providers: [
        ImportsService,
        { provide: LocalitiesService, useValue: localitiesService },
        { provide: ArtistCatalogService, useValue: artistCatalogService },
        { provide: VenuesService, useValue: venuesService },
        { provide: ToursService, useValue: toursService },
      ],
    }).compile();
    service = moduleRef.get(ImportsService);
  });

  afterEach(async () => {
    await moduleRef.close();
  });

  it('returns empty collections when the body carries no entities', async () => {
    await expect(service.inspectBatch({})).resolves.toEqual({
      localities: { results: [] },
      artists: { results: [] },
      venues: { results: [] },
      tours: { results: [] },
    });
    expect(localitiesService.inspectBatch).toHaveBeenCalledTimes(1);
    expect(venuesService.resolveBatch).not.toHaveBeenCalled();
  });

  it('forwards locality results preserving index, input and codes', async () => {
    const input = { name: 'Madrid', countryId: COUNTRY_ID };
    localitiesService.inspectBatch.mockResolvedValue({
      results: [
        existingLocalityResult(0, input),
        {
          index: 1,
          input: { name: 'Nowhere', countryId: COUNTRY_ID },
          status: 'new' as const,
          candidates: [],
          requiresAdministrativeRegionId: true,
        },
      ],
    });
    const response = await service.inspectBatch({
      localities: [input, { name: 'Nowhere', countryId: COUNTRY_ID }],
    });
    expect(localitiesService.inspectBatch).toHaveBeenCalledWith({
      localities: [input, { name: 'Nowhere', countryId: COUNTRY_ID }],
    });
    expect(response.localities.results).toHaveLength(2);
    expect(response.localities.results[0]).toMatchObject({
      index: 0,
      status: 'existing',
      locality: { id: LOCALITY_ID },
    });
    expect(response.localities.results[1]).toMatchObject({
      index: 1,
      status: 'new',
      requiresAdministrativeRegionId: true,
    });
  });

  it('maps artist resolutions keeping legacy artist and entity fields', async () => {
    artistCatalogService.inspectExactNames.mockResolvedValue([
      {
        status: 'existing' as const,
        entity: { id: ARTIST_ID, name: 'Metallica' },
        candidates: [],
      },
      {
        status: 'ambiguous' as const,
        code: 'ARTIST_AMBIGUOUS',
        candidates: [{ id: ARTIST_ID, name: 'Metallica' }],
      },
      { status: 'new' as const, candidates: [] },
      {
        status: 'invalid' as const,
        code: 'ARTIST_NAME_INVALID',
        candidates: [],
      },
    ]);
    const response = await service.inspectBatch({
      artists: [
        { name: 'Metallica' },
        { name: 'Metallica' },
        { name: 'Unknown Band' },
        { name: '...' },
      ],
    });
    expect(artistCatalogService.inspectExactNames).toHaveBeenCalledTimes(1);
    expect(artistCatalogService.inspectExactNames).toHaveBeenCalledWith([
      'Metallica',
      'Metallica',
      'Unknown Band',
      '...',
    ]);
    expect(response.artists.results[0]).toEqual({
      index: 0,
      name: 'Metallica',
      artist: { id: ARTIST_ID, name: 'Metallica' },
      entity: { id: ARTIST_ID, name: 'Metallica' },
      status: 'existing',
      candidates: [],
    });
    expect(response.artists.results[1]).toMatchObject({
      index: 1,
      status: 'ambiguous',
      code: 'ARTIST_AMBIGUOUS',
    });
    expect(response.artists.results[2]).toMatchObject({
      index: 2,
      status: 'new',
    });
    expect(response.artists.results[3]).toMatchObject({
      index: 3,
      status: 'invalid',
      code: 'ARTIST_NAME_INVALID',
    });
  });

  it('forwards tour results including the confirmation code', async () => {
    toursService.resolveBatch.mockResolvedValue({
      results: [
        {
          index: 0,
          name: 'World Tour',
          status: 'existing' as const,
          code: 'TOUR_CONFIRMATION_REQUIRED',
          entity: { id: TOUR_ID, name: 'World Tour' },
          candidates: [],
        },
        {
          index: 1,
          name: 'Tour',
          status: 'ambiguous' as const,
          code: 'TOUR_AMBIGUOUS',
          candidates: [{ id: TOUR_ID, name: 'World Tour' }],
        },
      ],
    });
    const response = await service.inspectBatch({
      tours: [{ name: 'World Tour' }, { name: 'Tour' }],
    });
    expect(toursService.resolveBatch).toHaveBeenCalledTimes(1);
    expect(toursService.resolveBatch).toHaveBeenCalledWith([
      'World Tour',
      'Tour',
    ]);
    expect(response.tours.results[0]).toMatchObject({
      status: 'existing',
      code: 'TOUR_CONFIRMATION_REQUIRED',
      entity: { id: TOUR_ID },
    });
    expect(response.tours.results[1]).toMatchObject({
      status: 'ambiguous',
      code: 'TOUR_AMBIGUOUS',
    });
  });

  it('resolves venues through localityIndex with a single grouped query', async () => {
    const localityInput = { name: 'Madrid', countryId: COUNTRY_ID };
    localitiesService.inspectBatch.mockResolvedValue({
      results: [existingLocalityResult(0, localityInput)],
    });
    venuesService.resolveBatch.mockResolvedValue({
      results: [
        {
          index: 0,
          name: 'La Riviera',
          localityId: LOCALITY_ID,
          venue: { id: VENUE_ID, name: 'La Riviera' },
          status: 'existing' as const,
          candidates: [],
        },
        {
          index: 1,
          name: 'Unknown Hall',
          localityId: LOCALITY_ID,
          venue: null,
          status: 'new' as const,
          candidates: [],
        },
      ],
    });
    const response = await service.inspectBatch({
      localities: [localityInput],
      venues: [
        { name: 'La Riviera', localityIndex: 0 },
        { name: 'Unknown Hall', localityIndex: 0 },
      ],
    });
    expect(venuesService.resolveBatch).toHaveBeenCalledTimes(1);
    expect(venuesService.resolveBatch).toHaveBeenCalledWith({
      venues: [
        { name: 'La Riviera', localityId: LOCALITY_ID },
        { name: 'Unknown Hall', localityId: LOCALITY_ID },
      ],
    });
    expect(response.venues.results[0]).toEqual({
      index: 0,
      name: 'La Riviera',
      localityIndex: 0,
      localityId: LOCALITY_ID,
      venue: { id: VENUE_ID, name: 'La Riviera' },
      entity: { id: VENUE_ID, name: 'La Riviera' },
      status: 'existing',
      candidates: [],
    });
    expect(response.venues.results[1]).toMatchObject({
      index: 1,
      localityId: LOCALITY_ID,
      status: 'new',
      venue: null,
    });
  });

  it.each([
    ['new', 'VENUE_LOCALITY_NEW'],
    ['ambiguous', 'VENUE_LOCALITY_AMBIGUOUS'],
    ['invalid', 'VENUE_LOCALITY_INVALID'],
  ])(
    'never inspects a venue against the catalog when its locality is %s',
    async (localityStatus, code) => {
      const input = { name: 'Madrid', countryId: COUNTRY_ID };
      localitiesService.inspectBatch.mockResolvedValue({
        results: [{ index: 0, input, status: localityStatus, candidates: [] }],
      });
      const response = await service.inspectBatch({
        localities: [input],
        venues: [{ name: 'La Riviera', localityIndex: 0 }],
      });
      expect(venuesService.resolveBatch).not.toHaveBeenCalled();
      expect(response.venues.results[0]).toEqual({
        index: 0,
        name: 'La Riviera',
        localityIndex: 0,
        localityId: null,
        venue: null,
        entity: null,
        status: 'unresolved',
        code,
        candidates: [],
      });
    },
  );

  it('marks venues with an out-of-range localityIndex as unresolved', async () => {
    const input = { name: 'Madrid', countryId: COUNTRY_ID };
    localitiesService.inspectBatch.mockResolvedValue({
      results: [existingLocalityResult(0, input)],
    });
    const response = await service.inspectBatch({
      localities: [input],
      venues: [{ name: 'La Riviera', localityIndex: 5 }],
    });
    expect(venuesService.resolveBatch).not.toHaveBeenCalled();
    expect(response.venues.results[0]).toMatchObject({
      status: 'unresolved',
      code: 'VENUE_LOCALITY_INDEX_INVALID',
      venue: null,
      entity: null,
    });
  });

  it('coordinates every collection in dependency order', async () => {
    const localityInput = { name: 'Madrid', countryId: COUNTRY_ID };
    localitiesService.inspectBatch.mockResolvedValue({
      results: [existingLocalityResult(0, localityInput)],
    });
    artistCatalogService.inspectExactNames.mockResolvedValue([
      { status: 'new' as const, candidates: [] },
    ]);
    venuesService.resolveBatch.mockResolvedValue({
      results: [
        {
          index: 0,
          name: 'La Riviera',
          localityId: LOCALITY_ID,
          venue: null,
          status: 'new' as const,
          candidates: [],
        },
      ],
    });
    toursService.resolveBatch.mockResolvedValue({
      results: [
        { index: 0, name: 'Tour', status: 'new' as const, candidates: [] },
      ],
    });
    const response = await service.inspectBatch({
      localities: [localityInput],
      artists: [{ name: 'Metallica' }],
      venues: [{ name: 'La Riviera', localityIndex: 0 }],
      tours: [{ name: 'Tour' }],
    });
    const order = [
      localitiesService.inspectBatch.mock.invocationCallOrder[0],
      artistCatalogService.inspectExactNames.mock.invocationCallOrder[0],
      venuesService.resolveBatch.mock.invocationCallOrder[0],
      toursService.resolveBatch.mock.invocationCallOrder[0],
    ];
    expect([...order].sort((left, right) => left - right)).toEqual(order);
    expect(response.localities.results).toHaveLength(1);
    expect(response.artists.results).toHaveLength(1);
    expect(response.venues.results).toHaveLength(1);
    expect(response.tours.results).toHaveLength(1);
  });

  it('issues one grouped query per collection for a representative batch', async () => {
    const size = 100;
    const localityInputs = Array.from({ length: size }, (_, index) => ({
      name: `City ${index}`,
      countryId: COUNTRY_ID,
    }));
    localitiesService.inspectBatch.mockResolvedValue({
      results: localityInputs.map((input, index) => ({
        ...existingLocalityResult(index, input),
        locality: {
          id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
          name: input.name,
          province: null,
          country: { id: COUNTRY_ID, name: 'España' },
          administrativeRegion: { id: REGION_ID, name: 'Madrid' },
        },
      })),
    });
    artistCatalogService.inspectExactNames.mockResolvedValue(
      Array.from({ length: size }, () => ({
        status: 'new' as const,
        candidates: [],
      })),
    );
    venuesService.resolveBatch.mockImplementation(({ venues }) => ({
      results: venues.map((venue: { name: string }, index: number) => ({
        index,
        name: venue.name,
        venue: null,
        status: 'new' as const,
        candidates: [],
      })),
    }));
    toursService.resolveBatch.mockResolvedValue({
      results: Array.from({ length: size }, (_, index) => ({
        index,
        name: `Tour ${index}`,
        status: 'new' as const,
        candidates: [],
      })),
    });
    const response = await service.inspectBatch({
      localities: localityInputs,
      artists: Array.from({ length: size }, (_, index) => ({
        name: `Band ${index}`,
      })),
      venues: Array.from({ length: size }, (_, index) => ({
        name: `Hall ${index}`,
        localityIndex: index,
      })),
      tours: Array.from({ length: size }, (_, index) => ({
        name: `Tour ${index}`,
      })),
    });
    expect(localitiesService.inspectBatch).toHaveBeenCalledTimes(1);
    expect(artistCatalogService.inspectExactNames).toHaveBeenCalledTimes(1);
    expect(venuesService.resolveBatch).toHaveBeenCalledTimes(1);
    expect(toursService.resolveBatch).toHaveBeenCalledTimes(1);
    expect(response.artists.results).toHaveLength(size);
    expect(response.venues.results).toHaveLength(size);
    expect(response.artists.results[99]).toMatchObject({
      index: 99,
      name: 'Band 99',
    });
  });

  it('propagates infrastructure failures instead of reporting new', async () => {
    localitiesService.inspectBatch.mockRejectedValue(
      new Error('database unavailable'),
    );
    await expect(
      service.inspectBatch({
        localities: [{ name: 'Madrid', countryId: COUNTRY_ID }],
      }),
    ).rejects.toThrow('database unavailable');
    localitiesService.inspectBatch.mockResolvedValue({ results: [] });
    venuesService.resolveBatch.mockRejectedValue(
      new Error('venue lookup failed'),
    );
    const localityInput = { name: 'Madrid', countryId: COUNTRY_ID };
    localitiesService.inspectBatch.mockResolvedValue({
      results: [existingLocalityResult(0, localityInput)],
    });
    await expect(
      service.inspectBatch({
        localities: [localityInput],
        venues: [{ name: 'La Riviera', localityIndex: 0 }],
      }),
    ).rejects.toThrow('venue lookup failed');
  });

  it('validates batch sizes and rejects unknown properties', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    const transform = (body: object) =>
      pipe.transform(body, { type: 'body', metatype: InspectBatchDto });
    const locality = { name: 'Madrid', countryId: COUNTRY_ID };
    await expect(
      transform({
        localities: Array.from({ length: MAX_INSPECT_BATCH_ITEMS }, () => ({
          ...locality,
        })),
        artists: Array.from({ length: MAX_INSPECT_BATCH_ITEMS }, () => ({
          name: 'Metallica',
        })),
        venues: Array.from({ length: MAX_INSPECT_BATCH_ITEMS }, () => ({
          name: 'La Riviera',
          localityIndex: 0,
        })),
        tours: Array.from({ length: MAX_INSPECT_BATCH_ITEMS }, () => ({
          name: 'Tour',
        })),
      }),
    ).resolves.toBeInstanceOf(InspectBatchDto);
    await expect(
      transform({
        artists: Array.from({ length: MAX_INSPECT_BATCH_ITEMS + 1 }, () => ({
          name: 'Metallica',
        })),
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      transform({ venues: [{ name: 'La Riviera' }] }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      transform({ artists: [{ name: 'Metallica', unknown: true }] }),
    ).rejects.toMatchObject({ status: 400 });
  });
});
