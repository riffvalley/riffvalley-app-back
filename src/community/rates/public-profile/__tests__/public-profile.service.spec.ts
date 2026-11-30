import { NotFoundException } from '@nestjs/common';
import { PublicProfileService } from '../public-profile.service';
import { PublicProfileQueryDto } from '../dto/public-profile-query.dto';
import { PublicProfileAlbumRankingQueryDto } from '../dto/public-profile-album-ranking-query.dto';
import { UsersService } from 'src/identity/users/users.service';
import { Rate } from '../../entities/rate.entity';
import { Repository } from 'typeorm';

describe('PublicProfileService', () => {
  const userId = '123e4567-e89b-42d3-a456-426614174111';
  const createdAt = new Date('2024-06-01T00:00:00.000Z');
  let usersService: Pick<UsersService, 'findActivePublicProfileUser'>;
  let rateRepository: Pick<Repository<Rate>, 'query'>;
  let query: jest.Mock;
  const galaxyDiscs = { selectForPublicProfile: jest.fn() };
  let service: PublicProfileService;

  beforeEach(() => {
    usersService = {
      findActivePublicProfileUser: jest.fn().mockResolvedValue({
        id: userId,
        username: 'listener',
        image: null,
        createdAt,
      }),
    };
    query = jest.fn();
    rateRepository = { query };
    galaxyDiscs.selectForPublicProfile.mockReset();
    service = new PublicProfileService(
      usersService,
      rateRepository,
      galaxyDiscs,
    );
  });

  it('returns an explicit public contract, including zero scores and null images', async () => {
    query
      .mockResolvedValueOnce([
        {
          ratedDiscCount: '2',
          averageRating: '4.25',
          distinctArtistCount: '2',
          distinctGenreCount: '1',
        },
      ])
      .mockResolvedValueOnce([
        {
          discId: 'disc-1',
          title: 'A title',
          coverUrl: null,
          artistId: 'artist-1',
          artistName: 'Artist',
          rating: '8.50',
        },
      ])
      .mockResolvedValueOnce([
        { id: 'genre-1', name: 'Rock', ratedDiscCount: '2' },
      ])
      .mockResolvedValueOnce([
        {
          discId: 'disc-2',
          title: 'A zero score',
          coverUrl: null,
          artistId: null,
          artistName: null,
          rating: '0.00',
          lastActivityAt: '2026-11-01T12:00:00.000Z',
        },
      ]);

    const result = await service.getPublicProfile(
      userId,
      new PublicProfileQueryDto(),
    );

    expect(result).toEqual({
      user: {
        id: userId,
        displayName: 'listener',
        avatarUrl: null,
        joinedAt: '2024-06-01T00:00:00.000Z',
      },
      summary: {
        ratedDiscCount: 2,
        averageRating: 4.25,
        distinctArtistCount: 2,
        distinctGenreCount: 1,
      },
      allTimeFavoriteAlbums: [
        {
          discId: 'disc-1',
          title: 'A title',
          coverUrl: null,
          artist: { id: 'artist-1', name: 'Artist' },
          rating: 8.5,
        },
      ],
      favoriteGenres: [{ id: 'genre-1', name: 'Rock', ratedDiscCount: 2 }],
      recentRatings: [
        {
          discId: 'disc-2',
          title: 'A zero score',
          coverUrl: null,
          artist: null,
          rating: 0,
          lastActivityAt: '2026-11-01T12:00:00.000Z',
        },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(
      /email|role|password|notes|dashboardConfig|token/iu,
    );
  });

  it('returns empty collections and a null average for an active user without scores', async () => {
    query
      .mockResolvedValueOnce([
        {
          ratedDiscCount: 0,
          averageRating: null,
          distinctArtistCount: 0,
          distinctGenreCount: 0,
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await service.getPublicProfile(
      userId,
      new PublicProfileQueryDto(),
    );

    expect(result.summary).toEqual({
      ratedDiscCount: 0,
      averageRating: null,
      distinctArtistCount: 0,
      distinctGenreCount: 0,
    });
    expect(result.allTimeFavoriteAlbums).toEqual([]);
    expect(result.favoriteGenres).toEqual([]);
    expect(result.recentRatings).toEqual([]);
  });

  it('hides users that do not have an active public profile', async () => {
    jest
      .spyOn(usersService, 'findActivePublicProfileUser')
      .mockResolvedValue(null);

    await expect(
      service.getPublicProfile(userId, new PublicProfileQueryDto()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(query).not.toHaveBeenCalled();
  });

  it('validates the target user before selecting an annual public ranking', async () => {
    const queryDto = Object.assign(new PublicProfileAlbumRankingQueryDto(), {
      year: 2027,
      limit: 8,
    });
    const album = {
      discId: 'disc-1',
      title: 'Annual record',
      coverUrl: null,
      artist: null,
      rating: 0,
    };
    galaxyDiscs.selectForPublicProfile.mockResolvedValue([album]);

    await expect(service.getAlbumRanking(userId, queryDto)).resolves.toEqual({
      year: 2027,
      items: [album],
    });
    expect(galaxyDiscs.selectForPublicProfile).toHaveBeenCalledWith(
      userId,
      2027,
      8,
    );
    expect(query).not.toHaveBeenCalled();
  });

  it('returns 404 for missing or inactive users without querying annual data', async () => {
    jest
      .spyOn(usersService, 'findActivePublicProfileUser')
      .mockResolvedValue(null);

    await expect(
      service.getAlbumRanking(userId, new PublicProfileAlbumRankingQueryDto()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(galaxyDiscs.selectForPublicProfile).not.toHaveBeenCalled();
  });

  it('deduplicates each result from a shared current-score CTE and binds independent limits', async () => {
    query
      .mockResolvedValueOnce([
        {
          ratedDiscCount: 0,
          averageRating: null,
          distinctArtistCount: 0,
          distinctGenreCount: 0,
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const limits = Object.assign(new PublicProfileQueryDto(), {
      allTimeLimit: 12,
      genreLimit: 9,
    });

    await service.getPublicProfile(userId, limits);

    expect(query).toHaveBeenCalledTimes(4);
    const allQueries = query.mock.calls.map((call: unknown[]) => call[0]);
    for (const sql of allQueries) {
      expect(sql).toContain('ROW_NUMBER() OVER');
      expect(sql).toContain('rate.rate IS NOT NULL');
      expect(sql).toContain('rate.id DESC');
      expect(sql).toContain('PARTITION BY rate."discId"');
    }
    expect(query.mock.calls[1]).toEqual([
      expect.stringContaining('ORDER BY'),
      [userId, 12],
    ]);
    expect(query.mock.calls[2]).toEqual([
      expect.stringContaining('ORDER BY'),
      [userId, 9],
    ]);
    expect(query.mock.calls[1][0]).toMatch(
      /current_user_ratings\.rating DESC,\s+disc\.name ASC,\s+disc\.id ASC/u,
    );
    expect(query.mock.calls[2][0]).toMatch(
      /"ratedDiscCount" DESC,\s+genre\.name ASC,\s+genre\.id ASC/u,
    );
    expect(query.mock.calls[3][0]).toContain(
      'ORDER BY current_user_ratings.last_activity DESC, disc.id ASC',
    );
    expect(query.mock.calls[3][0]).toContain('LIMIT 5');
  });
});
