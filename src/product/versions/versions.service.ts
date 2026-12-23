// versions/versions.service.ts
import { Version, VersionStatus } from './entities/version.entity';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository, IsNull, FindOptionsWhere } from 'typeorm';
import { VersionItem } from './entities/version-item.entity';
import {
  Suggestion,
  SuggestionStatus,
} from '../suggestions/entities/suggestion.entity';
import { User } from '../../identity/auth/entities/user.entity';
import { CreateVersionDto } from './dto/create-version.dto';
import { UpdateVersionDto } from './dto/update-version.dto';
import { CreateVersionItemDto } from './dto/create-version-item.dto';
import { UpdateVersionItemDto } from './dto/update-version-item.dto';
import { PublicVersion } from './dto/public-version.dto';
import { DevState, Priority } from './entities/version-item.entity';
import { Audience } from '../audience/audience';
import { InternalArea, isInternalArea } from '../audience/internal-area';
import { CreateInternalVersionItemDto } from './dto/create-internal-version-item.dto';
import { CreateVersionItemFromSuggestionDto } from './dto/create-version-item-from-suggestion.dto';
import { UpdateInternalVersionItemDto } from './dto/update-internal-version-item.dto';
import {
  InternalItemBoardState,
  InternalVersionItemsQueryDto,
} from './dto/internal-version-items-query.dto';

function projectLegacyPriority(item: VersionItem): VersionItem {
  if (item.priority !== Priority.SUGGESTION) return item;
  return { ...item, priority: Priority.LOW };
}

function projectVersionItems(items: VersionItem[]): VersionItem[] {
  return items.map(projectLegacyPriority);
}

function projectVersion(version: Version): Version {
  return {
    ...version,
    items: projectVersionItems(version.items ?? []),
  };
}

const allowedNewItemPriorities = [
  Priority.HIGH,
  Priority.MEDIUM,
  Priority.LOW,
] as const;
const allowedNewItemPrioritySet = new Set<Priority>(allowedNewItemPriorities);

function assertNewPriority(priority: Priority | undefined): void {
  if (priority !== undefined && !allowedNewItemPrioritySet.has(priority)) {
    throw new BadRequestException(
      'New items require high, medium, or low priority.',
    );
  }
}

function assertUpdatedPriority(
  currentPriority: Priority,
  nextPriority: Priority | undefined,
): void {
  if (
    nextPriority !== undefined &&
    !allowedNewItemPrioritySet.has(nextPriority) &&
    !(
      nextPriority === Priority.SUGGESTION &&
      currentPriority === Priority.SUGGESTION
    )
  ) {
    throw new BadRequestException(
      'Priority suggestion can only be preserved on historical items.',
    );
  }
}

function getUpdatedPriority(
  currentPriority: Priority,
  nextPriority: Priority | undefined,
): Priority | undefined {
  if (
    currentPriority === Priority.SUGGESTION &&
    nextPriority === Priority.LOW
  ) {
    return undefined;
  }
  return nextPriority;
}

function assertPublicBranchForState(
  state: DevState,
  branch: string | null | undefined,
): void {
  assertBranchFormat(branch);
  if (state !== DevState.TODO && !branch?.trim()) {
    throw new BadRequestException(
      'A Git branch is required for public items outside todo.',
    );
  }
}

function assertBranchFormat(branch: string | null | undefined): void {
  if (branch === null || branch === undefined) return;

  const components = branch.split('/');
  const hasInvalidCharacter = [...branch].some((character) => {
    const code = character.charCodeAt(0);
    return code <= 32 || code === 127 || '\\~^:?*[]'.includes(character);
  });
  if (
    branch.length === 0 ||
    branch.length > 200 ||
    branch.trim() !== branch ||
    branch.startsWith('-') ||
    branch.startsWith('/') ||
    branch.endsWith('/') ||
    branch.endsWith('.') ||
    branch.includes('..') ||
    branch.includes('@{') ||
    branch === '@' ||
    branch.includes('//') ||
    hasInvalidCharacter ||
    components.some(
      (component) =>
        component.length === 0 ||
        component.startsWith('.') ||
        component.endsWith('.lock'),
    )
  ) {
    throw new BadRequestException('Git branch name is invalid.');
  }
}

