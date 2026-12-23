import {
  DataSource,
  EntityManager,
  Repository,
  SelectQueryBuilder,
} from 'typeorm';
import { User } from '../../../identity/auth/entities/user.entity';
import {
  Suggestion,
  SuggestionCategory,
  SuggestionType,
  SuggestionStatus,
} from '../entities/suggestion.entity';
import { SuggestionsService } from '../suggestions.service';
import { VersionItem } from '../../versions/entities/version-item.entity';
import { Audience } from '../../audience/audience';
import { BadRequestException } from '@nestjs/common';
import { InternalArea } from '../../audience/internal-area';

describe('SuggestionsService category behavior', () => {
  it('rejects linking a public report to an internal item', async () => {
    const { service, repository, versionItemRepository } =
      createSuggestionsService();
    const suggestion = Object.assign(new Suggestion(), {
      id: 'public-report',
      audience: Audience.PUBLIC,
      status: SuggestionStatus.IN_PROGRESS,
    });
    const internalItem = Object.assign(new VersionItem(), {
      id: 'internal-item',
      audience: Audience.INTERNAL,
    });
    jest.spyOn(service, 'findOne').mockResolvedValue(suggestion);
    jest
      .spyOn(versionItemRepository, 'findOneBy')
      .mockResolvedValue(internalItem);
    const save = jest.spyOn(repository, 'save');

    await expect(
      service.markDone('public-report', { versionItemId: 'internal-item' }),
    ).rejects.toThrow(BadRequestException);
    expect(save).not.toHaveBeenCalled();
  });

  it('preserves a valid internal report to internal item association', async () => {
    const { service, repository, versionItemRepository } =
      createSuggestionsService();
    const suggestion = Object.assign(new Suggestion(), {
      id: 'internal-report',
      audience: Audience.INTERNAL,
      status: SuggestionStatus.IN_PROGRESS,
      versionItem: null,
    });
    const internalItem = Object.assign(new VersionItem(), {
      id: 'internal-item',
      audience: Audience.INTERNAL,
    });
    jest.spyOn(service, 'findOne').mockResolvedValue(suggestion);
    jest
      .spyOn(versionItemRepository, 'findOneBy')
      .mockResolvedValue(internalItem);
    jest.spyOn(repository, 'save').mockResolvedValue(suggestion);

    await expect(
      service.markDone('internal-report', { versionItemId: 'internal-item' }),
    ).resolves.toBe(suggestion);
    expect(suggestion.versionItem).toBe(internalItem);
    expect(repository.save).toHaveBeenCalledWith(suggestion);
  });

  it('persists the selected category for a categorized suggestion or bug', async () => {
    const { service, repository } = createSuggestionsService();
    const user = Object.assign(new User(), { id: 'user-1' });
    const suggestion = Object.assign(new Suggestion(), {
      id: 'suggestion-1',
      audience: Audience.PUBLIC,
      category: SuggestionCategory.EVENTS,
      user,
      versionItem: Object.assign(new VersionItem(), {
        id: 'internal-item',
        type: 'feat',
        description: 'Private item content',
        audience: Audience.INTERNAL,
        branch: 'internal/private-branch',
      }),
    });
    jest.spyOn(repository, 'create').mockReturnValue(suggestion);
    jest.spyOn(repository, 'save').mockResolvedValue(suggestion);

    await expect(
      service.create(
        {
          title: 'Festival filter',
          description: 'Add a festival filter',
          type: SuggestionType.BUG,
          category: SuggestionCategory.EVENTS,
        },
        user,
      ),
    ).resolves.toMatchObject({
      id: 'suggestion-1',
      category: SuggestionCategory.EVENTS,
      versionItemId: null,
      versionItem: null,
    });
    expect(repository.create).toHaveBeenCalledWith({
      title: 'Festival filter',
      description: 'Add a festival filter',
      type: SuggestionType.BUG,
      category: SuggestionCategory.EVENTS,
      audience: Audience.PUBLIC,
      user,
    });
    expect(repository.save).toHaveBeenCalledWith(suggestion);
    const publicResponse = await service.create(
      {
        title: 'Public feedback',
        description: 'Public text',
      },
      user,
    );
    expect(publicResponse).not.toHaveProperty('audience');
    expect(publicResponse).not.toHaveProperty('internalArea');
    expect(publicResponse.user).not.toHaveProperty('password');
    expect(publicResponse.versionItem).toBeNull();
  });

  it('creates an internal report with server-selected audience and a minimal response', async () => {
    const { service, repository } = createSuggestionsService();
    const user = Object.assign(new User(), { id: 'editor-1' });
    const suggestion = Object.assign(new Suggestion(), {
      id: 'internal-report-1',
      title: 'Update the importer',
      description: 'Handle this source internally',
      type: SuggestionType.SUGGESTION,
      audience: Audience.INTERNAL,
      internalArea: InternalArea.IMPORTERS,
      category: null,
      status: SuggestionStatus.IN_PROGRESS,
      userId: user.id,
      user,
      createdAt: new Date('2026-12-01T10:00:00.000Z'),
      updatedAt: new Date('2026-12-01T10:00:00.000Z'),
    });
    jest.spyOn(repository, 'create').mockReturnValue(suggestion);
    jest.spyOn(repository, 'save').mockResolvedValue(suggestion);

    await expect(
      service.createInternal(
        {
          title: suggestion.title,
          description: suggestion.description,
          internalArea: InternalArea.IMPORTERS,
        },
        user,
      ),
    ).resolves.toEqual({
      id: suggestion.id,
      title: suggestion.title,
      description: suggestion.description,
      type: suggestion.type,
      internalArea: InternalArea.IMPORTERS,
      status: SuggestionStatus.IN_PROGRESS,
      priority: suggestion.priority,
      userId: user.id,
      createdAt: suggestion.createdAt,
      updatedAt: suggestion.updatedAt,
    });

    expect(repository.create).toHaveBeenCalledWith({
      title: suggestion.title,
      description: suggestion.description,
      type: undefined,
      priority: undefined,
      audience: Audience.INTERNAL,
      internalArea: InternalArea.IMPORTERS,
      category: null,
      user,
    });
  });

  it('rejects a public category when updating an internal report', async () => {
    const { service, repository } = createSuggestionsService();
    const suggestion = Object.assign(new Suggestion(), {
      id: 'internal-report-2',
      audience: Audience.INTERNAL,
      category: null,
    });
    jest.spyOn(service, 'findOne').mockResolvedValue(suggestion);
    const save = jest.spyOn(repository, 'save');

    await expect(
      service.update('internal-report-2', {
        category: SuggestionCategory.EVENTS,
      }),
    ).rejects.toThrow(BadRequestException);
    expect(save).not.toHaveBeenCalled();
    expect(suggestion.audience).toBe(Audience.INTERNAL);
  });

  it('rejects the shared other ID as an internal Suggestion public category', async () => {
    const { service, repository } = createSuggestionsService();
    const suggestion = Object.assign(new Suggestion(), {
      id: 'internal-report-other',
      audience: Audience.INTERNAL,
      internalArea: InternalArea.OTHER,
      category: null,
    });
    jest.spyOn(service, 'findOne').mockResolvedValue(suggestion);
    const save = jest.spyOn(repository, 'save').mockResolvedValue(suggestion);

    await expect(
      service.update('internal-report-other', {
        category: SuggestionCategory.OTHER,
      }),
    ).rejects.toThrow(BadRequestException);
    expect(save).not.toHaveBeenCalled();
    expect(suggestion.category).toBeNull();
  });

  it('does not expose a loaded internal item through a public own-report response', async () => {
    const { service, repository, countQuery } = createSuggestionsService();
    const suggestion = Object.assign(new Suggestion(), {
      id: 'public-report-with-invalid-relation',
      audience: Audience.PUBLIC,
      userId: 'user-1',
      versionItemId: 'internal-item',
      versionItem: Object.assign(new VersionItem(), {
        id: 'internal-item',
        type: 'feat',
        description: 'Private item content',
        audience: Audience.INTERNAL,
        internalArea: InternalArea.WIKI,
      }),
    });
    jest.spyOn(repository, 'find').mockResolvedValue([suggestion]);
    countQuery.getRawMany.mockResolvedValue([]);
    const user = Object.assign(new User(), { id: 'user-1' });

    const response = await service.findByUser(user, {});

    expect(response.data[0]?.versionItemId).toBeNull();
    expect(response.data[0]?.versionItem).toBeNull();
    expect(JSON.stringify(response)).not.toContain('Private item content');
    expect(JSON.stringify(response)).not.toContain('internalArea');
  });

  it('isolates an editor internal query and counts to the session identity', async () => {
    const { service, repository, countQuery } = createSuggestionsService();
    const privateSuggestion = Object.assign(new Suggestion(), {
      id: 'own-internal',
      audience: Audience.INTERNAL,
      userId: 'editor-1',
      title: 'Private report',
      versionItem: Object.assign(new VersionItem(), {
        branch: 'private/branch',
        responsibleId: 'private-responsible',
      }),
    });
    jest.spyOn(repository, 'find').mockResolvedValue([privateSuggestion]);
    countQuery.getRawMany.mockResolvedValue([
      { status: SuggestionStatus.IN_PROGRESS, count: '2' },
    ]);
    const user = Object.assign(new User(), { id: 'editor-1' });

    const result = await service.findInternalByUser(user, {
      type: SuggestionType.BUG,
      internalArea: InternalArea.WIKI,
    });

    expect(result.data).toEqual([
      expect.objectContaining({ id: 'own-internal', userId: 'editor-1' }),
    ]);
    expect(JSON.stringify(result)).not.toContain('private/branch');
    expect(JSON.stringify(result)).not.toContain('private-responsible');
    expect(repository.find).toHaveBeenCalledWith({
      where: {
        userId: 'editor-1',
        audience: Audience.INTERNAL,
        type: SuggestionType.BUG,
        internalArea: InternalArea.WIKI,
      },
      order: { createdAt: 'DESC' },
      loadEagerRelations: false,
    });
    expect(countQuery.where).toHaveBeenCalledWith(
      's.type = :type AND s.userId = :userId AND s.audience = :audience AND s.internalArea = :internalArea',
      {
        type: SuggestionType.BUG,
        userId: 'editor-1',
        audience: Audience.INTERNAL,
        internalArea: InternalArea.WIKI,
      },
    );
  });

  it('keeps global internal rows and counts inside the internal audience', async () => {
    const { service, repository, countQuery } = createSuggestionsService();
    const privateSuggestion = Object.assign(new Suggestion(), {
      id: 'internal-1',
      audience: Audience.INTERNAL,
      userId: 'editor-2',
    });
    jest.spyOn(repository, 'find').mockResolvedValue([privateSuggestion]);
    countQuery.getRawMany.mockResolvedValue([
      { status: SuggestionStatus.DONE, count: '1' },
    ]);

    const result = await service.findAllInternal({
      status: SuggestionStatus.DONE,
      internalArea: InternalArea.WIKI,
    });

    expect(result.data.map((suggestion) => suggestion.id)).toEqual([
      'internal-1',
    ]);
    expect(repository.find).toHaveBeenCalledWith({
      where: {
        audience: Audience.INTERNAL,
        status: SuggestionStatus.DONE,
        internalArea: InternalArea.WIKI,
      },
      order: { createdAt: 'DESC' },
      loadEagerRelations: false,
    });
    expect(countQuery.where).toHaveBeenCalledWith(
      's.audience = :audience AND s.internalArea = :internalArea',
      { audience: Audience.INTERNAL, internalArea: InternalArea.WIKI },
    );
  });

  it('persists an administrative category correction', async () => {
    const { service, repository } = createSuggestionsService();
    const suggestion = Object.assign(new Suggestion(), {
      id: 'suggestion-2',
      audience: Audience.PUBLIC,
      category: SuggestionCategory.ALBUMS,
    });
    jest.spyOn(service, 'findOne').mockResolvedValue(suggestion);
    jest.spyOn(repository, 'save').mockResolvedValue(suggestion);

    await service.update('suggestion-2', {
      category: SuggestionCategory.RANKINGS,
    });

    expect(suggestion.category).toBe(SuggestionCategory.RANKINGS);
    expect(repository.save).toHaveBeenCalledWith(suggestion);
  });

  it('filters rows by category and keeps state counts independent of status', async () => {
    const { service, repository, countQuery } = createSuggestionsService();
    jest.spyOn(repository, 'find').mockResolvedValue([]);
    countQuery.getRawMany.mockResolvedValue([
      { status: SuggestionStatus.IN_PROGRESS, count: '2' },
      { status: SuggestionStatus.REJECTED, count: '1' },
    ]);

    await expect(
      service.findAll({
        type: SuggestionType.BUG,
        status: SuggestionStatus.REJECTED,
        category: SuggestionCategory.ALBUMS,
      }),
    ).resolves.toEqual({
      data: [],
      counts: { in_progress: 2, done: 0, rejected: 1 },
    });

    expect(repository.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          type: SuggestionType.BUG,
          status: SuggestionStatus.REJECTED,
          category: SuggestionCategory.ALBUMS,
        },
      }),
    );
    expect(countQuery.where).toHaveBeenCalledWith(
      's.type = :type AND s.category = :category',
      { type: SuggestionType.BUG, category: SuggestionCategory.ALBUMS },
    );
    expect(countQuery.where.mock.calls[0]?.[0]).not.toContain('status');
  });

  it('filters historical rows with category=uncategorized and includes that filter in counts', async () => {
    const { service, repository, countQuery } = createSuggestionsService();
    jest.spyOn(repository, 'find').mockResolvedValue([]);

    await service.findAll({ category: 'uncategorized' });

    const findOptions = jest.mocked(repository.find).mock.calls[0]?.[0];
    expect(findOptions?.where).toEqual(
      expect.objectContaining({ category: expect.any(Object) }),
    );
    expect(countQuery.where).toHaveBeenCalledWith('s.category IS NULL', {});
  });

  it('returns category-filtered personal rows and counts for the authenticated user', async () => {
    const { service, repository, countQuery } = createSuggestionsService();
    jest.spyOn(repository, 'find').mockResolvedValue([]);
    countQuery.getRawMany.mockResolvedValue([
      { status: SuggestionStatus.DONE, count: '4' },
    ]);
    const user = Object.assign(new User(), { id: 'user-1' });

    await expect(
      service.findByUser(user, {
        type: SuggestionType.SUGGESTION,
        category: SuggestionCategory.EVENTS,
      }),
    ).resolves.toEqual({
      data: [],
      counts: { in_progress: 0, done: 4, rejected: 0 },
    });

    expect(repository.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: 'user-1',
          audience: Audience.PUBLIC,
          type: SuggestionType.SUGGESTION,
          category: SuggestionCategory.EVENTS,
        }),
      }),
    );
    expect(countQuery.where).toHaveBeenCalledWith(
      's.type = :type AND s.userId = :userId AND s.audience = :audience AND s.category = :category',
      {
        type: SuggestionType.SUGGESTION,
        userId: 'user-1',
        audience: Audience.PUBLIC,
        category: SuggestionCategory.EVENTS,
      },
    );
  });
});

function createSuggestionsService() {
  const dataSource = new DataSource({
    type: 'postgres',
    database: 'suggestions-category-test',
  });
  const repository = new Repository<Suggestion>(
    Suggestion,
    new EntityManager(dataSource),
  );
  const countQuery = Object.assign(
    Object.create(null) as SelectQueryBuilder<Suggestion>,
    {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([]),
    },
  );
  jest.spyOn(repository, 'createQueryBuilder').mockReturnValue(countQuery);
  const versionItemRepository = new Repository<VersionItem>(
    VersionItem,
    new EntityManager(dataSource),
  );

  return {
    service: new SuggestionsService(repository, versionItemRepository),
    repository,
    versionItemRepository,
    countQuery,
  };
}
