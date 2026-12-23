import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { CreateRoadmapObjectiveDto } from './dto/create-roadmap-objective.dto';
import { CreateRoadmapVersionDto } from './dto/create-roadmap-version.dto';
import { CreateRoadmapYearDto } from './dto/create-roadmap-year.dto';
import { MoveRoadmapObjectiveDto } from './dto/move-roadmap-objective.dto';
import { ReorderRoadmapObjectivesDto } from './dto/reorder-roadmap-objectives.dto';
import {
  RoadmapLabelView,
  RoadmapObjectiveView,
  RoadmapVersionView,
  RoadmapYearView,
} from './dto/roadmap-contracts.dto';
import { UpdateRoadmapObjectiveDto } from './dto/update-roadmap-objective.dto';
import { UpdateRoadmapVersionDto } from './dto/update-roadmap-version.dto';
import { UpdateRoadmapYearDto } from './dto/update-roadmap-year.dto';
import { RoadmapLabel } from './entities/roadmap-label.entity';
import { RoadmapObjective } from './entities/roadmap-objective.entity';
import { RoadmapVersion } from './entities/roadmap-version.entity';
import { RoadmapYear } from './entities/roadmap-year.entity';
import {
  assertOrderInRange,
  assertReorderedObjectiveIds,
  insertIdAtOrder,
  moveIdToOrder,
} from './helpers/roadmap-order';
import { rethrowRoadmapPersistenceError } from './helpers/roadmap-persistence-error';

@Injectable()
export class RoadmapService {
  constructor(
    @InjectRepository(RoadmapYear)
    private readonly yearsRepository: Repository<RoadmapYear>,
    @InjectRepository(RoadmapVersion)
    private readonly versionsRepository: Repository<RoadmapVersion>,
    @InjectRepository(RoadmapObjective)
    private readonly objectivesRepository: Repository<RoadmapObjective>,
  ) {}

  async findRoadmap(): Promise<RoadmapYearView[]> {
    const years = await this.yearsRepository.find({
      relations: {
        versions: {
          objectives: {
            label: true,
          },
        },
      },
      order: { year: 'DESC' },
    });
    return this.toYearViews(years);
  }

  async findYears(): Promise<RoadmapYearView[]> {
    return this.findRoadmap();
  }

  async findYear(id: string): Promise<RoadmapYearView> {
    const year = await this.yearsRepository.findOne({
      where: { id },
      relations: {
        versions: {
          objectives: {
            label: true,
          },
        },
      },
      order: { year: 'DESC' },
    });
    if (!year) {
      throw new NotFoundException('Roadmap year not found');
    }
    return this.toYearView(year);
  }

  async findVersionsByYear(yearId: string): Promise<RoadmapVersionView[]> {
    const exists = await this.yearsRepository.existsBy({ id: yearId });
    if (!exists) {
      throw new NotFoundException('Roadmap year not found');
    }

    const versions = await this.versionsRepository.find({
      where: { yearId },
      relations: {
        objectives: {
          label: true,
        },
      },
      order: { order: 'ASC' },
    });
    return this.toVersionViews(versions);
  }

  async findVersion(id: string): Promise<RoadmapVersionView> {
    const version = await this.versionsRepository.findOne({
      where: { id },
      relations: {
        objectives: {
          label: true,
        },
      },
      order: { order: 'ASC' },
    });
    if (!version) {
      throw new NotFoundException('Roadmap version not found');
    }
    return this.toVersionView(version);
  }

  async findObjectivesByVersion(
    versionId: string,
  ): Promise<RoadmapObjectiveView[]> {
    const exists = await this.versionsRepository.existsBy({ id: versionId });
    if (!exists) {
      throw new NotFoundException('Roadmap version not found');
    }

    const objectives = await this.objectivesRepository.find({
      where: { versionId },
      relations: { label: true },
      order: { order: 'ASC' },
    });
    return this.toObjectiveViews(objectives);
  }

  async findObjective(id: string): Promise<RoadmapObjectiveView> {
    const objective = await this.objectivesRepository.findOne({
      where: { id },
      relations: { label: true },
    });
    if (!objective) {
      throw new NotFoundException('Roadmap objective not found');
    }
    return this.toObjectiveView(objective);
  }

  async createYear(dto: CreateRoadmapYearDto): Promise<RoadmapYearView> {
    try {
      const year = await this.yearsRepository.save(
        this.yearsRepository.create({ year: dto.year }),
      );
      return this.findYear(year.id);
    } catch (error) {
      rethrowRoadmapPersistenceError(error);
    }
  }