function assertInternalState(state: DevState): void {
  if (
    state !== DevState.TODO &&
    state !== DevState.IN_PROGRESS &&
    state !== DevState.DONE
  ) {
    throw new BadRequestException('Invalid state for an internal item.');
  }
}

@Injectable()
export class VersionsService {
  constructor(
    @InjectRepository(Version)
    private readonly versionsRepo: Repository<Version>,
    @InjectRepository(VersionItem)
    private readonly itemsRepo: Repository<VersionItem>,
  ) {}

  // ------- VERSION -------
  async create(dto: CreateVersionDto): Promise<Version> {
    // 1. No permitir crear una version si no esta cerrada la version en desarrollo.
    const existingDevVersion = await this.versionsRepo.findOne({
      where: { status: VersionStatus.EN_DESARROLLO },
    });

    if (existingDevVersion) {
      throw new BadRequestException(
        'Cannot create a new version while another is in development.',
      );
    }

    const entity = this.versionsRepo.create({
      version: dto.version,
      releaseDate: dto.releaseDate ? new Date(dto.releaseDate) : undefined,
      notes: dto.notes,
      link: dto.link,
      isActive: dto.isActive ?? false,
      publishedAt: dto.publishedAt ? new Date(dto.publishedAt) : undefined,
      items: dto.items?.map((i) => {
        assertNewPriority(i.priority);
        const state = i.state ?? DevState.TODO;
        assertPublicBranchForState(state, i.branch);
        return this.itemsRepo.create({
          audience: Audience.PUBLIC,
          type: i.type,
          description: i.description,
          scope: i.scope,
          priority: i.priority,
          state,
          branch: i.branch ?? null,
        });
      }),
      status: VersionStatus.EN_DESARROLLO, // Default to development
    });
    return projectVersion(await this.versionsRepo.save(entity));
  }

  async findAll(): Promise<Version[]> {
    const versions = await this.versionsRepo.find({
      order: { releaseDate: 'DESC', createdAt: 'DESC' },
    });
    return versions.map(projectVersion);
  }

  async findOne(id: string): Promise<Version> {
    return projectVersion(await this.findVersion(id));
  }

  private async findVersion(id: string): Promise<Version> {
    const entity = await this.versionsRepo.findOne({ where: { id } });
    if (!entity) throw new NotFoundException(`Version ${id} not found`);
    return entity;
  }

  async update(id: string, dto: UpdateVersionDto) {
    const v = await this.findVersion(id);
    if (dto.version !== undefined) v.version = dto.version;
    if (dto.releaseDate !== undefined)
      v.releaseDate = dto.releaseDate ? new Date(dto.releaseDate) : null;
    if (dto.notes !== undefined) v.notes = dto.notes;
    if (dto.link !== undefined) v.link = dto.link;
    if (dto.isActive !== undefined) v.isActive = dto.isActive;
    if (dto.publishedAt !== undefined)
      v.publishedAt = dto.publishedAt ? new Date(dto.publishedAt) : null;

    // 2. No permitir cerrar una version en desarrollo si hay alguna tarea por hacer, en progreso o en dev.
    // Asumimos que "cerrar" significa cambiar el status a EN_PRODUCCION
    if (
      dto.status === VersionStatus.EN_PRODUCCION &&
      v.status !== VersionStatus.EN_PRODUCCION
    ) {
      const publicItems = v.items.filter(
        (item) => item.audience === Audience.PUBLIC,
      );
      if (publicItems.length === 0) {
        throw new BadRequestException(
          'Cannot release a version without public items.',
        );
      }
      const pendingPublicItems = publicItems.filter(
        (item) => item.state !== DevState.DONE,
      );
      if (pendingPublicItems.length > 0) {
        throw new BadRequestException(
          'Cannot release version with pending public items.',
        );
      }
      v.status = VersionStatus.EN_PRODUCCION;
    }

    return projectVersion(await this.versionsRepo.save(v));
  }

  async remove(id: string): Promise<void> {
    const existing = await this.findVersion(id);

    // 3. No permitir borrar una version si esta en produccion.
    if (existing.status === VersionStatus.EN_PRODUCCION) {
      throw new BadRequestException('Cannot delete a production version.');
    }

    await this.versionsRepo.remove(existing);
  }

  // ------- NESTED ITEMS -------
  async listItems(versionId: string): Promise<VersionItem[]> {
    const version = await this.findVersion(versionId); // valida que exista
    return projectVersionItems(
      await this.itemsRepo.find({
        where: {
          version: { id: version.id },
          audience: Audience.PUBLIC,
        },
        loadEagerRelations: false,
      }),
    );
  }

