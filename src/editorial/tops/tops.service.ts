import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Disc } from '../../catalog/discs/entities/disc.entity';
import { IsNull, Repository, SelectQueryBuilder } from 'typeorm';
import { CloudflareR2Service } from '../../integrations/cloudflare-r2-integration/cloudflare-r2.service';
import { CreateTopDto } from './dto/create-top.dto';
import { FindTopsQueryDto } from './dto/find-tops-query.dto';
import { FindPublicTopsQueryDto } from './dto/find-public-tops-query.dto';
import { UpdateTopDto } from './dto/update-top.dto';
import { Top } from './entities/top.entity';
import { createTopCoverKey, resolveTopCoverFormat } from './helpers/top-cover';

const COVER_KEY_UPDATE_ATTEMPTS = 5;

export interface TopAdminView {
  id: string;
  title: string;
  date: string;
  editionYear: number;
  status: 'scheduled' | 'published';
  discId: string;
  disc: {
    id: string;
    name: string;
    artistName: string | null;
    image: string | null;
  };
  articleUrl: string | null;
  instagramUrl: string | null;
  reelCoverUrl: string | null;
  isPublished: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface TopPublicView {
  id: string;
  date: string;
  editionYear: number;
  status: 'scheduled' | 'published';
  title: string | null;
  discCoverUrl: string | null;
  articleUrl: string | null;
  instagramUrl: string | null;
  reelCoverUrl: string | null;
}

@Injectable()
export class TopsService {
  private readonly logger = new Logger(TopsService.name);

  constructor(
    @InjectRepository(Top)
    private readonly topsRepository: Repository<Top>,
    @InjectRepository(Disc)
    private readonly discsRepository: Repository<Disc>,
    private readonly r2Service: CloudflareR2Service,
  ) {}

  async create(dto: CreateTopDto): Promise<TopAdminView> {
    await this.ensureDiscExists(dto.discId);
    const top = this.topsRepository.create({
      title: dto.title,
      discId: dto.discId,
      date: dto.date,
      editionYear: dto.editionYear,
      articleUrl: dto.articleUrl ?? null,
      instagramUrl: dto.instagramUrl ?? null,
      isPublished: false,
    });
    const saved = await this.topsRepository.save(top);
    return this.findOne(saved.id);
  }

  async findAll(query: FindTopsQueryDto): Promise<TopAdminView[]> {
    const todayInMadrid = this.currentEditorialDate();
    let year: number | undefined;
    if (query.year !== undefined) {
      year = Number(query.year);
      const currentYear = Number(todayInMadrid.slice(0, 4));
      if (!Number.isSafeInteger(year) || year < 2020 || year > currentYear) {
        throw new BadRequestException(
          'year must be an edition year between 2020 and the current year in Europe/Madrid',
        );
      }
    }

    const builder = this.baseAdminQuery();
    if (year !== undefined && query.year !== undefined) {
      builder.andWhere('top.editionYear = :editionYear', {
        editionYear: year,
      });
    }
    if (query.isPublished !== undefined) {
      builder.andWhere('top.isPublished = :isPublished', {
        isPublished: query.isPublished === 'true',
      });
    }
    if (query.q !== undefined) {
      builder.andWhere('top.title ILIKE :title', {
        title: `%${query.q.trim()}%`,
      });
    }

    const rows = await builder
      .orderBy('top.date', 'ASC')
      .addOrderBy('top.id', 'ASC')
      .getMany();
    return rows.map((row) => this.toAdminView(row, todayInMadrid));
  }

  async findAllPublic(query: FindPublicTopsQueryDto): Promise<TopPublicView[]> {
    const todayInMadrid = this.currentEditorialDate();
    const tops = await this.topsRepository
      .createQueryBuilder('top')
      .leftJoin('top.disc', 'disc')
      .select([
        'top.id',
        'top.title',
        'top.date',
        'top.editionYear',
        'top.articleUrl',
        'top.instagramUrl',
        'top.coverKey',
        'disc.id',
        'disc.image',
      ])
      .where('top.editionYear = :editionYear', {
        editionYear: query.year,
      })
      .orderBy('top.date', 'ASC')
      .addOrderBy('top.id', 'ASC')
      .getMany();

    return tops.map((top) => this.toPublicView(top, todayInMadrid));
  }

