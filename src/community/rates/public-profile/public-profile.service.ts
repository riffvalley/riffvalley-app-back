import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UsersService } from 'src/identity/users/users.service';
import { Rate } from '../entities/rate.entity';
import { RatesGalaxyDiscsService } from '../stats/rates-galaxy-discs.service';
import { PublicProfileAlbumRankingQueryDto } from './dto/public-profile-album-ranking-query.dto';
import {
  PublicProfileQueryDto,
  PUBLIC_PROFILE_ALBUM_DEFAULT_LIMIT,
  PUBLIC_PROFILE_GENRE_DEFAULT_LIMIT,
} from './dto/public-profile-query.dto';
import {
  PublicProfileAlbumRankingResponseDto,
  PublicProfileGenreDto,
  PublicProfileResponseDto,
} from './dto/public-profile-response.dto';
import {
  buildPublicProfileFavoriteAlbumsQuery,
  buildPublicProfileFavoriteGenresQuery,
  buildPublicProfileSummaryQuery,
} from './loaders/public-profile-statistics.loader';
import { buildPublicProfileRecentRatingsQuery } from './loaders/public-profile-recent-ratings.loader';
import { buildPublicProfileRankingQuery } from './loaders/public-profile-ranking.loader';
import { getPublicProfileScorePopulationQuery } from './loaders/public-profile-score-population.loader';
import { mapPublicProfileAlbum } from './helpers/map-public-profile-album';

interface SummaryRow {
  ratedDiscCount: number | string;
  averageRating: number | string | null;
  distinctArtistCount: number | string;
  distinctGenreCount: number | string;
}

interface AlbumRow {
  discId: string;
  title: string;
  coverUrl: string | null;
  artistId: string | null;
  artistName: string | null;
  rating: number | string;
}

interface GenreRow {
  id: string;
  name: string;
  ratedDiscCount: number | string;
}

interface RecentRatingRow extends AlbumRow {
  lastActivityAt: string;
}

interface CommunityRankingRow {
  position: number | string | null;
  eligibleUsers: number | string;
}

@Injectable()
export class PublicProfileService {
  constructor(
    @Inject(UsersService)
    private readonly usersService: Pick<
      UsersService,
      'findActivePublicProfileUser'
    >,
    @InjectRepository(Rate)
    private readonly rateRepository: Pick<Repository<Rate>, 'query'>,
    @Inject(RatesGalaxyDiscsService)
    private readonly galaxyDiscs: Pick<
      RatesGalaxyDiscsService,
      'selectForPublicProfile'
    >,
  ) {}

  async getAlbumRanking(
    userId: string,
    query: PublicProfileAlbumRankingQueryDto,
  ): Promise<PublicProfileAlbumRankingResponseDto> {
    const user = await this.usersService.findActivePublicProfileUser(userId);
    if (!user) throw new NotFoundException('Public profile not found');

    const year = query.year;
    const limit = query.limit;
    return {
      year,
      items: await this.galaxyDiscs.selectForPublicProfile(userId, year, limit),
    };
  }

  async getPublicProfile(
    userId: string,
    query: PublicProfileQueryDto,
  ): Promise<PublicProfileResponseDto> {
    const user = await this.usersService.findActivePublicProfileUser(userId);
    if (!user) throw new NotFoundException('Public profile not found');

    const period = query.period;
    const albumLimit = query.albumLimit ?? PUBLIC_PROFILE_ALBUM_DEFAULT_LIMIT;
    const genreLimit = query.genreLimit ?? PUBLIC_PROFILE_GENRE_DEFAULT_LIMIT;
    const individualPopulation = getPublicProfileScorePopulationQuery(
      userId,
      period,
    );
    const rankingPopulation = getPublicProfileScorePopulationQuery(
      undefined,
      period,
    );
    const summaryQuery = buildPublicProfileSummaryQuery(individualPopulation);
    const albumsQuery = buildPublicProfileFavoriteAlbumsQuery(
      individualPopulation,
      albumLimit,
    );
    const genresQuery = buildPublicProfileFavoriteGenresQuery(
      individualPopulation,
      genreLimit,
    );
    const recentQuery = buildPublicProfileRecentRatingsQuery(userId, period);
    const rankingQuery = buildPublicProfileRankingQuery(
      rankingPopulation,
      userId,
    );
    const [summaryRows, albumRows, genreRows, recentRows, rankingRows] =
      await Promise.all([
        this.rateRepository.query<SummaryRow[]>(
          summaryQuery.sql,
          summaryQuery.parameters,
        ),
        this.rateRepository.query<AlbumRow[]>(
          albumsQuery.sql,
          albumsQuery.parameters,
        ),
        this.rateRepository.query<GenreRow[]>(
          genresQuery.sql,
          genresQuery.parameters,
        ),
        this.rateRepository.query<RecentRatingRow[]>(
          recentQuery.sql,
          recentQuery.parameters,
        ),
        this.rateRepository.query<CommunityRankingRow[]>(
          rankingQuery.sql,
          rankingQuery.parameters,
        ),
      ]);

    const summary = summaryRows[0];
    if (!summary) {
      throw new Error('Public profile summary aggregation returned no row');
    }
    const communityRanking = rankingRows[0];
    if (!communityRanking) {
      throw new Error('Public profile ranking aggregation returned no row');
    }

    return {
      user: {
        id: user.id,
        displayName: user.username,
        avatarUrl: user.image,
        joinedAt: user.createdAt.toISOString(),
      },
      period,
      summary: {
        ratedDiscCount: Number(summary.ratedDiscCount),
        averageRating:
          summary.averageRating === null ? null : Number(summary.averageRating),
        distinctArtistCount: Number(summary.distinctArtistCount),
        distinctGenreCount: Number(summary.distinctGenreCount),
      },
      communityRanking: {
        position:
          communityRanking.position === null
            ? null
            : Number(communityRanking.position),
        eligibleUsers: Number(communityRanking.eligibleUsers),
      },
      favoriteAlbums: albumRows.map(mapPublicProfileAlbum),
      favoriteGenres: genreRows.map(mapGenre),
      recentRatings: recentRows.map((row) => ({
        ...mapPublicProfileAlbum(row),
        lastActivityAt: row.lastActivityAt,
      })),
    };
  }
}

function mapGenre(row: GenreRow): PublicProfileGenreDto {
  return {
    id: row.id,
    name: row.name,
    ratedDiscCount: Number(row.ratedDiscCount),
  };
}
