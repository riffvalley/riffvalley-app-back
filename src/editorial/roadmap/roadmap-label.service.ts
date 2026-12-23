import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreateRoadmapLabelDto } from './dto/create-roadmap-label.dto';
import { RoadmapLabelView } from './dto/roadmap-contracts.dto';
import { UpdateRoadmapLabelDto } from './dto/update-roadmap-label.dto';
import { RoadmapLabel } from './entities/roadmap-label.entity';
import { rethrowRoadmapPersistenceError } from './helpers/roadmap-persistence-error';

@Injectable()
export class RoadmapLabelService {
  constructor(
    @InjectRepository(RoadmapLabel)
    private readonly labelsRepository: Repository<RoadmapLabel>,
  ) {}

  async findAll(): Promise<RoadmapLabelView[]> {
    const labels = await this.labelsRepository.find({
      order: { name: 'ASC', id: 'ASC' },
    });
    return labels.map((label) => this.toView(label));
  }

  async findOne(id: string): Promise<RoadmapLabelView> {
    return this.toView(await this.ensureExists(id));
  }

  async create(dto: CreateRoadmapLabelDto): Promise<RoadmapLabelView> {
    try {
      const label = this.labelsRepository.create({
        name: dto.name,
        color: dto.color,
      });
      const saved = await this.labelsRepository.save(label);
      return this.toView(saved);
    } catch (error) {
      rethrowRoadmapPersistenceError(error);
    }
  }

  async update(
    id: string,
    dto: UpdateRoadmapLabelDto,
  ): Promise<RoadmapLabelView> {
    const label = await this.ensureExists(id);
    if (dto.name !== undefined) label.name = dto.name;
    if (dto.color !== undefined) label.color = dto.color;

    try {
      const saved = await this.labelsRepository.save(label);
      return this.toView(saved);
    } catch (error) {
      rethrowRoadmapPersistenceError(error);
    }
  }

  async remove(id: string): Promise<void> {
    const result = await this.labelsRepository.delete({ id });
    if ((result.affected ?? 0) === 0) {
      throw new NotFoundException('Roadmap label not found');
    }
  }

  async ensureExists(id: string): Promise<RoadmapLabel> {
    const label = await this.labelsRepository.findOne({ where: { id } });
    if (!label) {
      throw new NotFoundException('Roadmap label not found');
    }
    return label;
  }

  private toView(label: RoadmapLabel): RoadmapLabelView {
    return {
      id: label.id,
      name: label.name,
      color: label.color,
    };
  }
}