  async findAvailableYears(): Promise<number[]> {
    const rows = await this.topsRepository
      .createQueryBuilder('top')
      .select('top.editionYear', 'year')
      .distinct(true)
      .orderBy('year', 'DESC')
      .getRawMany<{ year: number | string }>();

    return rows.map(({ year }) => Number(year));
  }

  async findOne(id: string): Promise<TopAdminView> {
    const todayInMadrid = this.currentEditorialDate();
    const top = await this.baseAdminQuery()
      .andWhere('top.id = :id', { id })
      .getOne();
    if (!top) throw new NotFoundException('Top not found');
    return this.toAdminView(top, todayInMadrid);
  }

  async update(id: string, dto: UpdateTopDto): Promise<TopAdminView> {
    const top = await this.topsRepository.findOneBy({ id });
    if (!top) throw new NotFoundException('Top not found');
    if (dto.discId !== undefined) await this.ensureDiscExists(dto.discId);

    const values: Partial<
      Pick<
        Top,
        | 'title'
        | 'discId'
        | 'date'
        | 'editionYear'
        | 'articleUrl'
        | 'instagramUrl'
        | 'isPublished'
      >
    > = {};
    if (dto.title !== undefined) values.title = dto.title;
    if (dto.discId !== undefined) values.discId = dto.discId;
    if (dto.date !== undefined) values.date = dto.date;
    if (dto.editionYear !== undefined) values.editionYear = dto.editionYear;
    if (dto.articleUrl !== undefined) values.articleUrl = dto.articleUrl;
    if (dto.instagramUrl !== undefined) values.instagramUrl = dto.instagramUrl;
    if (dto.isPublished !== undefined) values.isPublished = dto.isPublished;
    if (Object.keys(values).length > 0) {
      await this.topsRepository.update({ id }, values);
    }

    return this.findOne(id);
  }

  async uploadCover(
    id: string,
    file: Express.Multer.File,
  ): Promise<TopAdminView> {
    const format = resolveTopCoverFormat(file.buffer, file.mimetype, file.size);
    const top = await this.topsRepository.findOneBy({ id });
    if (!top) throw new NotFoundException('Top not found');

    const newKey = createTopCoverKey(id, format);
    try {
      await this.r2Service.uploadObject(newKey, file.buffer, format.mimeType);
    } catch (error) {
      this.logger.error(
        `R2 upload failed for Top ${id}, key ${newKey}: ${this.errorMessage(error)}`,
      );
      throw error;
    }

    let previousKey: string | null;
    try {
      previousKey = await this.replaceCoverKey(id, newKey);
    } catch (error) {
      this.logger.error(
        `Persisting R2 key failed for Top ${id}, key ${newKey}: ${this.errorMessage(error)}`,
      );
      await this.deleteIfUnreferenced(id, newKey, 'upload compensation');
      throw error;
    }

    if (previousKey) {
      await this.deleteIfUnreferenced(
        id,
        previousKey,
        'replaced cover cleanup',
      );
    }
    return this.findOne(id);
  }

  async removeCover(id: string): Promise<TopAdminView> {
    const previousKey = await this.clearCoverKey(id);
    if (previousKey) {
      await this.deleteIfUnreferenced(id, previousKey, 'cover removal cleanup');
    }
    return this.findOne(id);
  }

  async remove(id: string): Promise<void> {
    for (let attempt = 0; attempt < COVER_KEY_UPDATE_ATTEMPTS; attempt += 1) {
      const top = await this.topsRepository.findOneBy({ id });
      if (!top) throw new NotFoundException('Top not found');

      const result = await this.topsRepository.delete({
        id,
        coverKey: top.coverKey === null ? IsNull() : top.coverKey,
      });
      if ((result.affected ?? 0) === 1) {
        if (top.coverKey) {
          await this.deleteIfUnreferenced(
            id,
            top.coverKey,
            'Top deletion cleanup',
          );
        }
        return;
      }
    }
    throw new ConflictException(
      this.concurrentConflictMessage(
        id,
        'Top cover changed repeatedly while deleting; retry the request',
      ),
    );
  }

  private async ensureDiscExists(id: string): Promise<void> {
    const disc = await this.discsRepository
      .createQueryBuilder('disc')
      .select('disc.id')
      .where('disc.id = :id', { id })
      .getOne();
    if (!disc) throw new NotFoundException('Disc not found');
  }

