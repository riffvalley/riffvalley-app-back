import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Version, VersionStatus } from '../entities/version.entity';
import {
  ChangeType,
  DevState,
  Priority,
  VersionItem,
} from '../entities/version-item.entity';
import { VersionsService } from '../versions.service';

type VersionsRepository = Pick<
  Repository<Version>,
  'create' | 'find' | 'findOne' | 'findAndCount' | 'save' | 'remove'
>;

type VersionItemsRepository = Pick<
  Repository<VersionItem>,
  'create' | 'find' | 'findOne' | 'save' | 'remove'
>;

describe('VersionsService', () => {
  let service: VersionsService;
  let versionsRepository: jest.Mocked<VersionsRepository>;

  beforeEach(async () => {
    versionsRepository = {
      create: jest.fn(),
      find: jest.fn(),
      findOne: jest.fn(),
      findAndCount: jest.fn(),
      save: jest.fn(),
      remove: jest.fn(),
    };
    const versionItemsRepository: jest.Mocked<VersionItemsRepository> = {
      create: jest.fn(),
      find: jest.fn(),
      findOne: jest.fn(),
      save: jest.fn(),
      remove: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        VersionsService,
        { provide: getRepositoryToken(Version), useValue: versionsRepository },
        {
          provide: getRepositoryToken(VersionItem),
          useValue: versionItemsRepository,
        },
      ],
    }).compile();

    service = module.get<VersionsService>(VersionsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('uses the Version repository for findAll', async () => {
    const versions: Version[] = [];
    versionsRepository.find.mockResolvedValue(versions);

    await expect(service.findAll()).resolves.toBe(versions);
    expect(versionsRepository.find).toHaveBeenCalledWith({
      order: { releaseDate: 'DESC', createdAt: 'DESC' },
    });
  });

  it('returns only active production versions and projects public item fields', async () => {
    const version = Object.assign(new Version(), {
      id: 'version-1',
      version: '1.2.3',
      releaseDate: new Date('2026-11-30T00:00:00.000Z'),
      notes: 'Public notes',
      link: 'https://example.test/release',
      items: [
        Object.assign(new VersionItem(), {
          id: 'item-1',
          type: ChangeType.FEAT,
          description: 'Public feature',
          scope: 'editorial-internal-label',
          priority: Priority.HIGH,
          branch: 'internal/release-branch',
          state: DevState.DONE,
          audience: 'internal',
          backUser: { id: 'internal-user' },
        }),
      ],
      createdAt: new Date('2026-11-30T00:00:00.000Z'),
      updatedAt: new Date('2026-11-30T00:00:00.000Z'),
      isActive: true,
      publishedAt: new Date('2026-11-30T00:00:00.000Z'),
      status: VersionStatus.EN_PRODUCCION,
    });
    versionsRepository.find.mockResolvedValue([version]);

    const response = await service.findPublic();
    expect(response).toEqual([
      expect.objectContaining({
        id: 'version-1',
        version: '1.2.3',
        items: [
          {
            id: 'item-1',
            type: ChangeType.FEAT,
            description: 'Public feature',
          },
        ],
      }),
    ]);
    expect(versionsRepository.find).toHaveBeenCalledWith({
      where: { isActive: true, status: VersionStatus.EN_PRODUCCION },
      order: { publishedAt: 'DESC', releaseDate: 'DESC', createdAt: 'DESC' },
    });
    expect(response[0]?.items[0]).not.toHaveProperty('branch');
    expect(response[0]?.items[0]).not.toHaveProperty('state');
    expect(response[0]?.items[0]).not.toHaveProperty('priority');
    expect(response[0]?.items[0]).not.toHaveProperty('scope');
    expect(response[0]?.items[0]).not.toHaveProperty('audience');
    expect(response[0]?.items[0]).not.toHaveProperty('backUser');
    expect(response[0]).not.toHaveProperty('status');
    expect(response[0]).not.toHaveProperty('isActive');
    expect(response[0]).not.toHaveProperty('updatedAt');
  });

  it('preserves Patch Notes pagination fields while projecting production items', async () => {
    const version = Object.assign(new Version(), {
      id: 'version-2',
      version: '2.0.0',
      releaseDate: undefined,
      notes: 'Notes',
      link: undefined,
      items: [
        Object.assign(new VersionItem(), {
          id: 'item-2',
          type: ChangeType.FIX,
          description: 'Fix',
          branch: 'internal/fix-branch',
        }),
      ],
      createdAt: new Date('2026-11-30T00:00:00.000Z'),
      updatedAt: new Date('2026-11-30T00:00:00.000Z'),
      isActive: false,
      publishedAt: undefined,
      status: VersionStatus.EN_PRODUCCION,
    });
    versionsRepository.findAndCount.mockResolvedValue([[version], 1]);

    const response = await service.findProductionPaginated(1, 9);
    expect(response).toEqual({
      data: [
        expect.objectContaining({
          id: 'version-2',
          version: '2.0.0',
          notes: 'Notes',
          createdAt: version.createdAt,
          items: [{ id: 'item-2', type: ChangeType.FIX, description: 'Fix' }],
        }),
      ],
      total: 1,
      page: 1,
      limit: 9,
      totalPages: 1,
    });
    expect(versionsRepository.findAndCount).toHaveBeenCalledWith({
      where: { status: VersionStatus.EN_PRODUCCION },
      order: { publishedAt: 'DESC', releaseDate: 'DESC', createdAt: 'DESC' },
      take: 9,
      skip: 0,
    });
    expect(response.data[0]).not.toHaveProperty('status');
    expect(response.data[0]).not.toHaveProperty('isActive');
    expect(response.data[0]?.items[0]).not.toHaveProperty('branch');
  });

  it('updates publishedAt using the existing date conversion', async () => {
    const version: Version = {
      id: 'v1',
      version: '1.0.0',
      releaseDate: undefined,
      notes: undefined,
      link: undefined,
      items: [],
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      isActive: false,
      publishedAt: undefined,
      status: VersionStatus.EN_DESARROLLO,
    };
    versionsRepository.findOne.mockResolvedValue(version);

    await service.update('v1', { publishedAt: '2026-10-22T12:30:00.000Z' });

    expect(version.publishedAt).toEqual(new Date('2026-10-22T12:30:00.000Z'));
    expect(versionsRepository.save).toHaveBeenCalledWith(version);
  });
});
