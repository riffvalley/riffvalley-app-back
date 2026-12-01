import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { FindOptionsWhere, IsNull, Repository } from 'typeorm';
import {
  Suggestion,
  SuggestionCategoryFilter,
  SuggestionStatus,
  SuggestionType,
} from './entities/suggestion.entity';
import { CreateSuggestionDto } from './dto/create-suggestion.dto';
import { SuggestionsQueryDto } from './dto/suggestions-query.dto';
import { InternalSuggestionQueryDto } from './dto/internal-suggestion-query.dto';
import {
  UpdateSuggestionDto,
  RejectSuggestionDto,
  DoneSuggestionDto,
} from './dto/update-suggestion.dto';
import { User } from '../../identity/auth/entities/user.entity';
import { VersionItem } from '../versions/entities/version-item.entity';
import { Audience, haveCompatibleAudiences } from '../audience/audience';
import { PublicSuggestion } from './dto/public-suggestion.dto';
import { CreateInternalSuggestionDto } from './dto/create-internal-suggestion.dto';
import { InternalSuggestion } from './dto/internal-suggestion.dto';
import { isCategoryCompatibleWithAudience } from '../audience/category-validation';
import { isInternalArea } from '../audience/internal-area';

@Injectable()
export class SuggestionsService {
  constructor(
    @InjectRepository(Suggestion)
    private readonly repo: Repository<Suggestion>,
    @InjectRepository(VersionItem)
    private readonly versionItemRepo: Repository<VersionItem>,
  ) {}

  async create(
    dto: CreateSuggestionDto,
    user: User,
  ): Promise<PublicSuggestion> {
    if (!isCategoryCompatibleWithAudience(Audience.PUBLIC, dto.category)) {
      throw new BadRequestException('Invalid category for public suggestion');
    }
    const suggestion = this.repo.create({
      title: dto.title,
      description: dto.description,
      type: dto.type,
      priority: dto.priority,
      category: dto.category,
      audience: Audience.PUBLIC,
      user,
    });
    return this.toPublicSuggestion(await this.repo.save(suggestion));
  }

  async createInternal(
    dto: CreateInternalSuggestionDto,
    user: User,
  ): Promise<InternalSuggestion> {
    if (dto.internalArea !== undefined && !isInternalArea(dto.internalArea)) {
      throw new BadRequestException('Invalid internal area');
    }

    const suggestion = this.repo.create({
      title: dto.title,
      description: dto.description,
      type: dto.type,
      priority: dto.priority,
      audience: Audience.INTERNAL,
      internalArea: dto.internalArea ?? null,
      category: null,
      user,
    });
    return this.toInternalSuggestion(await this.repo.save(suggestion));
  }

  private async getCounts(filters: {
    type?: SuggestionType;
    userId?: string;
    audience?: Audience;
    category?: SuggestionCategoryFilter;
    internalArea?: InternalSuggestionQueryDto['internalArea'];
  }) {
    const qb = this.repo
      .createQueryBuilder('s')
      .select('s.status', 'status')
      .addSelect('COUNT(*)', 'count');
    const conditions: string[] = [];
    const parameters: Record<string, string> = {};
    if (filters.type) {
      conditions.push('s.type = :type');
      parameters.type = filters.type;
    }
    if (filters.userId) {
      conditions.push('s.userId = :userId');
      parameters.userId = filters.userId;
    }
    if (filters.audience) {
      conditions.push('s.audience = :audience');
      parameters.audience = filters.audience;
    }
    if (filters.internalArea) {
      conditions.push('s.internalArea = :internalArea');
      parameters.internalArea = filters.internalArea;
    }
    if (filters.category === 'uncategorized') {
      conditions.push('s.category IS NULL');
    } else if (filters.category) {
      conditions.push('s.category = :category');
      parameters.category = filters.category;
    }
    if (conditions.length > 0) qb.where(conditions.join(' AND '), parameters);
    const rows = await qb.groupBy('s.status').getRawMany();
    return {
      in_progress: 0,
      done: 0,
      rejected: 0,
      ...Object.fromEntries(rows.map((r) => [r.status, parseInt(r.count, 10)])),
    };
  }

