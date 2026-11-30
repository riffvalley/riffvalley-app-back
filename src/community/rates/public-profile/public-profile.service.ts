import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UsersService } from 'src/identity/users/users.service';
import { Rate } from '../entities/rate.entity';
import { RatesGalaxyDiscsService } from '../stats/rates-galaxy-discs.service';
import { PublicProfileAlbumRankingQueryDto } from './dto/public-profile-album-ranking-query.dto';
import { mapPublicProfileAlbum } from './helpers/map-public-profile-album';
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

const CURRENT_RATINGS_CTE = `
  ranked_user_ratings AS (
    SELECT
      rate.id AS rate_id,
      rate."discId" AS disc_id,
      rate.rate::numeric AS rating,
      GREATEST(
        rate."createdAt",
        COALESCE(rate."editedAt", rate."createdAt")
      ) AS last_activity,
      ROW_NUMBER() OVER (
        PARTITION BY rate."discId"
        ORDER BY
          GREATEST(
            rate."createdAt",
            COALESCE(rate."editedAt", rate."createdAt")
          ) DESC,
          rate.id DESC
      ) AS duplicate_position
    FROM rate
    WHERE rate."userId" = $1
      AND rate.rate IS NOT NULL
  ),
  current_user_ratings AS (
    SELECT rate_id, disc_id, rating, last_activity
    FROM ranked_user_ratings
    WHERE duplicate_position = 1
  )`;

const SUMMARY_SQL = `
  WITH ${CURRENT_RATINGS_CTE}
  SELECT
    COUNT(DISTINCT current_user_ratings.disc_id)::int AS "ratedDiscCount",
    AVG(current_user_ratings.rating) AS "averageRating",
    COUNT(DISTINCT artist.id)::int AS "distinctArtistCount",
    COUNT(DISTINCT genre.id)::int AS "distinctGenreCount"
  FROM current_user_ratings
  INNER JOIN disc ON disc.id = current_user_ratings.disc_id
  LEFT JOIN artist ON artist.id = disc."artistId"
  LEFT JOIN genre ON genre.id = disc."genreId"
`;

const ALL_TIME_ALBUMS_SQL = `
  WITH ${CURRENT_RATINGS_CTE}
  SELECT
    disc.id AS "discId",
    disc.name AS title,
    disc.image AS "coverUrl",
    artist.id AS "artistId",
    artist.name AS "artistName",
    current_user_ratings.rating AS rating
  FROM current_user_ratings
  INNER JOIN disc ON disc.id = current_user_ratings.disc_id
  LEFT JOIN artist ON artist.id = disc."artistId"
  ORDER BY
    current_user_ratings.rating DESC,
    disc.name ASC,
    disc.id ASC
  LIMIT $2
`;

const FAVORITE_GENRES_SQL = `
  WITH ${CURRENT_RATINGS_CTE}
  SELECT
    genre.id AS id,
    genre.name AS name,
    COUNT(DISTINCT current_user_ratings.disc_id)::int AS "ratedDiscCount"
  FROM current_user_ratings
  INNER JOIN disc ON disc.id = current_user_ratings.disc_id
  INNER JOIN genre ON genre.id = disc."genreId"
  GROUP BY genre.id, genre.name
  ORDER BY
    "ratedDiscCount" DESC,
    genre.name ASC,
    genre.id ASC
  LIMIT $2
`;

const RECENT_RATINGS_SQL = `
  WITH ${CURRENT_RATINGS_CTE}
  SELECT
    disc.id AS "discId",
    disc.name AS title,
    disc.image AS "coverUrl",
    artist.id AS "artistId",
    artist.name AS "artistName",
    current_user_ratings.rating AS rating,
    CASE
      WHEN pg_typeof(current_user_ratings.last_activity) =
        'timestamp with time zone'::regtype
      THEN TO_CHAR(
        current_user_ratings.last_activity AT TIME ZONE 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.MS'
      ) || 'Z'
      ELSE TO_CHAR(
        current_user_ratings.last_activity::timestamp without time zone,
        'YYYY-MM-DD"T"HH24:MI:SS.MS'
      ) || 'Z'
    END AS "lastActivityAt"
  FROM current_user_ratings
  INNER JOIN disc ON disc.id = current_user_ratings.disc_id
  LEFT JOIN artist ON artist.id = disc."artistId"
  ORDER BY current_user_ratings.last_activity DESC, disc.id ASC
  LIMIT 5
`;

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

    const allTimeLimit =
      query.allTimeLimit ?? PUBLIC_PROFILE_ALBUM_DEFAULT_LIMIT;
    const genreLimit = query.genreLimit ?? PUBLIC_PROFILE_GENRE_DEFAULT_LIMIT;
    const [summaryRows, albumRows, genreRows, recentRows] = await Promise.all([
      this.rateRepository.query<SummaryRow[]>(SUMMARY_SQL, [userId]),
      this.rateRepository.query<AlbumRow[]>(ALL_TIME_ALBUMS_SQL, [
        userId,
        allTimeLimit,
      ]),
      this.rateRepository.query<GenreRow[]>(FAVORITE_GENRES_SQL, [
        userId,
        genreLimit,
      ]),
      this.rateRepository.query<RecentRatingRow[]>(RECENT_RATINGS_SQL, [
        userId,
      ]),
    ]);

    const summary = summaryRows[0];
    if (!summary) {
      throw new Error('Public profile summary aggregation returned no row');
    }

    return {
      user: {
        id: user.id,
        displayName: user.username,
        avatarUrl: user.image,
        joinedAt: user.createdAt.toISOString(),
      },
      summary: {
        ratedDiscCount: Number(summary.ratedDiscCount),
        averageRating:
          summary.averageRating === null ? null : Number(summary.averageRating),
        distinctArtistCount: Number(summary.distinctArtistCount),
        distinctGenreCount: Number(summary.distinctGenreCount),
      },
      allTimeFavoriteAlbums: albumRows.map(mapPublicProfileAlbum),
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