  async listCurrentVersionItems(): Promise<VersionItem[]> {
    const version = await this.versionsRepo.findOne({
      where: { status: VersionStatus.EN_DESARROLLO },
    });
    if (!version) return [];
    return projectVersionItems(
      await this.itemsRepo.find({
        where: { version: { id: version.id }, audience: Audience.PUBLIC },
        order: { state: 'ASC' },
        loadEagerRelations: false,
      }),
    );
  }

  async listIndependentItems(): Promise<VersionItem[]> {
    return projectVersionItems(
      await this.itemsRepo.find({
        where: { version: IsNull(), audience: Audience.PUBLIC },
        order: { id: 'DESC' }, // O por fecha de creación si existiera
        loadEagerRelations: false,
      }),
    );
  }

  async listInternalItems(
    filters: InternalVersionItemsQueryDto,
  ): Promise<VersionItem[]> {
    const where: FindOptionsWhere<VersionItem> = {
      audience: Audience.INTERNAL,
    };
    if (filters.internalArea) where.internalArea = filters.internalArea;
    if (filters.state === InternalItemBoardState.PENDING) {
      where.state = DevState.TODO;
    } else if (filters.state === InternalItemBoardState.IN_PROGRESS) {
      where.state = DevState.IN_PROGRESS;
    } else if (filters.state === InternalItemBoardState.COMPLETED) {
      where.state = DevState.DONE;
    }
    return projectVersionItems(
      await this.itemsRepo.find({
        where,
        relations: ['version', 'backUser', 'frontUser'],
        order: { id: 'DESC' },
        loadEagerRelations: false,
      }),
    );
  }

  async createItem(
    dto: CreateVersionItemDto,
    versionId?: string,
  ): Promise<VersionItem> {
    assertNewPriority(dto.priority);
    let version: Version | null = null;
    if (versionId) {
      version = await this.findVersion(versionId);
      this.assertPublicVersionWritable(version);
    }

    const item = this.buildPublicItem(this.itemsRepo, dto, version);
    return projectLegacyPriority(await this.itemsRepo.save(item));
  }

  async createPublicItemFromSuggestion(
    suggestionId: string,
    dto: CreateVersionItemFromSuggestionDto,
  ): Promise<VersionItem> {
    return this.createItemFromSuggestion(
      suggestionId,
      Audience.PUBLIC,
      dto.versionId,
      (manager, version) =>
        this.buildPublicItem(manager.getRepository(VersionItem), dto, version),
    );
  }

  async createInternalItem(
    dto: CreateInternalVersionItemDto,
  ): Promise<VersionItem> {
    const version = dto.versionId
      ? await this.findVersion(dto.versionId)
      : null;
    const item = this.buildInternalItem(this.itemsRepo, dto, version);
    return projectLegacyPriority(await this.itemsRepo.save(item));
  }

  async createInternalItemFromSuggestion(
    suggestionId: string,
    dto: CreateInternalVersionItemDto,
  ): Promise<VersionItem> {
    return this.createItemFromSuggestion(
      suggestionId,
      Audience.INTERNAL,
      dto.versionId,
      (manager, version) =>
        this.buildInternalItem(
          manager.getRepository(VersionItem),
          dto,
          version,
        ),
    );
  }

  private async createItemFromSuggestion(
    suggestionId: string,
    audience: Audience,
    versionId: string | null | undefined,
    buildItem: (manager: EntityManager, version: Version | null) => VersionItem,
  ): Promise<VersionItem> {
    return this.itemsRepo.manager.transaction(async (manager) => {
      const suggestionsRepo = manager.getRepository(Suggestion);
      const suggestion = await suggestionsRepo.findOne({
        where: { id: suggestionId },
        lock: { mode: 'pessimistic_write' },
        loadEagerRelations: false,
      });
      if (!suggestion) {
        throw new NotFoundException(`Suggestion ${suggestionId} not found`);
      }
      if (suggestion.audience !== audience) {
        throw new BadRequestException(
          'Suggestion and VersionItem must have compatible audiences',
        );
      }
      if (suggestion.versionItemId || suggestion.versionItem) {
        throw new ConflictException(
          'Suggestion is already linked to a VersionItem.',
        );
      }

      let version: Version | null = null;
      if (versionId) {
        version = await manager.getRepository(Version).findOne({
          where: { id: versionId },
          loadEagerRelations: false,
        });
        if (!version)
          throw new NotFoundException(`Version ${versionId} not found`);
        if (
          audience === Audience.PUBLIC &&
          version.status !== VersionStatus.EN_DESARROLLO
        ) {
          throw new BadRequestException(
            'Public items can only be created in the development version or Backlog.',
          );
        }
      }

      const itemsRepo = manager.getRepository(VersionItem);
      const item = await itemsRepo.save(buildItem(manager, version));
      suggestion.versionItem = item;
      suggestion.versionItemId = item.id;
      await suggestionsRepo.save(suggestion);
      return projectLegacyPriority(item);
    });
  }

