import { Test, TestingModule } from '@nestjs/testing';
import { Repository } from 'typeorm';
import { VersionsService } from '../versions.service';
import { Version, VersionStatus } from '../entities/version.entity';
import {
  ChangeType,
  VersionItem,
  DevState,
  Priority,
} from '../entities/version-item.entity';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException } from '@nestjs/common';
import { CreateVersionItemDto } from '../dto/create-version-item.dto';
import { Audience } from '../../audience/audience';
import { CreateInternalVersionItemDto } from '../dto/create-internal-version-item.dto';
import { InternalArea } from '../../audience/internal-area';
import {
  InternalItemBoardState,
  InternalVersionItemsQueryDto,
} from '../dto/internal-version-items-query.dto';

type VersionsRepository = Pick<
  Repository<Version>,
  'create' | 'save' | 'findOne' | 'find' | 'remove'
>;

type VersionItemsRepository = Pick<
  Repository<VersionItem>,
  'create' | 'save' | 'findOne' | 'find' | 'remove'
>;

describe('VersionsService Logic', () => {
  let service: VersionsService;
  let versionsRepoMock: jest.Mocked<VersionsRepository>;
  let itemsRepoMock: jest.Mocked<VersionItemsRepository>;

  beforeEach(async () => {
    versionsRepoMock = {
      create: jest.fn(),
      save: jest.fn(),
      findOne: jest.fn(),
      find: jest.fn(),
      remove: jest.fn(),
    };
    itemsRepoMock = {
      create: jest.fn(),
      save: jest.fn(),
      findOne: jest.fn(),
      find: jest.fn(),
      remove: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        VersionsService,
        {
          provide: getRepositoryToken(Version),
          useValue: versionsRepoMock,
        },
        {
          provide: getRepositoryToken(VersionItem),
          useValue: itemsRepoMock,
        },
      ],
    }).compile();

    service = module.get<VersionsService>(VersionsService);
  });

  it('should not create a new version if one is already in development', async () => {
    versionsRepoMock.findOne.mockResolvedValue(
      Object.assign(new Version(), {
        status: VersionStatus.EN_DESARROLLO,
      }),
    );

    await expect(service.create({ version: '1.0.1' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('should not release a version with pending items', async () => {
    const version = Object.assign(new Version(), {
      id: 'v1',
      status: VersionStatus.EN_DESARROLLO,
      items: [
        Object.assign(new VersionItem(), { id: 'i1', state: DevState.TODO }),
      ],
    });
    versionsRepoMock.findOne.mockResolvedValue(version);

    await expect(
      service.update('v1', { status: VersionStatus.EN_PRODUCCION }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should not delete a production version', async () => {
    const version = Object.assign(new Version(), {
      id: 'v1',
      status: VersionStatus.EN_PRODUCCION,
    });
    versionsRepoMock.findOne.mockResolvedValue(version);

    await expect(service.remove('v1')).rejects.toThrow(BadRequestException);
  });

  it('should create an independent item with TODO state', async () => {
    const dto: CreateVersionItemDto = {
      type: ChangeType.FEAT,
      description: 'Independent item',
      branch: 'feat/independent',
      state: DevState.IN_PROGRESS, // Should be ignored/overridden if logic enforces TODO
    };

    itemsRepoMock.create.mockImplementation((item) =>
      Object.assign(new VersionItem(), item),
    );
    itemsRepoMock.save.mockImplementation(async (item) =>
      Object.assign(new VersionItem(), item, { id: 'i1' }),
    );

    const result = await service.createItem(dto);

    expect(result.version).toBeNull();
    expect(result.state).toBe(DevState.TODO);
    expect(result.audience).toBe(Audience.PUBLIC);
    expect(itemsRepoMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ audience: Audience.PUBLIC }),
    );
  });

  it('creates a public backlog item without a branch and persists its priority', async () => {
    itemsRepoMock.create.mockImplementation((item) =>
      Object.assign(new VersionItem(), item),
    );
    itemsRepoMock.save.mockImplementation(async (item) =>
      Object.assign(new VersionItem(), item, { id: 'public-backlog' }),
    );

    const result = await service.createItem({
      type: ChangeType.FEAT,
      description: 'Public work without a branch',
      priority: Priority.HIGH,
    });

    expect(result.audience).toBe(Audience.PUBLIC);
    expect(result.state).toBe(DevState.TODO);
    expect(result.branch).toBeNull();
    expect(result.priority).toBe(Priority.HIGH);
    expect(itemsRepoMock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: Audience.PUBLIC,
        branch: null,
        priority: Priority.HIGH,
        state: DevState.TODO,
      }),
    );
  });

  it('rejects suggestion priority for new public items', async () => {
    await expect(
      service.createItem({
        type: ChangeType.FEAT,
        description: 'New item cannot use historical priority',
        priority: Priority.SUGGESTION,
      }),
    ).rejects.toThrow(BadRequestException);
    expect(itemsRepoMock.save).not.toHaveBeenCalled();
  });

  it('creates a public item directly in the development version without a branch', async () => {
    const development = Object.assign(new Version(), {
      id: 'dev-version',
      status: VersionStatus.EN_DESARROLLO,
    });
    versionsRepoMock.findOne.mockResolvedValue(development);
    itemsRepoMock.create.mockImplementation((item) =>
      Object.assign(new VersionItem(), item),
    );
    itemsRepoMock.save.mockImplementation(async (item) =>
      Object.assign(new VersionItem(), item),
    );

    const result = await service.createItem(
      {
        type: ChangeType.FIX,
        description: 'Development work',
        priority: Priority.LOW,
      },
      development.id,
    );

    expect(result.audience).toBe(Audience.PUBLIC);
    expect(result.version).toBe(development);
    expect(result.branch).toBeNull();
    expect(result.priority).toBe(Priority.LOW);
  });

  it('requires a branch for a newly created public item outside todo', async () => {
    versionsRepoMock.findOne.mockResolvedValue(
      Object.assign(new Version(), {
        id: 'dev-version',
        status: VersionStatus.EN_DESARROLLO,
      }),
    );
    await expect(
      service.createItem(
        {
          type: ChangeType.FEAT,
          description: 'In progress without branch',
          state: DevState.IN_PROGRESS,
        },
        'dev-version',
      ),
    ).rejects.toThrow(BadRequestException);
    expect(itemsRepoMock.save).not.toHaveBeenCalled();
  });

  it('creates internal work without a version and fixes its audience and state', async () => {
    itemsRepoMock.create.mockImplementation((item) =>
      Object.assign(new VersionItem(), item),
    );
    itemsRepoMock.save.mockImplementation(async (item) =>
      Object.assign(new VersionItem(), item, { id: 'internal-backlog' }),
    );
    const dto: CreateInternalVersionItemDto = {
      type: ChangeType.DOCS,
      description: 'Internal documentation',
      internalArea: InternalArea.WIKI,
      priority: Priority.HIGH,
    };

    const result = await service.createInternalItem(dto);

    expect(result.audience).toBe(Audience.INTERNAL);
    expect(result.version).toBeNull();
    expect(result.branch).toBeNull();
    expect(result.state).toBe(DevState.TODO);
    expect(result.priority).toBe(Priority.HIGH);
    expect(result.internalArea).toBe(InternalArea.WIKI);
    expect(itemsRepoMock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: Audience.INTERNAL,
        internalArea: InternalArea.WIKI,
        version: null,
        branch: null,
        state: DevState.TODO,
        priority: Priority.HIGH,
      }),
    );
  });

  it('creates internal work linked to a supplied version', async () => {
    const version = Object.assign(new Version(), {
      id: 'version-1',
      status: VersionStatus.EN_PRODUCCION,
    });
    versionsRepoMock.findOne.mockResolvedValue(version);
    itemsRepoMock.create.mockImplementation((item) =>
      Object.assign(new VersionItem(), item),
    );
    itemsRepoMock.save.mockImplementation(async (item) =>
      Object.assign(new VersionItem(), item),
    );

    const result = await service.createInternalItem({
      type: ChangeType.FIX,
      description: 'Internal linked work',
      versionId: version.id,
      branch: 'internal/wiki-cleanup',
      backUserId: '00000000-0000-4000-8000-000000000001',
      frontUserId: '00000000-0000-4000-8000-000000000002',
    });

    expect(result.version).toBe(version);
    expect(result.audience).toBe(Audience.INTERNAL);
    expect(result.branch).toBe('internal/wiki-cleanup');
  });

  it('allows querying the internal board even without a development version', async () => {
    versionsRepoMock.findOne.mockResolvedValue(null);
    itemsRepoMock.find.mockResolvedValue([]);
    const result = await service.findDevStatus();

    expect(result.version).toBeNull();
    expect(result.backlog).toEqual([]);
    expect(itemsRepoMock.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ audience: Audience.PUBLIC }),
      }),
    );
  });

  it('rejects creation of a public item in a published version', async () => {
    versionsRepoMock.findOne.mockResolvedValue(
      Object.assign(new Version(), {
        id: 'published-version',
        status: VersionStatus.EN_PRODUCCION,
      }),
    );

    await expect(
      service.createItem(
        {
          type: ChangeType.FEAT,
          description: 'Must not change published content',
          branch: 'feat/blocked',
        },
        'published-version',
      ),
    ).rejects.toThrow(BadRequestException);
    expect(itemsRepoMock.save).not.toHaveBeenCalled();
  });

  it('rejects edits to public items in published versions', async () => {
    itemsRepoMock.findOne.mockResolvedValue(
      Object.assign(new VersionItem(), {
        id: 'published-item',
        audience: Audience.PUBLIC,
        branch: 'feat/released',
        state: DevState.DONE,
        version: Object.assign(new Version(), {
          id: 'published-version',
          status: VersionStatus.EN_PRODUCCION,
        }),
      }),
    );

    await expect(
      service.updateItem('published-item', { description: 'changed' }),
    ).rejects.toThrow(BadRequestException);
    expect(itemsRepoMock.save).not.toHaveBeenCalled();
  });

  it('rejects moving a public item into a published version', async () => {
    itemsRepoMock.findOne.mockResolvedValue(
      Object.assign(new VersionItem(), {
        id: 'draft-item',
        audience: Audience.PUBLIC,
        branch: 'feat/draft',
        state: DevState.TODO,
        version: Object.assign(new Version(), {
          id: 'draft-version',
          status: VersionStatus.EN_DESARROLLO,
        }),
      }),
    );
    versionsRepoMock.findOne.mockResolvedValue(
      Object.assign(new Version(), {
        id: 'published-version',
        status: VersionStatus.EN_PRODUCCION,
      }),
    );

    await expect(
      service.updateItem('draft-item', { version: 'published-version' }),
    ).rejects.toThrow(BadRequestException);
    expect(itemsRepoMock.save).not.toHaveBeenCalled();
  });

  it('rejects deleting a public item from a published version', async () => {
    itemsRepoMock.findOne.mockResolvedValue(
      Object.assign(new VersionItem(), {
        id: 'published-item',
        audience: Audience.PUBLIC,
        version: Object.assign(new Version(), {
          id: 'published-version',
          status: VersionStatus.EN_PRODUCCION,
        }),
      }),
    );

    await expect(service.removeItem('published-item')).rejects.toThrow(
      BadRequestException,
    );
    expect(itemsRepoMock.remove).not.toHaveBeenCalled();
  });

  it('edits internal administrative fields while keeping audience fixed', async () => {
    const item = Object.assign(new VersionItem(), {
      id: 'internal-item',
      audience: Audience.INTERNAL,
      internalArea: InternalArea.WIKI,
      state: DevState.TODO,
      version: null,
    });
    itemsRepoMock.findOne.mockResolvedValue(item);
    itemsRepoMock.save.mockImplementation(async (saved) =>
      Object.assign(new VersionItem(), saved),
    );

    const result = await service.updateInternalItem('internal-item', {
      description: 'Updated internal work',
      internalArea: InternalArea.CATALOG,
      priority: Priority.LOW,
      branch: null,
      versionId: null,
    });

    expect(result.audience).toBe(Audience.INTERNAL);
    expect(result.internalArea).toBe(InternalArea.CATALOG);
    expect(result.description).toBe('Updated internal work');
    expect(result.priority).toBe(Priority.LOW);
    expect(result.branch).toBeNull();
    expect(result.state).toBe(DevState.TODO);
  });

  it('preserves suggestion priority on an existing historical public item', async () => {
    const item = Object.assign(new VersionItem(), {
      id: 'legacy-suggestion',
      audience: Audience.PUBLIC,
      priority: Priority.SUGGESTION,
      state: DevState.TODO,
      version: null,
    });
    itemsRepoMock.findOne.mockResolvedValue(item);
    itemsRepoMock.save.mockImplementation(async (saved) =>
      Object.assign(new VersionItem(), saved),
    );

    const result = await service.updateItem('legacy-suggestion', {
      description: 'Edit legacy item without rewriting priority',
      priority: Priority.SUGGESTION,
    });

    expect(result.priority).toBe(Priority.SUGGESTION);
    expect(result.description).toBe(
      'Edit legacy item without rewriting priority',
    );
  });

  it('does not allow assigning suggestion priority to a non-historical item', async () => {
    itemsRepoMock.findOne.mockResolvedValue(
      Object.assign(new VersionItem(), {
        id: 'standard-item',
        audience: Audience.PUBLIC,
        priority: Priority.MEDIUM,
        state: DevState.TODO,
        version: null,
      }),
    );

    await expect(
      service.updateItem('standard-item', { priority: Priority.SUGGESTION }),
    ).rejects.toThrow(BadRequestException);
    expect(itemsRepoMock.save).not.toHaveBeenCalled();
  });

  it('should list independent items', async () => {
    itemsRepoMock.find.mockResolvedValue([
      Object.assign(new VersionItem(), { id: 'i1', version: null }),
    ]);
    const result = await service.listIndependentItems();
    expect(result).toHaveLength(1);
    expect(itemsRepoMock.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          version: expect.anything(),
          audience: Audience.PUBLIC,
        }),
      }),
    );
    expect(itemsRepoMock.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ audience: Audience.PUBLIC }),
      }),
    );
  });

  it('maps internal board states and filters the internal audience', async () => {
    itemsRepoMock.find.mockResolvedValue([]);
    const filters: InternalVersionItemsQueryDto = {
      state: InternalItemBoardState.IN_PROGRESS,
      internalArea: InternalArea.WIKI,
    };

    await service.listInternalItems(filters);

    expect(itemsRepoMock.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          audience: Audience.INTERNAL,
          state: expect.objectContaining({ _type: 'in' }),
          internalArea: InternalArea.WIKI,
        }),
        relations: ['version', 'backUser', 'frontUser'],
      }),
    );
  });

  it('should not allow updating state of independent item', async () => {
    const item = Object.assign(new VersionItem(), {
      id: 'i1',
      version: null,
      state: DevState.TODO,
    });
    itemsRepoMock.findOne.mockResolvedValue(item);

    await expect(
      service.updateItem('i1', { state: DevState.IN_PROGRESS }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should reset state to TODO when unassigning version', async () => {
    const item = Object.assign(new VersionItem(), {
      id: 'i1',
      version: Object.assign(new Version(), { id: 'v1' }),
      state: DevState.IN_PROGRESS,
    });
    itemsRepoMock.findOne.mockResolvedValue(item);
    itemsRepoMock.save.mockImplementation(async (item) =>
      Object.assign(new VersionItem(), item),
    );

    const result = await service.updateItem('i1', { version: null });

    expect(result.version).toBeNull();
    expect(result.state).toBe(DevState.TODO);
  });
});
