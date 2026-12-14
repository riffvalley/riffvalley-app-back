import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Disc } from '../../../catalog/discs/entities/disc.entity';
import { CreateTopDto } from '../dto/create-top.dto';
import { FindPublicTopsQueryDto } from '../dto/find-public-tops-query.dto';
import { currentMadridYear } from '../dto/edition-year.validator';
import { TopsService } from '../tops.service';
import { Top } from '../entities/top.entity';

const id = '00000000-0000-4000-8000-000000000001';
const discId = '00000000-0000-4000-8000-000000000002';

function makeTop(overrides: Partial<Top> = {}): Top {
  return {
    id,
    title: 'Top',
    discId,
    disc: {
      id: discId,
      name: 'Album',
      image: 'cover.jpg',
      artist: { name: 'Artist' },
    } as Disc,
    date: '2026-02-28',
    editionYear: 2026,
    articleUrl: null,
    instagramUrl: null,
    coverKey: null,
    isPublished: false,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

describe('TopsService', () => {
  let tops: {
    create: jest.Mock<Top, [Partial<Top>]>;
    save: jest.Mock<Promise<Top>, [Top]>;
    findOneBy: jest.Mock<Promise<Top | null>, [{ id: string }]>;
    update: jest.Mock<Promise<{ affected: number }>, [unknown, unknown]>;
    delete: jest.Mock<Promise<{ affected: number }>, [unknown]>;
    existsBy: jest.Mock<Promise<boolean>, [unknown]>;
    createQueryBuilder: jest.Mock;
  };
  let discs: { createQueryBuilder: jest.Mock };
  let r2: {
    uploadObject: jest.Mock;
    deleteObject: jest.Mock;
    resolvePublicUrl: jest.Mock;
  };
  let service: TopsService;

  beforeEach(() => {
    tops = {
      create: jest.fn<Top, [Partial<Top>]>((value) => value as Top),
      save: jest.fn(),
      findOneBy: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      existsBy: jest.fn(),
      createQueryBuilder: jest.fn(),
    };
    discs = { createQueryBuilder: jest.fn() };
    r2 = {
      uploadObject: jest.fn(),
      deleteObject: jest.fn().mockResolvedValue(undefined),
      resolvePublicUrl: jest.fn((key: string) => 'https://cdn.test/' + key),
    };
    tops.update.mockResolvedValue({ affected: 1 });
    tops.delete.mockResolvedValue({ affected: 1 });
    tops.existsBy.mockResolvedValue(false);
    service = new TopsService(tops as never, discs as never, r2 as never);
  });

  it('creates an unconfirmed top and returns only the administrative disc projection', async () => {
    const top = makeTop();
    tops.create.mockReturnValue(top);
    tops.save.mockResolvedValue(top);
    configureDetailQuery(top);
    configureDiscExists(true);

    const result = await service.create({
      title: 'Top',
      discId,
      editionYear: 2025,
      date: '2026-02-28',
    } as CreateTopDto);

    expect(tops.create).toHaveBeenCalledWith({
      title: 'Top',
      discId,
      editionYear: 2025,
      date: '2026-02-28',
      articleUrl: null,
      instagramUrl: null,
      isPublished: false,
    });
    expect(result.disc).toEqual({
      id: discId,
      name: 'Album',
      artistName: 'Artist',
      image: 'cover.jpg',
    });
    expect(result).not.toHaveProperty('coverKey');
  });

  it('rejects a missing disc during create and update', async () => {
    configureDiscExists(false);
    await expect(
      service.create({
        title: 'Top',
        discId,
        date: '2026-02-28',
      } as CreateTopDto),
    ).rejects.toBeInstanceOf(NotFoundException);

    tops.findOneBy.mockResolvedValue(makeTop());
    await expect(service.update(id, { discId })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('filters by edition year, publication, and title, with stable ordering', async () => {
    const builder = configureListQuery([]);
    await service.findAll({ year: '2026', isPublished: 'false', q: ' Top ' });

    expect(builder.andWhere).toHaveBeenCalledWith(
      'top.editionYear = :editionYear',
      { editionYear: 2026 },
    );
    expect(builder.andWhere).toHaveBeenCalledWith(
      'top.isPublished = :isPublished',
      {
        isPublished: false,
      },
    );
    expect(builder.andWhere).toHaveBeenCalledWith('top.title ILIKE :title', {
      title: '%Top%',
    });
    expect(builder.orderBy).toHaveBeenCalledWith('top.date', 'ASC');
    expect(builder.addOrderBy).toHaveBeenCalledWith('top.id', 'ASC');
  });

  it('finds an edition whose publication date is in a different year', async () => {
    const top = makeTop({ date: '2026-12-31', editionYear: 2025 });
    const builder = configureListQuery([top]);

    const results = await service.findAll({ year: '2025' });

    expect(builder.andWhere).toHaveBeenCalledWith(
      'top.editionYear = :editionYear',
      { editionYear: 2025 },
    );
    expect(results[0]).toMatchObject({
      date: '2026-12-31',
      editionYear: 2025,
    });
  });

  it('returns distinct edition years as descending integers in one projection query', async () => {
    const builder = configureListQuery([]);
    builder.getRawMany.mockResolvedValue([
      { year: '2026' },
      { year: 2023 },
      { year: '2020' },
    ]);

    const years = await service.findAvailableYears();

    expect(years).toEqual([2026, 2023, 2020]);
    expect(years.every(Number.isInteger)).toBe(true);
    expect(tops.createQueryBuilder).toHaveBeenCalledWith('top');
    expect(builder.select).toHaveBeenCalledWith('top.editionYear', 'year');
    expect(builder.distinct).toHaveBeenCalledWith(true);
    expect(builder.orderBy).toHaveBeenCalledWith('year', 'DESC');
    expect(builder.getRawMany).toHaveBeenCalledTimes(1);
    expect(builder.getMany).not.toHaveBeenCalled();
    expect(builder.leftJoin).not.toHaveBeenCalled();
    expect(builder.where).not.toHaveBeenCalled();
    expect(builder.andWhere).not.toHaveBeenCalled();
  });

  it('returns isPublished separately from date-derived status in the administrative projection', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-03-14T12:00:00Z'));
    const confirmed = makeTop({ date: '2026-03-15', isPublished: true });
    const unconfirmed = makeTop({
      id: '00000000-0000-4000-8000-000000000003',
      title: 'Unconfirmed',
      date: '2026-03-15',
    });
    configureListQuery([confirmed, unconfirmed]);

    const results = await service.findAll({});

    expect(results).toHaveLength(2);
    expect(results.map(({ editionYear }) => editionYear)).toEqual([2026, 2026]);
    expect(results.map((result) => result.isPublished)).toEqual([true, false]);
    expect(results.map((result) => result.status)).toEqual([
      'scheduled',
      'scheduled',
    ]);
    expect(results[0]).toMatchObject({
      disc: { name: 'Album', artistName: 'Artist', image: 'cover.jpg' },
    });
    expect(results[0]).not.toHaveProperty('disc.favorites');
  });

  it('returns a minimal public projection for the requested edition year without filtering isPublished', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-30T12:00:00Z'));
    const coverKey = 'tops/reels/' + id + '/cover.webp';
    const top = makeTop({
      date: '2026-12-31',
      editionYear: 2025,
      articleUrl: null,
      instagramUrl: 'https://www.instagram.com/reel/one',
      coverKey,
      isPublished: false,
    });
    const builder = configureListQuery([top]);

    const result = await service.findAllPublic({
      year: 2025,
    } as FindPublicTopsQueryDto);

    expect(builder.leftJoin).toHaveBeenCalledWith('top.disc', 'disc');
    expect(builder.where).toHaveBeenCalledWith(
      'top.editionYear = :editionYear',
      { editionYear: 2025 },
    );
    expect(builder.orderBy).toHaveBeenCalledWith('top.date', 'ASC');
    expect(builder.addOrderBy).toHaveBeenCalledWith('top.id', 'ASC');
    expect(result).toEqual([
      {
        id,
        title: null,
        date: '2026-12-31',
        editionYear: 2025,
        status: 'scheduled',
        discCoverUrl: null,
        articleUrl: null,
        instagramUrl: null,
        reelCoverUrl: null,
      },
    ]);
    expect(Object.keys(result[0]).sort()).toEqual(
      [
        'id',
        'title',
        'date',
        'editionYear',
        'status',
        'discCoverUrl',
        'articleUrl',
        'instagramUrl',
        'reelCoverUrl',
      ].sort(),
    );
    expect(r2.resolvePublicUrl).not.toHaveBeenCalled();
    expect(r2.uploadObject).not.toHaveBeenCalled();
    expect(r2.deleteObject).not.toHaveBeenCalled();
  });

  it('returns an empty public array when no tops match the year', async () => {
    configureListQuery([]);
    await expect(
      service.findAllPublic({ year: 2026 } as FindPublicTopsQueryDto),
    ).resolves.toEqual([]);
  });

  it('returns tops with isPublished false when neither plugin can render them', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const top = makeTop({
      id: '00000000-0000-4000-8000-000000000003',
      title: 'Published without assets',
      date: '2026-01-01',
      articleUrl: null,
      instagramUrl: null,
      coverKey: null,
      isPublished: false,
    });
    top.disc = { ...top.disc, image: null };
    configureListQuery([top]);

    const result = await service.findAllPublic({
      year: 2026,
    } as FindPublicTopsQueryDto);

    expect(result).toEqual([
      {
        id: top.id,
        title: top.title,
        date: '2026-01-01',
        editionYear: 2026,
        status: 'published',
        discCoverUrl: null,
        articleUrl: null,
        instagramUrl: null,
        reelCoverUrl: null,
      },
    ]);
  });

  it('reveals scheduled tops automatically at midnight in Europe/Madrid without database writes', async () => {
    const futureTop = makeTop({
      date: '2026-06-03',
      editionYear: 2025,
      title: 'Secret title',
      articleUrl: 'https://riffvalley.es/secret',
      instagramUrl: 'https://instagram.com/reel/secret',
      coverKey: 'tops/reels/' + id + '/secret.webp',
      isPublished: false,
    });
    const builder = configureListQuery([futureTop]);

    jest.useFakeTimers().setSystemTime(new Date('2026-06-02T21:59:59Z'));
    const scheduled = await service.findAllPublic({
      year: 2025,
    } as FindPublicTopsQueryDto);
    expect(scheduled).toEqual([
      {
        id,
        date: '2026-06-03',
        editionYear: 2025,
        status: 'scheduled',
        title: null,
        discCoverUrl: null,
        articleUrl: null,
        instagramUrl: null,
        reelCoverUrl: null,
      },
    ]);
    expect(r2.resolvePublicUrl).not.toHaveBeenCalled();

    jest.setSystemTime(new Date('2026-06-02T22:00:00Z'));
    const published = await service.findAllPublic({
      year: 2025,
    } as FindPublicTopsQueryDto);
    expect(published[0]).toEqual({
      id,
      title: 'Secret title',
      date: '2026-06-03',
      editionYear: 2025,
      status: 'published',
      discCoverUrl: 'cover.jpg',
      articleUrl: 'https://riffvalley.es/secret',
      instagramUrl: 'https://instagram.com/reel/secret',
      reelCoverUrl: 'https://cdn.test/tops/reels/' + id + '/secret.webp',
    });
    expect(tops.save).not.toHaveBeenCalled();
    expect(tops.update).not.toHaveBeenCalled();
    expect(tops.delete).not.toHaveBeenCalled();
    expect(builder.getMany).toHaveBeenCalledTimes(2);
  });

  it('uses Madrid calendar dates across winter midnight and DST changes', async () => {
    configureListQuery([makeTop({ date: '2026-01-01', isPublished: true })]);
    jest.useFakeTimers().setSystemTime(new Date('2025-12-31T22:59:59Z'));
    expect(
      (await service.findAllPublic({ year: 2026 } as FindPublicTopsQueryDto))[0]
        .status,
    ).toBe('scheduled');
    jest.setSystemTime(new Date('2025-12-31T23:00:00Z'));
    expect(
      (await service.findAllPublic({ year: 2026 } as FindPublicTopsQueryDto))[0]
        .status,
    ).toBe('published');

    configureListQuery([makeTop({ date: '2026-03-29', isPublished: true })]);
    jest.setSystemTime(new Date('2026-03-28T22:59:59Z'));
    expect(
      (await service.findAllPublic({ year: 2026 } as FindPublicTopsQueryDto))[0]
        .status,
    ).toBe('scheduled');
    jest.setSystemTime(new Date('2026-03-28T23:00:00Z'));
    expect(
      (await service.findAllPublic({ year: 2026 } as FindPublicTopsQueryDto))[0]
        .status,
    ).toBe('published');

    configureListQuery([makeTop({ date: '2026-10-25', isPublished: true })]);
    jest.setSystemTime(new Date('2026-10-24T21:59:59Z'));
    expect(
      (await service.findAllPublic({ year: 2026 } as FindPublicTopsQueryDto))[0]
        .status,
    ).toBe('scheduled');
    jest.setSystemTime(new Date('2026-10-24T22:00:00Z'));
    expect(
      (await service.findAllPublic({ year: 2026 } as FindPublicTopsQueryDto))[0]
        .status,
    ).toBe('published');
  });

  it('derives public status only from date for all isPublished/date combinations', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-03-14T12:00:00Z'));
    configureListQuery([
      makeTop({ date: '2026-03-15', isPublished: false }),
      makeTop({
        id: '00000000-0000-4000-8000-000000000003',
        date: '2026-03-15',
        isPublished: true,
      }),
      makeTop({
        id: '00000000-0000-4000-8000-000000000004',
        date: '2026-03-14',
        isPublished: false,
      }),
      makeTop({
        id: '00000000-0000-4000-8000-000000000005',
        date: '2026-03-14',
        isPublished: true,
      }),
    ]);

    const result = await service.findAllPublic({
      year: 2026,
    } as FindPublicTopsQueryDto);

    expect(
      result.map(({ date, status, title }) => ({ date, status, title })),
    ).toEqual([
      { date: '2026-03-15', status: 'scheduled', title: null },
      { date: '2026-03-15', status: 'scheduled', title: null },
      { date: '2026-03-14', status: 'published', title: 'Top' },
      { date: '2026-03-14', status: 'published', title: 'Top' },
    ]);
  });

  it('reflects a changed scheduled date on the next read without persisting status', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-03-14T12:00:00Z'));
    const top = makeTop({ date: '2026-03-15', isPublished: true });
    configureListQuery([top]);

    const before = await service.findAllPublic({
      year: 2026,
    } as FindPublicTopsQueryDto);
    expect(before[0].status).toBe('scheduled');

    top.date = '2026-03-14';
    configureListQuery([top]);
    const after = await service.findAllPublic({
      year: 2026,
    } as FindPublicTopsQueryDto);
    expect(after[0].status).toBe('published');
    expect(tops.save).not.toHaveBeenCalled();
    expect(tops.update).not.toHaveBeenCalled();
  });

  afterEach(() => jest.useRealTimers());

  it('rejects out-of-range years with 400', async () => {
    await expect(service.findAll({ year: '2019' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      service.findAll({ year: String(currentMadridYear() + 1) }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('updates only supplied fields, including clearing links and changing publication', async () => {
    const top = makeTop({ articleUrl: 'https://riffvalley.es/a' });
    tops.findOneBy.mockResolvedValue(top);
    tops.update.mockResolvedValue({ affected: 1 });
    configureDetailQuery(top);

    await service.update(id, {
      editionYear: 2025,
      articleUrl: null,
      isPublished: true,
    });

    expect(tops.update).toHaveBeenCalledWith(
      { id },
      { editionYear: 2025, articleUrl: null, isPublished: true },
    );
  });

  it('allows changing the associated disc and unpublishing a top', async () => {
    const nextDiscId = '00000000-0000-4000-8000-000000000004';
    const top = makeTop({ isPublished: true });
    tops.findOneBy.mockResolvedValue(top);
    tops.update.mockResolvedValue({ affected: 1 });
    configureDetailQuery(top);
    configureDiscExists(true);

    await service.update(id, { discId: nextDiscId, isPublished: false });

    expect(tops.update).toHaveBeenCalledWith(
      { id },
      { discId: nextDiscId, isPublished: false },
    );
  });

  it('returns 404 for missing detail and deletion', async () => {
    configureDetailQuery(null);
    await expect(service.findOne(id)).rejects.toBeInstanceOf(NotFoundException);

    tops.findOneBy.mockResolvedValue(null);
    await expect(service.remove(id)).rejects.toBeInstanceOf(NotFoundException);

    expect(tops.delete).not.toHaveBeenCalled();
  });

  it('deletes a covered top and then its R2 object without affecting the disc', async () => {
    const top = makeTop({ coverKey: 'tops/reels/top/cover.webp' });
    tops.findOneBy.mockResolvedValue(top);
    tops.delete.mockResolvedValue({ affected: 1 });
    tops.existsBy.mockResolvedValue(false);

    await expect(service.remove(id)).resolves.toBeUndefined();
    expect(tops.delete).toHaveBeenCalled();
    expect(r2.deleteObject).toHaveBeenCalledWith(top.coverKey);
  });

  function configureDiscExists(exists: boolean): void {
    const builder = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(exists ? { id: discId } : null),
    };
    discs.createQueryBuilder.mockReturnValue(builder as never);
  }

  function configureDetailQuery(top: Top | null): void {
    const builder = makeQueryBuilder([top]);
    builder.getOne.mockResolvedValue(top);
    tops.createQueryBuilder.mockReturnValue(builder as never);
  }

  function configureListQuery(rows: Top[]) {
    const builder = makeQueryBuilder(rows);
    tops.createQueryBuilder.mockReturnValue(builder as never);
    return builder;
  }

  function makeQueryBuilder(rows: Array<Top | null>) {
    return {
      leftJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      distinct: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(rows[0] ?? null),
      getMany: jest
        .fn()
        .mockResolvedValue(rows.filter((row): row is Top => row !== null)),
      getRawMany: jest.fn().mockResolvedValue([]),
    };
  }
});