  async findAll(filters: SuggestionsQueryDto) {
    const where: FindOptionsWhere<Suggestion> = {};
    if (filters.type) where.type = filters.type;
    if (filters.status) where.status = filters.status;
    this.applyCategoryFilter(where, filters.category);
    const [data, counts] = await Promise.all([
      this.repo.find({
        where,
        relations: ['versionItem'],
        order: { createdAt: 'DESC' },
      }),
      this.getCounts({ type: filters.type, category: filters.category }),
    ]);
    return { data, counts };
  }

  async findByUser(user: User, filters: SuggestionsQueryDto) {
    const where: FindOptionsWhere<Suggestion> = {
      userId: user.id,
      audience: Audience.PUBLIC,
    };
    if (filters.type) where.type = filters.type;
    if (filters.status) where.status = filters.status;
    this.applyCategoryFilter(where, filters.category);
    const [data, counts] = await Promise.all([
      this.repo.find({
        where,
        relations: ['versionItem'],
        order: { createdAt: 'DESC' },
      }),
      this.getCounts({
        type: filters.type,
        userId: user.id,
        audience: Audience.PUBLIC,
        category: filters.category,
      }),
    ]);
    return {
      data: data.map((suggestion) => this.toPublicSuggestion(suggestion)),
      counts,
    };
  }

  async findInternalByUser(user: User, filters: InternalSuggestionQueryDto) {
    const where: FindOptionsWhere<Suggestion> = {
      userId: user.id,
      audience: Audience.INTERNAL,
    };
    this.applyInternalFilters(where, filters);
    const [suggestions, counts] = await Promise.all([
      this.repo.find({
        where,
        order: { createdAt: 'DESC' },
        loadEagerRelations: false,
      }),
      this.getCounts({
        userId: user.id,
        audience: Audience.INTERNAL,
        type: filters.type,
        internalArea: filters.internalArea,
      }),
    ]);
    return {
      data: suggestions.map((suggestion) =>
        this.toInternalSuggestion(suggestion),
      ),
      counts,
    };
  }

  async findAllInternal(filters: InternalSuggestionQueryDto) {
    const where: FindOptionsWhere<Suggestion> = { audience: Audience.INTERNAL };
    this.applyInternalFilters(where, filters);
    const [suggestions, counts] = await Promise.all([
      this.repo.find({
        where,
        order: { createdAt: 'DESC' },
        loadEagerRelations: false,
      }),
      this.getCounts({
        audience: Audience.INTERNAL,
        type: filters.type,
        internalArea: filters.internalArea,
      }),
    ]);
    return {
      data: suggestions.map((suggestion) =>
        this.toInternalSuggestion(suggestion),
      ),
      counts,
    };
  }

  private applyInternalFilters(
    where: FindOptionsWhere<Suggestion>,
    filters: InternalSuggestionQueryDto,
  ): void {
    if (filters.type) where.type = filters.type;
    if (filters.status) where.status = filters.status;
    if (filters.internalArea) where.internalArea = filters.internalArea;
  }

  private applyCategoryFilter(
    where: FindOptionsWhere<Suggestion>,
    category?: SuggestionCategoryFilter,
  ): void {
    if (category === 'uncategorized') {
      where.category = IsNull();
    } else if (category) {
      where.category = category;
    }
  }

  async findOne(id: string): Promise<Suggestion> {
    const suggestion = await this.repo.findOne({
      where: { id },
      relations: ['versionItem'],
    });
    if (!suggestion) throw new NotFoundException(`Suggestion ${id} not found`);
    return suggestion;
  }

  async listInProgressSuggestionIds(): Promise<string[]> {
    const rows = await this.repo
      .createQueryBuilder('suggestion')
      .select('suggestion.id', 'id')
      .where(
        'suggestion.status = :status AND suggestion.audience = :audience',
        {
          status: SuggestionStatus.IN_PROGRESS,
          audience: Audience.PUBLIC,
        },
      )
      .getRawMany<{ id: string }>();

    return rows.map((row) => row.id);
  }