  async updateYear(
    id: string,
    dto: UpdateRoadmapYearDto,
  ): Promise<RoadmapYearView> {
    const year = await this.yearsRepository.findOne({ where: { id } });
    if (!year) {
      throw new NotFoundException('Roadmap year not found');
    }
    if (dto.year !== undefined) {
      year.year = dto.year;
    }

    try {
      await this.yearsRepository.save(year);
    } catch (error) {
      rethrowRoadmapPersistenceError(error);
    }
    return this.findYear(id);
  }

  async removeYear(id: string): Promise<void> {
    try {
      const result = await this.yearsRepository.delete({ id });
      if ((result.affected ?? 0) === 0) {
        throw new NotFoundException('Roadmap year not found');
      }
    } catch (error) {
      rethrowRoadmapPersistenceError(error);
    }
  }

  async createVersion(
    yearId: string,
    dto: CreateRoadmapVersionDto,
  ): Promise<RoadmapVersionView> {
    let createdId: string | undefined;

    try {
      await this.versionsRepository.manager.transaction(async (manager) => {
        const year = await this.lockYear(manager, yearId);
        if (!year) {
          throw new NotFoundException('Roadmap year not found');
        }

        const versionRepository = manager.getRepository(RoadmapVersion);
        const existing = await versionRepository.find({
          where: { yearId },
          order: { order: 'ASC' },
        });
        const targetOrder = dto.order ?? existing.length;
        assertOrderInRange(targetOrder, existing.length, 'Roadmap version');

        const version = versionRepository.create({
          yearId,
          name: dto.name,
          order: targetOrder,
          targetDate: dto.targetDate ?? null,
        });
        const saved = await versionRepository.save(version);
        await this.applyVersionOrder(
          versionRepository,
          [...existing, saved],
          insertIdAtOrder(
            existing.map((sibling) => sibling.id),
            saved.id,
            targetOrder,
            'Roadmap version',
          ),
        );
        createdId = saved.id;
      });
    } catch (error) {
      rethrowRoadmapPersistenceError(error);
    }

    if (!createdId) {
      throw new InternalServerErrorException(
        'Roadmap version could not be created',
      );
    }
    return this.findVersion(createdId);
  }