  private buildPublicItem(
    itemsRepo: Repository<VersionItem>,
    dto: CreateVersionItemDto,
    version: Version | null,
  ): VersionItem {
    assertNewPriority(dto.priority);
    if (!version && dto.state !== undefined && dto.state !== DevState.TODO) {
      throw new BadRequestException(
        'Public backlog items must remain in todo state.',
      );
    }
    const state = version ? (dto.state ?? DevState.TODO) : DevState.TODO;
    assertPublicBranchForState(state, dto.branch);
    return itemsRepo.create({
      audience: Audience.PUBLIC,
      type: dto.type,
      description: dto.description,
      scope: dto.scope,
      priority: dto.priority,
      state,
      branch: dto.branch ?? null,
      version,
      backUser: dto.backUserId ? { id: dto.backUserId } : undefined,
      frontUser: dto.frontUserId ? { id: dto.frontUserId } : undefined,
    });
  }

  private buildInternalItem(
    itemsRepo: Repository<VersionItem>,
    dto: CreateInternalVersionItemDto,
    version: Version | null,
  ): VersionItem {
    assertNewPriority(dto.priority);
    assertBranchFormat(dto.branch);
    if (dto.internalArea !== undefined && dto.internalArea !== null) {
      this.assertInternalArea(dto.internalArea);
    }
    return itemsRepo.create({
      audience: Audience.INTERNAL,
      type: dto.type,
      description: dto.description,
      scope: dto.scope,
      priority: dto.priority ?? Priority.MEDIUM,
      state: DevState.TODO,
      branch: dto.branch ?? null,
      internalArea: dto.internalArea ?? null,
      version,
      backUser: dto.backUserId ? { id: dto.backUserId } : null,
      frontUser: dto.frontUserId ? { id: dto.frontUserId } : null,
    });
  }

  async updateItem(
    itemId: string,
    dto: UpdateVersionItemDto,
    versionId?: string,
  ): Promise<VersionItem> {
    // Si se pasa versionId, aseguramos que el item pertenece a esa versión
    const whereCondition: FindOptionsWhere<VersionItem> = {
      id: itemId,
      audience: Audience.PUBLIC,
    };
    if (versionId) {
      whereCondition.version = { id: versionId };
    }

    const item = await this.itemsRepo.findOne({
      where: whereCondition,
      relations: ['version'],
    });

    if (!item) {
      if (versionId) {
        throw new NotFoundException(
          `Item ${itemId} not found in version ${versionId}`,
        );
      } else {
        throw new NotFoundException(`Item ${itemId} not found`);
      }
    }

    this.assertPublicVersionWritable(item.version);
    assertUpdatedPriority(item.priority, dto.priority);

    if (dto.type !== undefined) item.type = dto.type;
    if (dto.description !== undefined) item.description = dto.description;
    if (dto.scope !== undefined) item.scope = dto.scope;
    const priority = getUpdatedPriority(item.priority, dto.priority);
    if (priority !== undefined) item.priority = priority;
    if (dto.branch !== undefined) item.branch = dto.branch;

    // Handle user assignments
    if (dto.backUserId !== undefined) {
      item.backUser = dto.backUserId
        ? Object.assign(new User(), { id: dto.backUserId })
        : null;
    }
    if (dto.frontUserId !== undefined) {
      item.frontUser = dto.frontUserId
        ? Object.assign(new User(), { id: dto.frontUserId })
        : null;
    }

    // Handle version assignment
    let newVersion: Version | null | undefined = undefined;
    if (dto.version !== undefined) {
      if (dto.version === null) {
        newVersion = null;
        item.version = null;
      } else {
        newVersion = await this.findVersion(dto.version);
        this.assertPublicVersionWritable(newVersion);
        item.version = newVersion;
      }
    }

    // Determine effective version (current or new)
    const effectiveVersion =
      newVersion !== undefined ? newVersion : item.version;

    if (
      newVersion === null &&
      dto.state !== undefined &&
      dto.state !== DevState.TODO
    ) {
      throw new BadRequestException(
        'Public backlog items must remain in todo state.',
      );
    }

    // Rule 1: State can only be updated if it belongs to a version
    if (dto.state !== undefined) {
      if (!effectiveVersion && dto.state !== DevState.TODO) {
        throw new BadRequestException(
          'Public backlog items must remain in todo state.',
        );
      }
      item.state = dto.state;
    }

    // Rule 2: If unassigned from a version, state must be TODO
    if (newVersion === null) {
      item.state = DevState.TODO;
    } else if (!item.version) {
      // Fallback for existing independent items if touched without version change
      // (Though Rule 1 prevents changing state, this ensures consistency if other fields change)
      item.state = DevState.TODO;
    }

    assertPublicBranchForState(item.state, item.branch);

    return projectLegacyPriority(await this.itemsRepo.save(item));
  }

