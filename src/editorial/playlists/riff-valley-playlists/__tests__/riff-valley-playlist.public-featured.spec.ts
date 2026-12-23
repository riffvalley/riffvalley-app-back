import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ContentsService } from 'src/editorial/contents/contents.service';
import { User } from 'src/identity/auth/entities/user.entity';
import { RiffValleyPlaylist } from '../entities/riff-valley-playlist.entity';
import { RiffValleyPlaylistService } from '../riff-valley-playlist.service';

type FeaturedRow = {
  id: string;
  name: string;
  link: string;
  imageUrl: string | null;
};

type PlaylistQueryMock = {
  select: jest.MockedFunction<
    (selection: string, alias: string) => PlaylistQueryMock
  >;
  addSelect: jest.MockedFunction<
    (selection: string, alias: string) => PlaylistQueryMock
  >;
  where: jest.MockedFunction<
    (condition: string, parameters?: object) => PlaylistQueryMock
  >;
  andWhere: jest.MockedFunction<
    (condition: string, parameters?: object) => PlaylistQueryMock
  >;
  orderBy: jest.MockedFunction<
    (sort: string, order: 'ASC' | 'DESC') => PlaylistQueryMock
  >;
  addOrderBy: jest.MockedFunction<
    (sort: string, order: 'ASC' | 'DESC') => PlaylistQueryMock
  >;
  take: jest.MockedFunction<(limit: number) => PlaylistQueryMock>;
  getRawMany: jest.MockedFunction<() => Promise<FeaturedRow[]>>;
};

type PlaylistRepositoryMock = {
  createQueryBuilder: jest.MockedFunction<(alias: string) => PlaylistQueryMock>;
};

const publicRow: FeaturedRow = {
  id: 'public-playlist-id',
  name: 'Public playlist',
  link: 'https://open.spotify.com/playlist/1234567890123456789012',
  imageUrl: 'https://image-cdn-ak.spotifycdn.com/image/public',
};

const createQuery = (rows: FeaturedRow[] = []): PlaylistQueryMock => ({
  select: jest.fn().mockReturnThis(),
  addSelect: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  andWhere: jest.fn().mockReturnThis(),
  orderBy: jest.fn().mockReturnThis(),
  addOrderBy: jest.fn().mockReturnThis(),
  take: jest.fn().mockReturnThis(),
  getRawMany: jest.fn().mockResolvedValue(rows),
});

const createService = async (
  repository: PlaylistRepositoryMock,
): Promise<RiffValleyPlaylistService> => {
  const moduleRef = await Test.createTestingModule({
    providers: [
      RiffValleyPlaylistService,
      { provide: getRepositoryToken(RiffValleyPlaylist), useValue: repository },
      { provide: ContentsService, useValue: {} },
      { provide: getRepositoryToken(User), useValue: {} },
    ],
  }).compile();

  return moduleRef.get(RiffValleyPlaylistService);
};