  async updateVersion(
    id: string,
    dto: UpdateRoadmapVersionDto,
  ): Promise<RoadmapVersionView> {
    const initial = await this.versionsRepository.findOne({ where: { id } });
    if (!initial) {
      throw new NotFoundException('Roadmap version not found');
    }

    try {
      await this.versionsRepository.manager.transaction(async (manager) => {
        const year = await this.lockYear(manager, initial.yearId);
        if (!year) {
          throw new NotFoundException('Roadmap year not found');
        }

        const versionRepository = manager.getRepository(RoadmapVersion);
        const version = await versionRepository.findOne({
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!version) {
          throw new NotFoundException('Roadmap version not found');
        }

        if (dto.name !== undefined) {
          version.name = dto.name;
        }
        if (dto.targetDate !== undefined) {
          version.targetDate = dto.targetDate;
        }

        if (dto.order !== undefined && dto.order !== version.order) {
          const siblings = await versionRepository.find({
            where: { yearId: version.yearId },
            order: { order: 'ASC' },
          });
          const orderedIds = moveIdToOrder(
            siblings.map((sibling) => sibling.id),
            version.id,
            dto.order,
            'Roadmap version',
          );
          await this.applyVersionOrder(
            versionRepository,
            siblings,
            orderedIds,
            version.id,
          );
          version.order = dto.order;
        }

        await versionRepository.save(version);
      });
    } catch (error) {
      rethrowRoadmapPersistenceError(error);
    }
    return this.findVersion(id);
  }

  async removeVersion(id: string): Promise<void> {
    const initial = await this.versionsRepository.findOne({ where: { id } });
    if (!initial) {
      throw new NotFoundException('Roadmap version not found');
    }

    try {
      await this.versionsRepository.manager.transaction(async (manager) => {
        const year = await this.lockYear(manager, initial.yearId);
        if (!year) {
          throw new NotFoundException('Roadmap year not found');
        }

        const versionRepository = manager.getRepository(RoadmapVersion);
        const version = await versionRepository.findOne({
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!version) {
          throw new NotFoundException('Roadmap version not found');
        }

        const siblings = await versionRepository.find({
          where: { yearId: version.yearId },
          order: { order: 'ASC' },
        });
        await versionRepository.delete({ id: version.id });

        const remaining = siblings.filter(
          (sibling) => sibling.id !== version.id,
        );
        await this.applyVersionOrder(
          versionRepository,
          remaining,
          remaining.map((sibling) => sibling.id),
        );
      });
    } catch (error) {
      rethrowRoadmapPersistenceError(error);
    }
  }

  async createObjective(
    versionId: string,
    dto: CreateRoadmapObjectiveDto,
  ): Promise<RoadmapObjectiveView> {
    let createdId: string | undefined;

    try {
      await this.objectivesRepository.manager.transaction(async (manager) => {
        const version = await this.lockVersion(manager, versionId);
        if (!version) {
          throw new NotFoundException('Roadmap version not found');
        }

        const labelId = await this.resolveLabelId(manager, dto.labelId);
        const objectiveRepository = manager.getRepository(RoadmapObjective);
        const existing = await objectiveRepository.find({
          where: { versionId },
          order: { order: 'ASC' },
        });
        const targetOrder = dto.order ?? existing.length;
        assertOrderInRange(targetOrder, existing.length, 'Roadmap objective');

        const objective = objectiveRepository.create({
          versionId,
          title: dto.title,
          description: dto.description,
          labelId,
          order: targetOrder,
          completed: dto.completed ?? false,
        });
        const saved = await objectiveRepository.save(objective);
        await this.applyObjectiveOrder(
          objectiveRepository,
          [...existing, saved],
          insertIdAtOrder(
            existing.map((sibling) => sibling.id),
            saved.id,
            targetOrder,
            'Roadmap objective',
          ),
        );
        createdId = saved.id;
      });
    } catch (error) {
      rethrowRoadmapPersistenceError(error);
    }

    if (!createdId) {
      throw new InternalServerErrorException(
        'Roadmap objective could not be created',
      );
    }
    return this.findObjective(createdId);
  }

  async updateObjective(
    id: string,
    dto: UpdateRoadmapObjectiveDto,
  ): Promise<RoadmapObjectiveView> {
    const initial = await this.objectivesRepository.findOne({ where: { id } });
    if (!initial) {
      throw new NotFoundException('Roadmap objective not found');
    }

    try {
      await this.objectivesRepository.manager.transaction(async (manager) => {
        const version = await this.lockVersion(manager, initial.versionId);
        if (!version) {
          throw new NotFoundException('Roadmap version not found');
        }

        const objectiveRepository = manager.getRepository(RoadmapObjective);
        const objective = await objectiveRepository.findOne({
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!objective) {
          throw new NotFoundException('Roadmap objective not found');
        }
        if (objective.versionId !== initial.versionId) {
          throw new ConflictException(
            'Roadmap objective changed concurrently; retry',
          );
        }

        if (dto.labelId !== undefined && dto.labelId !== null) {
          const label = await manager
            .getRepository(RoadmapLabel)
            .findOne({ where: { id: dto.labelId } });
          if (!label) {
            throw new NotFoundException('Roadmap label not found');
          }
        }

        if (dto.title !== undefined) {
          objective.title = dto.title;
        }
        if (dto.completed !== undefined) {
          objective.completed = dto.completed;
        }
        if (dto.description !== undefined) {
          objective.description = dto.description;
        }
        if (dto.labelId !== undefined) {
          objective.labelId = dto.labelId;
        }

        if (dto.order !== undefined && dto.order !== objective.order) {
          const siblings = await objectiveRepository.find({
            where: { versionId: objective.versionId },
            order: { order: 'ASC' },
          });
          const orderedIds = moveIdToOrder(
            siblings.map((sibling) => sibling.id),
            objective.id,
            dto.order,
            'Roadmap objective',
          );
          await this.applyObjectiveOrder(
            objectiveRepository,
            siblings,
            orderedIds,
            objective.id,
          );
          objective.order = dto.order;
        }

        await objectiveRepository.save(objective);
      });
    } catch (error) {
      rethrowRoadmapPersistenceError(error);
    }
    return this.findObjective(id);
  }

  async moveObjective(
    id: string,
    dto: MoveRoadmapObjectiveDto,
  ): Promise<RoadmapObjectiveView> {
    const initial = await this.objectivesRepository.findOne({ where: { id } });
    if (!initial) {
      throw new NotFoundException('Roadmap objective not found');
    }

    try {
      await this.objectivesRepository.manager.transaction(async (manager) => {
        const versionIds = [
          ...new Set([initial.versionId, dto.versionId]),
        ].sort();
        for (const versionId of versionIds) {
          const version = await this.lockVersion(manager, versionId);
          if (!version) {
            throw new NotFoundException('Roadmap version not found');
          }
        }

        const objectiveRepository = manager.getRepository(RoadmapObjective);
        const objective = await objectiveRepository.findOne({
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!objective) {
          throw new NotFoundException('Roadmap objective not found');
        }
        if (objective.versionId !== initial.versionId) {
          throw new ConflictException(
            'Roadmap objective changed concurrently; retry',
          );
        }

        const sourceVersionId = objective.versionId;
        const targetVersionId = dto.versionId;

        if (sourceVersionId === targetVersionId) {
          if (dto.order === undefined || dto.order === objective.order) {
            return;
          }

          const siblings = await objectiveRepository.find({
            where: { versionId: sourceVersionId },
            order: { order: 'ASC' },
          });
          const orderedIds = moveIdToOrder(
            siblings.map((sibling) => sibling.id),
            objective.id,
            dto.order,
            'Roadmap objective',
          );
          await this.applyObjectiveOrder(
            objectiveRepository,
            siblings,
            orderedIds,
            objective.id,
          );
          await objectiveRepository.update(
            { id: objective.id },
            { order: dto.order },
          );
          return;
        }

        const sourceObjectives = await objectiveRepository.find({
          where: { versionId: sourceVersionId },
          order: { order: 'ASC' },
        });
        const targetObjectives = await objectiveRepository.find({
          where: { versionId: targetVersionId },
          order: { order: 'ASC' },
        });
        const targetOrder = dto.order ?? targetObjectives.length;
        assertOrderInRange(
          targetOrder,
          targetObjectives.length,
          'Roadmap objective',
        );

        await objectiveRepository.update(
          { id: objective.id },
          { versionId: targetVersionId, order: targetOrder },
        );
        await this.applyObjectiveOrder(
          objectiveRepository,
          [
            ...targetObjectives,
            { ...objective, versionId: targetVersionId, order: targetOrder },
          ],
          insertIdAtOrder(
            targetObjectives.map((targetObjective) => targetObjective.id),
            objective.id,
            targetOrder,
            'Roadmap objective',
          ),
        );

        const remainingSource = sourceObjectives.filter(
          (sourceObjective) => sourceObjective.id !== objective.id,
        );
        await this.applyObjectiveOrder(
          objectiveRepository,
          remainingSource,
          remainingSource.map((sourceObjective) => sourceObjective.id),
        );
      });
    } catch (error) {
      rethrowRoadmapPersistenceError(error);
    }
    return this.findObjective(id);
  }

  async reorderObjectives(
    versionId: string,
    dto: ReorderRoadmapObjectivesDto,
  ): Promise<RoadmapObjectiveView[]> {
    try {
      await this.objectivesRepository.manager.transaction(async (manager) => {
        const version = await this.lockVersion(manager, versionId);
        if (!version) {
          throw new NotFoundException('Roadmap version not found');
        }

        const objectiveRepository = manager.getRepository(RoadmapObjective);
        const objectives = await objectiveRepository.find({
          where: { versionId },
          order: { order: 'ASC' },
        });
        assertReorderedObjectiveIds(
          objectives.map((objective) => objective.id),
          dto.objectiveIds,
        );

        await this.applyObjectiveOrder(
          objectiveRepository,
          objectives,
          dto.objectiveIds,
        );
      });
    } catch (error) {
      rethrowRoadmapPersistenceError(error);
    }
    return this.findObjectivesByVersion(versionId);
  }

  async removeObjective(id: string): Promise<void> {
    const initial = await this.objectivesRepository.findOne({ where: { id } });
    if (!initial) {
      throw new NotFoundException('Roadmap objective not found');
    }

    try {
      await this.objectivesRepository.manager.transaction(async (manager) => {
        const version = await this.lockVersion(manager, initial.versionId);
        if (!version) {
          throw new NotFoundException('Roadmap version not found');
        }

        const objectiveRepository = manager.getRepository(RoadmapObjective);
        const objective = await objectiveRepository.findOne({
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!objective) {
          throw new NotFoundException('Roadmap objective not found');
        }
        if (objective.versionId !== initial.versionId) {
          throw new ConflictException(
            'Roadmap objective changed concurrently; retry',
          );
        }

        const siblings = await objectiveRepository.find({
          where: { versionId: objective.versionId },
          order: { order: 'ASC' },
        });
        await objectiveRepository.delete({ id: objective.id });

        const remaining = siblings.filter(
          (sibling) => sibling.id !== objective.id,
        );
        await this.applyObjectiveOrder(
          objectiveRepository,
          remaining,
          remaining.map((sibling) => sibling.id),
        );
      });
    } catch (error) {
      rethrowRoadmapPersistenceError(error);
    }
  }

  private lockYear(
    manager: EntityManager,
    id: string,
  ): Promise<RoadmapYear | null> {
    return manager.getRepository(RoadmapYear).findOne({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
  }

  private lockVersion(
    manager: EntityManager,
    id: string,
  ): Promise<RoadmapVersion | null> {
    return manager.getRepository(RoadmapVersion).findOne({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
  }

  private async applyVersionOrder(
    repository: Repository<RoadmapVersion>,
    versions: RoadmapVersion[],
    orderedIds: string[],
    skipId?: string,
  ): Promise<void> {
    const versionsById = new Map(
      versions.map((version) => [version.id, version]),
    );
    for (let index = 0; index < orderedIds.length; index += 1) {
      const version = versionsById.get(orderedIds[index]);
      if (!version || version.id === skipId || version.order === index) {
        continue;
      }
      await repository.update({ id: version.id }, { order: index });
    }
  }

  private async applyObjectiveOrder(
    repository: Repository<RoadmapObjective>,
    objectives: RoadmapObjective[],
    orderedIds: string[],
    skipId?: string,
  ): Promise<void> {
    const objectivesById = new Map(
      objectives.map((objective) => [objective.id, objective]),
    );
    for (let index = 0; index < orderedIds.length; index += 1) {
      const objective = objectivesById.get(orderedIds[index]);
      if (!objective || objective.id === skipId || objective.order === index) {
        continue;
      }
      await repository.update({ id: objective.id }, { order: index });
    }
  }

  private async resolveLabelId(
    manager: EntityManager,
    labelId: string | null | undefined,
  ): Promise<string | null> {
    if (labelId === undefined || labelId === null) {
      return null;
    }

    const label = await manager
      .getRepository(RoadmapLabel)
      .findOne({ where: { id: labelId } });
    if (!label) {
      throw new NotFoundException('Roadmap label not found');
    }
    return label.id;
  }

  private toYearViews(years: RoadmapYear[]): RoadmapYearView[] {
    return [...years]
      .sort(
        (left, right) =>
          right.year - left.year || left.id.localeCompare(right.id),
      )
      .map((year) => this.toYearView(year));
  }

  private toYearView(year: RoadmapYear): RoadmapYearView {
    return {
      id: year.id,
      year: year.year,
      versions: this.toVersionViews(year.versions ?? []),
    };
  }

  private toVersionViews(versions: RoadmapVersion[]): RoadmapVersionView[] {
    return [...versions]
      .sort(
        (left, right) =>
          left.order - right.order || left.id.localeCompare(right.id),
      )
      .map((version) => this.toVersionView(version));
  }

  private toVersionView(version: RoadmapVersion): RoadmapVersionView {
    return {
      id: version.id,
      yearId: version.yearId,
      name: version.name,
      order: version.order,
      targetDate: version.targetDate ?? null,
      objectives: this.toObjectiveViews(version.objectives ?? []),
    };
  }

  private toObjectiveViews(
    objectives: RoadmapObjective[],
  ): RoadmapObjectiveView[] {
    return [...objectives]
      .sort(
        (left, right) =>
          left.order - right.order || left.id.localeCompare(right.id),
      )
      .map((objective) => this.toObjectiveView(objective));
  }

  private toObjectiveView(objective: RoadmapObjective): RoadmapObjectiveView {
    const label: RoadmapLabelView | null = objective.label
      ? {
          id: objective.label.id,
          name: objective.label.name,
          color: objective.label.color,
        }
      : null;

    return {
      id: objective.id,
      versionId: objective.versionId,
      title: objective.title,
      description: objective.description,
      labelId: objective.labelId ?? null,
      order: objective.order,
      completed: objective.completed ?? false,
      label,
    };
  }
}