  async updateInternalItem(
    itemId: string,
    dto: UpdateInternalVersionItemDto,
  ): Promise<VersionItem> {
    const item = await this.itemsRepo.findOne({
      where: { id: itemId, audience: Audience.INTERNAL },
      relations: ['version'],
      loadEagerRelations: false,
    });
    if (!item) throw new NotFoundException(`Internal item ${itemId} not found`);

    assertUpdatedPriority(item.priority, dto.priority);
    if (dto.internalArea !== undefined && dto.internalArea !== null) {
      this.assertInternalArea(dto.internalArea);
    }
    if (dto.branch !== undefined) assertBranchFormat(dto.branch);
    if (dto.state !== undefined) assertInternalState(dto.state);
    if (dto.type !== undefined) item.type = dto.type;
    if (dto.description !== undefined) item.description = dto.description;
    if (dto.scope !== undefined) item.scope = dto.scope;
    const priority = getUpdatedPriority(item.priority, dto.priority);
    if (priority !== undefined) item.priority = priority;
    if (dto.internalArea !== undefined) {
      item.internalArea = dto.internalArea;
    }
    if (dto.state !== undefined) item.state = dto.state;
    if (dto.branch !== undefined) item.branch = dto.branch;
    if (dto.backUserId !== undefined) {
      item.backUser = dto.backUserId
        ? Object.assign(new User(), { id: dto.backUserId })
        : null;
    }
    if (dto.frontUserId !== undefined) {
      item.frontUser = dto.frontUserId
        ? Object.assign(new User(), { id: dto.frontUserId })
        : null;
    }
    if (dto.versionId !== undefined) {
      item.version = dto.versionId
        ? await this.findVersion(dto.versionId)
        : null;
    }

    return projectLegacyPriority(await this.itemsRepo.save(item));
  }

  async removeItem(itemId: string, versionId?: string): Promise<void> {
    await this.removeItemByAudience(itemId, Audience.PUBLIC, versionId);
  }

  async removeInternalItem(itemId: string): Promise<void> {
    await this.removeItemByAudience(itemId, Audience.INTERNAL);
  }

  private async removeItemByAudience(
    itemId: string,
    audience: Audience,
    versionId?: string,
  ): Promise<void> {
    await this.itemsRepo.manager.transaction(async (manager) => {
      const itemsRepo = manager.getRepository(VersionItem);
      const suggestionsRepo = manager.getRepository(Suggestion);
      const whereCondition: FindOptionsWhere<VersionItem> = {
        id: itemId,
        audience,
      };
      if (versionId) whereCondition.version = { id: versionId };

      const item = await itemsRepo.findOne({
        where: whereCondition,
        relations: ['version'],
        loadEagerRelations: false,
      });

      if (!item) {
        if (versionId) {
          throw new NotFoundException(
            `Item ${itemId} not found in version ${versionId}`,
          );
        }
        throw new NotFoundException(`Item ${itemId} not found`);
      }

      if (audience === Audience.PUBLIC) {
        this.assertPublicVersionWritable(item.version);
      }

      await suggestionsRepo.update(
        { versionItemId: item.id },
        {
          versionItemId: null,
          status: SuggestionStatus.IN_PROGRESS,
        },
      );
      await itemsRepo.remove(item);
    });
  }

