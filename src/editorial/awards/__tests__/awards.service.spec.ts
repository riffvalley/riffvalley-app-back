import { getRepositoryToken } from '@nestjs/typeorm';
import { Test, TestingModule } from '@nestjs/testing';
import { EntityManager } from 'typeorm';
import { Disc } from '../../../catalog/discs/entities/disc.entity';
import { AwardGenre } from '../entities/award-genre.entity';
import { AwardGenreEdition } from '../entities/award-genre-edition.entity';
import { AwardGenreEditionDisc } from '../entities/award-genre-edition-disc.entity';
import { AwardsService } from '../awards.service';

const genreId = '00000000-0000-4000-8000-000000000001';
const editionId = '00000000-0000-4000-8000-000000000002';
const discIds = [
  '00000000-0000-4000-8000-000000000003',
  '00000000-0000-4000-8000-000000000004',
];

describe('AwardsService transactional editing', () => {
  let moduleRef: TestingModule;
  let service: AwardsService;
  let genreRepository: Record<string, unknown>;
  let editionRepository: Record<string, unknown>;
  let editionDiscRepository: Record<string, unknown>;
  let discRepository: Record<string, unknown>;
  let edition: AwardGenreEdition;
  let editionLock: jest.Mock;
  let transaction: jest.Mock;
  let saveEdition: jest.Mock;
  let insertion: jest.Mock;
  let deletion: jest.Mock;
  let count: jest.Mock;
  let existingDiscRows: { id: string }[];

  beforeEach(async () => {
    edition = {
      id: editionId,
      awardGenreId: genreId,
      year: 2026,
      isPublished: false,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    } as AwardGenreEdition;

    const editionQuery = {
      setLock: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getOne: jest.fn(async () => edition),
    };
    editionLock = editionQuery.setLock;
    insertion = jest.fn().mockResolvedValue(undefined);
    deletion = jest.fn().mockResolvedValue({ affected: 0 });
    count = jest.fn().mockResolvedValue(0);

    const relationDetailQuery = {
      innerJoin: jest.fn().mockReturnThis(),
      leftJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([]),
    };

    existingDiscRows = discIds.map((id) => ({ id }));
    const discQuery = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getRawMany: jest.fn(async () => existingDiscRows),
    };

    const manager = Object.assign(Object.create(EntityManager.prototype), {
      getRepository: jest.fn((entity: unknown) => {
        if (entity === AwardGenreEdition) return editionRepository;
        if (entity === AwardGenreEditionDisc) return editionDiscRepository;
        if (entity === Disc) return discRepository;
        throw new Error('Unexpected repository request');
      }),
    }) as EntityManager;

    transaction = jest.fn(
      async (callback: (manager: EntityManager) => Promise<unknown>) =>
        callback(manager),
    );

    genreRepository = {
      createQueryBuilder: jest.fn(),
      findOne: jest.fn().mockResolvedValue({ id: genreId }),
      findOneBy: jest.fn().mockResolvedValue({ id: genreId }),
    };
    saveEdition = jest.fn(async (value: AwardGenreEdition) => value);
    editionRepository = {
      manager: { transaction },
      createQueryBuilder: jest.fn(() => editionQuery),
      findOneBy: jest.fn(async (criteria: Partial<AwardGenreEdition>) =>
        criteria.awardGenreId === edition.awardGenreId ? edition : null,
      ),
      save: saveEdition,
    };
    editionDiscRepository = {
      createQueryBuilder: jest.fn(() => relationDetailQuery),
      delete: deletion,
      insert: insertion,
      countBy: count,
    };
    discRepository = { createQueryBuilder: jest.fn(() => discQuery) };

    moduleRef = await Test.createTestingModule({
      providers: [
        AwardsService,
        { provide: getRepositoryToken(AwardGenre), useValue: genreRepository },
        {
          provide: getRepositoryToken(AwardGenreEdition),
          useValue: editionRepository,
        },
        {
          provide: getRepositoryToken(AwardGenreEditionDisc),
          useValue: editionDiscRepository,
        },
      ],
    }).compile();
    service = moduleRef.get(AwardsService);
  });

  afterEach(async () => moduleRef.close());

  it('replaces the full selection in array order under a pessimistic row lock', async () => {
    await service.replaceEditionDiscs(genreId, editionId, { discIds });

    expect(editionLock).toHaveBeenCalledWith('pessimistic_write');
    expect(deletion).toHaveBeenCalledWith({ editionId });
    expect(insertion).toHaveBeenCalledWith([
      { editionId, discId: discIds[0], position: 1 },
      { editionId, discId: discIds[1], position: 2 },
    ]);
    expect(edition.updatedAt.getTime()).toBeGreaterThan(
      new Date('2026-01-01T00:00:00.000Z').getTime(),
    );
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('rejects missing discs before deleting the previous selection', async () => {
    existingDiscRows = [{ id: discIds[0] }];

    await expect(
      service.replaceEditionDiscs(genreId, editionId, { discIds }),
    ).rejects.toMatchObject({ status: 400 });

    expect(deletion).not.toHaveBeenCalled();
    expect(insertion).not.toHaveBeenCalled();
  });

  it('requires exactly ten discs before publication and uses the same row lock', async () => {
    count.mockResolvedValue(9);
    await expect(
      service.updateEdition(genreId, editionId, { isPublished: true }),
    ).rejects.toMatchObject({ status: 400 });
    expect(saveEdition).not.toHaveBeenCalled();

    editionLock.mockClear();
    count.mockResolvedValue(10);
    await service.updateEdition(genreId, editionId, { isPublished: true });
    expect(editionLock).toHaveBeenCalledWith('pessimistic_write');
    expect(saveEdition).toHaveBeenCalledWith(
      expect.objectContaining({ isPublished: true }),
    );
  });

  it('rejects a cross-award edition ID before it can be read or changed', async () => {
    edition.awardGenreId = '00000000-0000-4000-8000-000000000099';

    await expect(service.findEdition(genreId, editionId)).rejects.toMatchObject(
      {
        status: 404,
      },
    );
  });
});