describe('RiffValleyPlaylistService public featured playlists', () => {
  it('queries public, Spotify-linked rows by category and projects only the public fields', async () => {
    const internalRow = {
      ...publicRow,
      user: { id: 'internal-user-id' },
      protectedTrackUris: ['spotify:track:internal-track'],
    };
    const festivalQuery = createQuery([internalRow]);
    const selectionQuery = createQuery([]);
    const repository: PlaylistRepositoryMock = {
      createQueryBuilder: jest
        .fn()
        .mockReturnValueOnce(festivalQuery)
        .mockReturnValueOnce(selectionQuery),
    };
    const service = await createService(repository);

    await expect(service.findPublicFeatured()).resolves.toEqual({
      festivals: [publicRow],
      selections: [],
    });

    expect(festivalQuery.select).toHaveBeenCalledWith('playlist.id', 'id');
    expect(festivalQuery.addSelect).toHaveBeenNthCalledWith(
      1,
      'playlist.name',
      'name',
    );
    expect(festivalQuery.addSelect).toHaveBeenNthCalledWith(
      2,
      'playlist.link',
      'link',
    );
    expect(festivalQuery.addSelect).toHaveBeenNthCalledWith(
      3,
      'playlist.imageUrl',
      'imageUrl',
    );
    expect(festivalQuery.where).toHaveBeenCalledWith(
      'playlist.isPublic = :isPublic',
      { isPublic: true },
    );
    expect(festivalQuery.andWhere).toHaveBeenCalledWith(
      'playlist.type = :festivalType',
      { festivalType: 'festival' },
    );
    expect(selectionQuery.andWhere).toHaveBeenCalledWith(
      'playlist.type <> :festivalType',
      { festivalType: 'festival' },
    );
    for (const query of [festivalQuery, selectionQuery]) {
      expect(query.andWhere).toHaveBeenCalledWith(
        'playlist.spotifyPlaylistId IS NOT NULL',
      );
      expect(query.andWhere).toHaveBeenCalledWith(
        "BTRIM(playlist.spotifyPlaylistId) <> ''",
      );
      expect(query.andWhere).toHaveBeenCalledWith(
        "playlist.spotifyPlaylistId ~ '^[A-Za-z0-9]{22}$'",
      );
      expect(query.andWhere).toHaveBeenCalledWith(
        expect.stringContaining("playlist.link ~ '^https://open\\.spotify"),
      );
      expect(query.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('SUBSTRING(playlist.link FROM'),
      );
      expect(query.andWhere).toHaveBeenCalledWith(
        'playlist.imageUrl IS NOT NULL',
      );
      expect(query.andWhere).toHaveBeenCalledWith(
        "BTRIM(playlist.imageUrl) <> ''",
      );
      expect(query.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('spotifycdn\\.com'),
      );
      expect(query.orderBy).toHaveBeenCalledWith(
        expect.stringContaining('playlist.imageUrl'),
        'ASC',
      );
      expect(query.addOrderBy).toHaveBeenNthCalledWith(
        1,
        'playlist.updatedAt',
        'DESC',
      );
      expect(query.addOrderBy).toHaveBeenNthCalledWith(2, 'playlist.id', 'ASC');
      if (query === festivalQuery) {
        expect(query.take).not.toHaveBeenCalled();
      } else {
        expect(query.take).toHaveBeenCalledWith(3);
      }
      expect(
        query.andWhere.mock.calls.some(
          ([condition]) =>
            typeof condition === 'string' && condition.includes('status'),
        ),
      ).toBe(false);
      expect(query.getRawMany).toHaveBeenCalledTimes(1);
    }
  });

  it('shuffles eligible festivals in the backend and returns at most twenty', async () => {
    const festivalRows = Array.from({ length: 25 }, (_, index) => ({
      ...publicRow,
      id: `festival-${index}`,
      name: `Festival ${index}`,
    }));
    const festivalQuery = createQuery(festivalRows);
    const selectionQuery = createQuery([]);
    const repository: PlaylistRepositoryMock = {
      createQueryBuilder: jest
        .fn()
        .mockReturnValueOnce(festivalQuery)
        .mockReturnValueOnce(selectionQuery),
    };
    const service = await createService(repository);
    const random = jest.spyOn(Math, 'random').mockReturnValue(0);

    const result = await service.findPublicFeatured();
    random.mockRestore();

    expect(result.festivals).toHaveLength(20);
    expect(result.festivals).not.toEqual(festivalRows.slice(0, 20));
    expect(festivalQuery.take).not.toHaveBeenCalled();
    expect(selectionQuery.take).toHaveBeenCalledWith(3);
  });

  it('returns one playlist when only one result is available and empty arrays when none exist', async () => {
    const festivalQuery = createQuery([publicRow]);
    const selectionQuery = createQuery([]);
    const repository: PlaylistRepositoryMock = {
      createQueryBuilder: jest
        .fn()
        .mockReturnValueOnce(festivalQuery)
        .mockReturnValueOnce(selectionQuery),
    };
    const service = await createService(repository);

    await expect(service.findPublicFeatured()).resolves.toEqual({
      festivals: [publicRow],
      selections: [],
    });

    const emptyRepository: PlaylistRepositoryMock = {
      createQueryBuilder: jest
        .fn()
        .mockReturnValueOnce(createQuery([]))
        .mockReturnValueOnce(createQuery([])),
    };
    const emptyService = await createService(emptyRepository);

    await expect(emptyService.findPublicFeatured()).resolves.toEqual({
      festivals: [],
      selections: [],
    });
  });

  it('normalizes an empty cover URL to null', async () => {
    const festivalQuery = createQuery([{ ...publicRow, imageUrl: '  ' }]);
    const selectionQuery = createQuery([]);
    const repository: PlaylistRepositoryMock = {
      createQueryBuilder: jest
        .fn()
        .mockReturnValueOnce(festivalQuery)
        .mockReturnValueOnce(selectionQuery),
    };
    const service = await createService(repository);

    await expect(service.findPublicFeatured()).resolves.toEqual({
      festivals: [{ ...publicRow, imageUrl: null }],
      selections: [],
    });
  });
});