  async setActive(id: string, active: boolean) {
    const v = await this.findVersion(id);
    v.isActive = active;
    if (active && !v.publishedAt) v.publishedAt = new Date();
    return projectVersion(await this.versionsRepo.save(v));
  }

  async findPublic(): Promise<PublicVersion[]> {
    const all = await this.versionsRepo
      .createQueryBuilder('version')
      .leftJoinAndSelect('version.items', 'item', 'item.audience = :audience', {
        audience: Audience.PUBLIC,
      })
      .where('version.isActive = :isActive', { isActive: true })
      .andWhere('version.status = :status', {
        status: VersionStatus.EN_PRODUCCION,
      })
      .orderBy('version.publishedAt', 'DESC')
      .addOrderBy('version.releaseDate', 'DESC')
      .addOrderBy('version.createdAt', 'DESC')
      .getMany();
    return all.map((version) => this.toPublicVersion(version));
  }

  async findDevStatus() {
    const devVersion = await this.versionsRepo.findOne({
      where: { status: VersionStatus.EN_DESARROLLO },
      relations: ['items', 'items.backUser', 'items.frontUser'],
      order: { createdAt: 'DESC' },
    });

    const backlog = await this.itemsRepo.find({
      where: { version: IsNull(), audience: Audience.PUBLIC },
      relations: ['backUser', 'frontUser'],
      order: { id: 'DESC' },
      loadEagerRelations: false,
    });

    return {
      version: devVersion
        ? {
            ...devVersion,
            items: projectVersionItems(
              devVersion.items.filter(
                (item) => item.audience === Audience.PUBLIC,
              ),
            ),
          }
        : null,
      backlog: projectVersionItems(backlog),
    };
  }

  private assertPublicVersionWritable(version: Version | null): void {
    if (version?.status === VersionStatus.EN_PRODUCCION) {
      throw new BadRequestException(
        'Public items in a production version cannot be changed.',
      );
    }
  }

  private assertInternalArea(area: InternalArea): void {
    if (!isInternalArea(area)) {
      throw new BadRequestException('Unknown internal area.');
    }
  }

  async findLatestDraft(): Promise<Version | null> {
    const draft = await this.versionsRepo.findOne({
      where: { publishedAt: null },
      order: { createdAt: 'DESC' },
      relations: ['items'],
    });
    return draft ? projectVersion(draft) : null;
  }

  async findProductionPaginated(
    page: number = 1,
    limit: number = 9,
  ): Promise<{
    data: PublicVersion[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    const skip = (page - 1) * limit;

    const [data, total] = await this.versionsRepo
      .createQueryBuilder('version')
      .leftJoinAndSelect('version.items', 'item', 'item.audience = :audience', {
        audience: Audience.PUBLIC,
      })
      .where('version.status = :status', {
        status: VersionStatus.EN_PRODUCCION,
      })
      .orderBy('version.publishedAt', 'DESC')
      .addOrderBy('version.releaseDate', 'DESC')
      .addOrderBy('version.createdAt', 'DESC')
      .take(limit)
      .skip(skip)
      .getManyAndCount();

    return {
      data: data.map((version) => this.toPublicVersion(version)),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async findLatestProductionVersion(): Promise<{ version: string } | null> {
    const latestProduction = await this.versionsRepo
      .createQueryBuilder('version')
      .select('version.version')
      .where('version.status = :status', {
        status: VersionStatus.EN_PRODUCCION,
      })
      .orderBy('version.publishedAt', 'DESC')
      .addOrderBy('version.releaseDate', 'DESC')
      .addOrderBy('version.createdAt', 'DESC')
      .getOne();

    if (!latestProduction) {
      return null;
    }

    return { version: latestProduction.version };
  }

  private toPublicVersion(version: Version): PublicVersion {
    return {
      id: version.id,
      version: version.version,
      releaseDate: version.releaseDate,
      notes: version.notes,
      link: version.link,
      createdAt: version.createdAt,
      publishedAt: version.publishedAt,
      items: (version.items ?? [])
        .filter((item) => item.audience === Audience.PUBLIC)
        .map(({ id, type, description }) => ({ id, type, description })),
    };
  }
}