  async update(id: string, dto: UpdateSuggestionDto): Promise<Suggestion> {
    const suggestion = await this.findOne(id);
    if (dto.category !== undefined) {
      const categoryIsCompatible =
        suggestion.audience === Audience.INTERNAL
          ? dto.category === null
          : isCategoryCompatibleWithAudience(suggestion.audience, dto.category);
      if (!categoryIsCompatible) {
        throw new BadRequestException(
          'Invalid category for suggestion audience',
        );
      }
    }
    if (dto.title !== undefined) suggestion.title = dto.title;
    if (dto.description !== undefined) suggestion.description = dto.description;
    if (dto.type !== undefined) suggestion.type = dto.type;
    if (dto.priority !== undefined) suggestion.priority = dto.priority;
    if (dto.category !== undefined) suggestion.category = dto.category;
    return this.repo.save(suggestion);
  }

  async setInProgress(id: string): Promise<Suggestion> {
    const suggestion = await this.findOne(id);
    if (suggestion.status === SuggestionStatus.DONE) {
      throw new BadRequestException(
        'No se puede cambiar a en progreso una sugerencia ya realizada',
      );
    }
    suggestion.status = SuggestionStatus.IN_PROGRESS;
    suggestion.rejectionReason = null;
    return this.repo.save(suggestion);
  }

  async reject(id: string, dto: RejectSuggestionDto): Promise<Suggestion> {
    const suggestion = await this.findOne(id);
    if (suggestion.status === SuggestionStatus.DONE) {
      throw new BadRequestException(
        'No se puede rechazar una sugerencia ya realizada',
      );
    }
    suggestion.status = SuggestionStatus.REJECTED;
    suggestion.rejectionReason = dto.rejectionReason;
    return this.repo.save(suggestion);
  }

  async markDone(id: string, dto: DoneSuggestionDto): Promise<Suggestion> {
    const suggestion = await this.findOne(id);

    if (!dto.versionItemId) {
      suggestion.status = SuggestionStatus.DONE;
      suggestion.versionItem = null;
      suggestion.rejectionReason = null;
      return this.repo.save(suggestion);
    }

    const versionItem = await this.versionItemRepo.findOneBy({
      id: dto.versionItemId,
    });
    if (!versionItem) {
      throw new NotFoundException(`VersionItem ${dto.versionItemId} not found`);
    }
    if (!haveCompatibleAudiences(suggestion.audience, versionItem.audience)) {
      throw new BadRequestException(
        'Suggestion and VersionItem must have compatible audiences',
      );
    }

    suggestion.status = SuggestionStatus.DONE;
    suggestion.versionItem = versionItem;
    suggestion.rejectionReason = null;
    return this.repo.save(suggestion);
  }

  async markRead(id: string): Promise<Suggestion> {
    const suggestion = await this.findOne(id);
    suggestion.isRead = true;
    return this.repo.save(suggestion);
  }

  async remove(id: string): Promise<void> {
    const suggestion = await this.findOne(id);
    await this.repo.remove(suggestion);
  }

  private toInternalSuggestion(suggestion: Suggestion): InternalSuggestion {
    return {
      id: suggestion.id,
      title: suggestion.title,
      description: suggestion.description,
      type: suggestion.type,
      internalArea: suggestion.internalArea,
      status: suggestion.status,
      priority: suggestion.priority,
      userId: suggestion.userId,
      createdAt: suggestion.createdAt,
      updatedAt: suggestion.updatedAt,
    };
  }

  private toPublicSuggestion(suggestion: Suggestion): PublicSuggestion {
    const versionItem =
      suggestion.versionItem?.audience === Audience.PUBLIC
        ? suggestion.versionItem
        : null;

    return {
      id: suggestion.id,
      title: suggestion.title,
      description: suggestion.description,
      type: suggestion.type,
      category: suggestion.category,
      status: suggestion.status,
      priority: suggestion.priority,
      isRead: suggestion.isRead,
      rejectionReason: suggestion.rejectionReason,
      userId: suggestion.userId,
      user: suggestion.user
        ? {
            id: suggestion.user.id,
            username: suggestion.user.username,
            image: suggestion.user.image,
          }
        : null,
      versionItemId: versionItem?.id ?? null,
      versionItem: versionItem
        ? {
            id: versionItem.id,
            type: versionItem.type,
            description: versionItem.description,
          }
        : null,
      createdAt: suggestion.createdAt,
      updatedAt: suggestion.updatedAt,
    };
  }
}
