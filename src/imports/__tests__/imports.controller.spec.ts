import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { META_MINIMUM_ROLE } from '../../identity/auth/decorators/role-protected.decorator';
import { ValidRoles } from '../../identity/auth/interfaces/valid-roles';
import { ArtistsModule } from '../../catalog/artists/artists.module';
import { CatalogImportModule } from '../../catalog/import/catalog-import.module';
import { ImportRowReceiptsModule } from '../../catalog/import/receipts/import-row-receipts.module';
import { ToursModule } from '../../catalog/tours/tours.module';
import { VenuesModule } from '../../catalog/venues/venues.module';
import { AuthorizationModule } from '../../identity/authorization/authorization.module';
import { ImportsController } from '../imports.controller';
import { ImportsModule } from '../imports.module';
import { ImportsService } from '../imports.service';
import { User } from '../../identity/auth/entities/user.entity';
import { MaterializeBatchService } from '../materialize-batch.service';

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
        {
          provide: ImportsService,
          useValue: {
            inspectBatch: jest.fn().mockResolvedValue({ results: [] }),
          },
        },
        {
          provide: MaterializeBatchService,
          useValue: { materializeBatch: jest.fn() },
        },
      ],
    }).compile();
    const controller = new ImportsController(
      moduleRef.get(ImportsService),
      moduleRef.get(MaterializeBatchService),
    );
    const service = moduleRef.get(ImportsService);
    const response = await controller.inspectBatch(body);
    expect(service.inspectBatch).toHaveBeenCalledWith(body);
    expect(response).toEqual({ results: [] });
    await moduleRef.close();
  });

  it('wires the catalog modules plus the materialization providers', () => {
    expect(Reflect.getMetadata('imports', ImportsModule)).toEqual([
      ArtistsModule,
      ToursModule,
      VenuesModule,
      CatalogImportModule,
      ImportRowReceiptsModule,
      AuthorizationModule,
    ]);
    const providers = Reflect.getMetadata(
      'providers',
      ImportsModule,
    ) as unknown[];
    expect(providers).toHaveLength(2);
    expect(providers).toContain(ImportsService);
    expect(providers).toContain(MaterializeBatchService);
  });
});

describe('ImportsController materialize-batch route', () => {
  const materializeBatch = ImportsController.prototype.materializeBatch;

  it('exposes POST /imports/materialize-batch behind riffvalley role', () => {
    expect(Reflect.getMetadata(PATH_METADATA, materializeBatch)).toBe(
      'materialize-batch',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, materializeBatch)).toBe(1);
    expect(Reflect.getMetadata(META_MINIMUM_ROLE, materializeBatch)).toBe(
      ValidRoles.riffvalley,
    );
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      materializeBatch,
    ) as unknown[];
    expect(guards).toHaveLength(2);
  });

  it('delegates with the authenticated user id as editor', async () => {
    const dto = {
      batchId: '1ab1221b-5907-9070-d191-001821dd12c8',
      artists: [],
    };
    const user = { id: 'f80ff09f-37e5-7e5e-bf7f-ee0698bb90a6' };
    const moduleRef = await Test.createTestingModule({
      providers: [
        { provide: ImportsService, useValue: { inspectBatch: jest.fn() } },
        {
          provide: MaterializeBatchService,
          useValue: {
            materializeBatch: jest
              .fn()
              .mockResolvedValue({ batchId: dto.batchId }),
          },
        },
      ],
    }).compile();
    const controller = new ImportsController(
      moduleRef.get(ImportsService),
      moduleRef.get(MaterializeBatchService),
    );
    const service = moduleRef.get(MaterializeBatchService);
    const response = await controller.materializeBatch(dto, user as User);
    expect(service.materializeBatch).toHaveBeenCalledWith(user.id, dto);
    expect(response).toEqual({ batchId: dto.batchId });
    await moduleRef.close();
  });
});
