import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { META_MINIMUM_ROLE } from '../../identity/auth/decorators/role-protected.decorator';
import { ArtistCatalogService } from '../../catalog/artists/catalog/artist-catalog.service';
import { ArtistsModule } from '../../catalog/artists/artists.module';
import { ToursModule } from '../../catalog/tours/tours.module';
import { ToursService } from '../../catalog/tours/tours.service';
import { LocalitiesService } from '../../catalog/venues/localities/localities.service';
import { VenuesModule } from '../../catalog/venues/venues.module';
import { VenuesService } from '../../catalog/venues/venues.service';
import { ImportsController } from '../imports.controller';
import { ImportsModule } from '../imports.module';
import { ImportsService } from '../imports.service';

describe('ImportsController inspect-batch route', () => {
  const inspectBatch = ImportsController.prototype.inspectBatch;

  it('exposes POST /imports/inspect-batch as a public read route', () => {
    expect(Reflect.getMetadata(PATH_METADATA, ImportsController)).toBe(
      'imports',
    );
    expect(Reflect.getMetadata(PATH_METADATA, inspectBatch)).toBe(
      'inspect-batch',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, inspectBatch)).toBe(1);
    expect(
      Reflect.getMetadata(META_MINIMUM_ROLE, inspectBatch),
    ).toBeUndefined();
    expect(Reflect.getMetadata(GUARDS_METADATA, inspectBatch)).toBeUndefined();
  });

  it('delegates to the orchestration service without altering the payload', async () => {
    const body = { artists: [{ name: 'Metallica' }] };
    const moduleRef = await Test.createTestingModule({
      providers: [
        ImportsService,
        {
          provide: LocalitiesService,
          useValue: {
            inspectBatch: jest.fn().mockResolvedValue({ results: [] }),
          },
        },
        {
          provide: ArtistCatalogService,
          useValue: {
            inspectExactNames: jest
              .fn()
              .mockResolvedValue([{ status: 'new' as const, candidates: [] }]),
          },
        },
        {
          provide: VenuesService,
          useValue: { resolveBatch: jest.fn() },
        },
        {
          provide: ToursService,
          useValue: {
            resolveBatch: jest.fn().mockResolvedValue({ results: [] }),
          },
        },
      ],
    }).compile();
    const controller = new ImportsController(moduleRef.get(ImportsService));
    const response = await controller.inspectBatch(body);
    expect(response.artists.results).toHaveLength(1);
    expect(response.artists.results[0]).toMatchObject({
      index: 0,
      name: 'Metallica',
      status: 'new',
    });
    await moduleRef.close();
  });

  it('wires only the catalog read modules without extra providers', () => {
    expect(Reflect.getMetadata('imports', ImportsModule)).toEqual([
      ArtistsModule,
      ToursModule,
      VenuesModule,
    ]);
    const providers = Reflect.getMetadata(
      'providers',
      ImportsModule,
    ) as unknown[];
    expect(providers).toHaveLength(1);
  });
});
