import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  CURRENT_RATES_CTE,
  TOP_DISCS_PRIOR_STRENGTH,
} from '../top/loaders/home-global-stats';
import { Disc } from '../entities/disc.entity';

const MADRID_TIME_ZONE = 'Europe/Madrid';
const MONTHLY_FEATURED_LIMIT = 5;

interface MonthlyFeaturedRow {
  id: string;
  artistName: string | null;
  title: string;
  coverUrl: string;
  genre: string | null;
  genreColor: string | null;
  score: string | number | null;
  discLink: string | null;
}

interface MonthlyFeaturedQueryRunner {
  query<T = unknown>(query: string, parameters?: unknown[]): Promise<T>;
}

export interface MonthlyFeaturedDisc {
  id: string;
  artistName: string | null;
  title: string;
  coverUrl: string;
  genre: string | null;
  genreColor: string | null;
  score?: number;
  streamingUrl?: string;
}

export interface MonthlyFeaturedResponse {
  month: number;
  year: number;
  discs: MonthlyFeaturedDisc[];
}

@Injectable()
export class MonthlyFeaturedService {
  constructor(
    @InjectRepository(Disc)
    private readonly discRepository: MonthlyFeaturedQueryRunner,
  ) {}

  async findCurrentMonth(now = new Date()): Promise<MonthlyFeaturedResponse> {
    const { year, month, firstDay, firstDayNextMonth, today } =
      getMadridMonthDates(now);
    const rows = await this.discRepository.query<MonthlyFeaturedRow[]>(
      `WITH ${CURRENT_RATES_CTE}, monthly_discs AS (
        SELECT d.id, d.name AS title, BTRIM(d.image) AS "coverUrl",
          d.link AS "discLink",
          d."featured" AS featured, a.name AS "artistName", g.name AS genre,
          g.color AS "genreColor"
        FROM disc d
        LEFT JOIN artist a ON a.id = d."artistId"
        LEFT JOIN genre g ON g.id = d."genreId"
        WHERE d."releaseDate" >= $1::date
          AND d."releaseDate" < $2::date
          AND d."releaseDate" <= $3::date
          AND d.image IS NOT NULL
          AND BTRIM(d.image) <> ''
      ), global_prior AS (
        SELECT AVG(vr.rate) AS "globalAverageRate"
        FROM valid_current_rates vr
        INNER JOIN disc prior_disc ON prior_disc.id = vr."discId"
        WHERE prior_disc."releaseDate" <= $3::date
      ), disc_rate_stats AS (
        SELECT vr."discId", COUNT(*) AS "voteCount", AVG(vr.rate) AS "averageRate"
        FROM valid_current_rates vr
        INNER JOIN monthly_discs md ON md.id = vr."discId"
        GROUP BY vr."discId"
      ), ranked_discs AS (
        SELECT md.id, md."artistName", md.title, md."coverUrl", md.genre,
          md."genreColor",
          md."discLink",
          drs."voteCount",
          CASE WHEN drs."voteCount" IS NULL THEN NULL
            ELSE ((drs."averageRate" * drs."voteCount")
              + (gp."globalAverageRate" * ${TOP_DISCS_PRIOR_STRENGTH}))
              / (drs."voteCount" + ${TOP_DISCS_PRIOR_STRENGTH})
          END AS score,
          CASE WHEN drs."voteCount" IS NOT NULL THEN 1
            WHEN md.featured = true THEN 2 ELSE 3 END AS selection_priority,
          ROW_NUMBER() OVER (
            PARTITION BY CASE WHEN drs."voteCount" IS NOT NULL THEN 1
              WHEN md.featured = true THEN 2 ELSE 3 END
            ORDER BY
              CASE WHEN drs."voteCount" IS NOT NULL THEN
                ((drs."averageRate" * drs."voteCount")
                  + (gp."globalAverageRate" * ${TOP_DISCS_PRIOR_STRENGTH}))
                / (drs."voteCount" + ${TOP_DISCS_PRIOR_STRENGTH})
              END DESC NULLS LAST,
              CASE WHEN drs."voteCount" IS NULL AND md.featured IS NOT TRUE
                THEN RANDOM() END,
              md.id ASC
          ) AS selection_position
        FROM monthly_discs md
        LEFT JOIN disc_rate_stats drs ON drs."discId" = md.id
        CROSS JOIN global_prior gp
      )
      SELECT id, "artistName", title, "coverUrl", genre, "genreColor", score,
        "discLink"
      FROM ranked_discs
      ORDER BY selection_priority ASC, selection_position ASC
      LIMIT ${MONTHLY_FEATURED_LIMIT}`,
      [firstDay, firstDayNextMonth, today],
    );

    return {
      month,
      year,
      discs: rows.map(mapMonthlyFeaturedRow),
    };
  }
}

function mapMonthlyFeaturedRow(row: MonthlyFeaturedRow): MonthlyFeaturedDisc {
  const disc: MonthlyFeaturedDisc = {
    id: row.id,
    artistName: row.artistName,
    title: row.title,
    coverUrl: row.coverUrl,
    genre: row.genre,
    genreColor: row.genreColor,
  };
  if (row.score !== null) {
    disc.score = Number(row.score);
  }
  const streamingUrl = getAllowedStreamingUrl(row.discLink);
  if (streamingUrl) {
    disc.streamingUrl = streamingUrl;
  }
  return disc;
}

function getAllowedStreamingUrl(link: string | null): string | undefined {
  if (!link?.trim()) {
    return undefined;
  }

  try {
    const url = new URL(link.trim());
    const hostname = url.hostname.toLowerCase();
    const isSpotify = hostname === 'open.spotify.com';
    const isBandcamp =
      hostname === 'bandcamp.com' || hostname.endsWith('.bandcamp.com');
    const isYouTube =
      hostname === 'youtube.com' ||
      hostname.endsWith('.youtube.com') ||
      hostname === 'youtu.be';

    if (
      url.protocol !== 'https:' ||
      url.username !== '' ||
      url.password !== '' ||
      url.port !== '' ||
      (!isSpotify && !isBandcamp && !isYouTube) ||
      url.pathname === '/'
    ) {
      return undefined;
    }

    return url.toString();
  } catch {
    return undefined;
  }
}

function getMadridMonthDates(date: Date): {
  year: number;
  month: number;
  firstDay: string;
  firstDayNextMonth: string;
  today: string;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: MADRID_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = new Map(parts.map(({ type, value }) => [type, value]));
  const year = Number(values.get('year'));
  const month = Number(values.get('month'));
  const day = values.get('day');
  const firstDay = `${year}-${String(month).padStart(2, '0')}-01`;
  const nextMonthDate = new Date(Date.UTC(year, month, 1));
  const firstDayNextMonth = nextMonthDate.toISOString().slice(0, 10);
  return {
    year,
    month,
    firstDay,
    firstDayNextMonth,
    today: `${year}-${String(month).padStart(2, '0')}-${day}`,
  };
}
