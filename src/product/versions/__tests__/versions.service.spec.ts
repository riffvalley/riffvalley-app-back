import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder } from 'typeorm';
import { Version, VersionStatus } from '../entities/version.entity';
import {
  ChangeType,
  DevState,
  Priority,
  VersionItem,
} from '../entities/version-item.entity';
import { VersionsService } from '../versions.service';
import { Audience } from '../../audience/audience';

type VersionsRepository = Pick<
  Repository<Version>,
  | 'create'
  | 'find'
  | 'findOne'
  | 'findAndCount'
  | 'createQueryBuilder'
  | 'save'
  | 'remove'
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
      createQueryBuilder: jest.fn(),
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

    await expect(service.findAll()).resolves.toEqual([]);
    expect(versionsRepository.find).toHaveBeenCalledWith({
      order: { releaseDate: 'DESC', createdAt: 'DESC' },
    });
  });

  it('projects historical suggestion priority as low without changing the loaded item', async () => {
    const historicalItem = Object.assign(new VersionItem(), {
      id: 'legacy-item',
      priority: Priority.SUGGESTION,
    });
    versionsRepository.findOne.mockResolvedValue(
      Object.assign(new Version(), {
        id: 'version-1',
        items: [historicalItem],
      }),
    );

    const version = await service.findOne('version-1');

    expect(version.items[0]?.priority).toBe(Priority.LOW);
    expect(historicalItem.priority).toBe(Priority.SUGGESTION);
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
          audience: Audience.PUBLIC,
          backUser: { id: 'internal-user' },
        }),
        Object.assign(new VersionItem(), {
          id: 'item-internal',
          type: ChangeType.FIX,
          description: 'Internal only',
          audience: Audience.INTERNAL,
        }),
      ],
      createdAt: new Date('2026-11-30T00:00:00.000Z'),
      updatedAt: new Date('2026-11-30T00:00:00.000Z'),
      isActive: true,
      publishedAt: new Date('2026-11-30T00:00:00.000Z'),
      status: VersionStatus.EN_PRODUCCION,
    });
    const queryBuilder = createPublicQueryBuilder([version]);
    versionsRepository.createQueryBuilder.mockReturnValue(queryBuilder);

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
    expect(versionsRepository.createQueryBuilder).toHaveBeenCalledWith(
      'version',
    );
    expect(queryBuilder.leftJoinAndSelect).toHaveBeenCalledWith(
      'version.items',
      'item',
      'item.audience = :audience',
      { audience: Audience.PUBLIC },
    );
    expect(queryBuilder.where).toHaveBeenCalledWith(
      'version.isActive = :isActive',
      { isActive: true },
    );
    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'version.status = :status',
      { status: VersionStatus.EN_PRODUCCION },
    );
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
          audience: Audience.PUBLIC,
        }),
        Object.assign(new VersionItem(), {
          id: 'item-internal',
          type: ChangeType.FEAT,
          description: 'Internal patch',
          audience: Audience.INTERNAL,
        }),
      ],
      createdAt: new Date('2026-11-30T00:00:00.000Z'),
      updatedAt: new Date('2026-11-30T00:00:00.000Z'),
      isActive: false,
      publishedAt: undefined,
      status: VersionStatus.EN_PRODUCCION,
    });
    const queryBuilder = createPublicQueryBuilder([version], 1);
    versionsRepository.createQueryBuilder.mockReturnValue(queryBuilder);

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
    expect(queryBuilder.leftJoinAndSelect).toHaveBeenCalledWith(
      'version.items',
      'item',
      'item.audience = :audience',
      { audience: Audience.PUBLIC },
    );
    expect(queryBuilder.take).toHaveBeenCalledWith(9);
    expect(queryBuilder.skip).toHaveBeenCalledWith(0);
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
    versionsRepository.save.mockResolvedValue(version);

    await service.update('v1', { publishedAt: '2026-10-22T12:30:00.000Z' });

    expect(version.publishedAt).toEqual(new Date('2026-10-22T12:30:00.000Z'));
    expect(versionsRepository.save).toHaveBeenCalledWith(version);
  });

  it('allows release when public items are complete and internal items are pending', async () => {
    const version = Object.assign(new Version(), {
      id: 'v-public-ready',
      status: VersionStatus.EN_DESARROLLO,
      items: [
        Object.assign(new VersionItem(), {
          audience: Audience.PUBLIC,
          state: DevState.DONE,
        }),
        Object.assign(new VersionItem(), {
          audience: Audience.INTERNAL,
          state: DevState.TODO,
        }),
      ],
    });
    versionsRepository.findOne.mockResolvedValue(version);
    versionsRepository.save.mockResolvedValue(version);

    await expect(
      service.update('v-public-ready', { status: VersionStatus.EN_PRODUCCION }),
    ).resolves.toEqual(
      expect.objectContaining({
        id: version.id,
        status: VersionStatus.EN_PRODUCCION,
        items: version.items,
      }),
    );
    expect(version.status).toBe(VersionStatus.EN_PRODUCCION);
    expect(versionsRepository.save).toHaveBeenCalledWith(version);
  });

  it('rejects release when there are no public items', async () => {
    const version = Object.assign(new Version(), {
      id: 'v-internal-only',
      status: VersionStatus.EN_DESARROLLO,
      items: [
        Object.assign(new VersionItem(), {
          audience: Audience.INTERNAL,
          state: DevState.DONE,
        }),
      ],
    });
    versionsRepository.findOne.mockResolvedValue(version);

    await expect(
      service.update('v-internal-only', {
        status: VersionStatus.EN_PRODUCCION,
      }),
    ).rejects.toThrow('Cannot release a version without public items.');
    expect(versionsRepository.save).not.toHaveBeenCalled();
  });

  it('rejects release when any public item is pending', async () => {
    const version = Object.assign(new Version(), {
      id: 'v-public-pending',
      status: VersionStatus.EN_DESARROLLO,
      items: [
        Object.assign(new VersionItem(), {
          audience: Audience.PUBLIC,
          state: DevState.IN_PROGRESS,
        }),
        Object.assign(new VersionItem(), {
          audience: Audience.INTERNAL,
          state: DevState.TODO,
        }),
      ],
    });
    versionsRepository.findOne.mockResolvedValue(version);

    await expect(
      service.update('v-public-pending', {
        status: VersionStatus.EN_PRODUCCION,
      }),
    ).rejects.toThrow('Cannot release version with pending public items.');
    expect(versionsRepository.save).not.toHaveBeenCalled();
  });
});

function createPublicQueryBuilder(
  versions: Version[],
  total = versions.length,
): SelectQueryBuilder<Version> {
  return Object.assign(Object.create(null) as SelectQueryBuilder<Version>, {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(versions),
    getManyAndCount: jest.fn().mockResolvedValue([versions, total]),
  });
}