  private baseAdminQuery(): SelectQueryBuilder<Top> {
    return this.topsRepository
      .createQueryBuilder('top')
      .leftJoin('top.disc', 'disc')
      .leftJoin('disc.artist', 'artist')
      .select([
        'top.id',
        'top.title',
        'top.date',
        'top.editionYear',
        'top.discId',
        'top.articleUrl',
        'top.instagramUrl',
        'top.coverKey',
        'top.isPublished',
        'top.createdAt',
        'top.updatedAt',
        'disc.id',
        'disc.name',
        'disc.image',
        'artist.id',
        'artist.name',
      ]);
  }

  private toAdminView(top: Top, todayInMadrid: string): TopAdminView {
    return {
      id: top.id,
      title: top.title,
      date: top.date,
      editionYear: top.editionYear,
      status: top.date > todayInMadrid ? 'scheduled' : 'published',
      discId: top.discId,
      disc: {
        id: top.disc.id,
        name: top.disc.name,
        artistName: top.disc.artist?.name ?? null,
        image: top.disc.image ?? null,
      },
      articleUrl: top.articleUrl,
      instagramUrl: top.instagramUrl,
      reelCoverUrl: top.coverKey
        ? this.r2Service.resolvePublicUrl(top.coverKey)
        : null,
      isPublished: top.isPublished,
      createdAt: top.createdAt,
      updatedAt: top.updatedAt,
    };
  }

  private toPublicView(top: Top, todayInMadrid: string): TopPublicView {
    if (top.date > todayInMadrid) {
      return {
        id: top.id,
        title: null,
        date: top.date,
        editionYear: top.editionYear,
        status: 'scheduled',
        discCoverUrl: null,
        articleUrl: null,
        instagramUrl: null,
        reelCoverUrl: null,
      };
    }

    return {
      id: top.id,
      title: top.title,
      date: top.date,
      editionYear: top.editionYear,
      status: 'published',
      discCoverUrl: top.disc?.image ?? null,
      articleUrl: top.articleUrl ?? null,
      instagramUrl: top.instagramUrl ?? null,
      reelCoverUrl: top.coverKey
        ? this.r2Service.resolvePublicUrl(top.coverKey)
        : null,
    };
  }

  private currentEditorialDate(): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Madrid',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const values = new Map(parts.map(({ type, value }) => [type, value]));
    return `${values.get('year')}-${values.get('month')}-${values.get('day')}`;
  }

  private async replaceCoverKey(
    id: string,
    newKey: string,
  ): Promise<string | null> {
    for (let attempt = 0; attempt < COVER_KEY_UPDATE_ATTEMPTS; attempt += 1) {
      const top = await this.topsRepository.findOneBy({ id });
      if (!top) throw new NotFoundException('Top not found');

      const result = await this.topsRepository.update(
        {
          id,
          coverKey: top.coverKey === null ? IsNull() : top.coverKey,
        },
        { coverKey: newKey },
      );
      if ((result.affected ?? 0) === 1) return top.coverKey;
    }

    throw new ConflictException(
      this.concurrentConflictMessage(
        id,
        'Top cover changed repeatedly while uploading; retry the request',
      ),
    );
  }

  private async clearCoverKey(id: string): Promise<string | null> {
    for (let attempt = 0; attempt < COVER_KEY_UPDATE_ATTEMPTS; attempt += 1) {
      const top = await this.topsRepository.findOneBy({ id });
      if (!top) throw new NotFoundException('Top not found');
      if (top.coverKey === null) return null;

      const result = await this.topsRepository.update(
        { id, coverKey: top.coverKey },
        { coverKey: null },
      );
      if ((result.affected ?? 0) === 1) return top.coverKey;
    }

    throw new ConflictException(
      this.concurrentConflictMessage(
        id,
        'Top cover changed repeatedly while removing; retry the request',
      ),
    );
  }

  private async deleteIfUnreferenced(
    topId: string,
    key: string,
    operation: string,
  ): Promise<void> {
    try {
      const isReferenced = await this.topsRepository.existsBy({
        coverKey: key,
      });
      if (isReferenced) {
        this.logger.warn(
          `Keeping R2 key ${key} for Top ${topId}; still referenced during ${operation}`,
        );
        return;
      }
      await this.r2Service.deleteObject(key);
    } catch (error) {
      this.logger.error(
        `R2 cleanup failed for Top ${topId}, key ${key}, operation ${operation}: ${this.errorMessage(error)}`,
      );
    }
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'Unknown error';
  }

  private concurrentConflictMessage(topId: string, message: string): string {
    this.logger.warn(`Concurrent cover conflict for Top ${topId}: ${message}`);
    return message;
  }
}
