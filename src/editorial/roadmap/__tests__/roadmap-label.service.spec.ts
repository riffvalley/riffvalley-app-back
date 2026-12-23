import { ConflictException, NotFoundException } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { RoadmapLabel } from '../entities/roadmap-label.entity';
import { RoadmapLabelService } from '../roadmap-label.service';

const labelId = '00000000-0000-4000-8000-000000000001';

function makeLabel(overrides: Partial<RoadmapLabel> = {}): RoadmapLabel {
  return {
    id: labelId,
    name: 'Platform',
    color: '#f4a7bb',
    objectives: [],
    ...overrides,
  };
}

function duplicateNameError(): QueryFailedError {
  const driverError = Object.assign(new Error('duplicate key'), {
    code: '23505',
    constraint: 'UQ_roadmap_labels_name',
  });
  return new QueryFailedError('INSERT', [], driverError);
}

describe('RoadmapLabelService', () => {
  let labelsRepository: {
    find: jest.Mock;
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    delete: jest.Mock;
  };
  let service: RoadmapLabelService;

  beforeEach(() => {
    labelsRepository = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn((value: Partial<RoadmapLabel>) => value),
      save: jest.fn(),
      delete: jest.fn(),
    };
    service = new RoadmapLabelService(labelsRepository as never);
  });

  it('lists labels ordered by name and maps only label fields', async () => {
    labelsRepository.find.mockResolvedValue([
      makeLabel(),
      makeLabel({ id: 'label-2', name: 'Catalog', color: '#123456' }),
    ]);

    await expect(service.findAll()).resolves.toEqual([
      { id: labelId, name: 'Platform', color: '#f4a7bb' },
      { id: 'label-2', name: 'Catalog', color: '#123456' },
    ]);
    expect(labelsRepository.find).toHaveBeenCalledWith({
      order: { name: 'ASC', id: 'ASC' },
    });
  });

  it('finds one label or reports a missing label', async () => {
    labelsRepository.findOne.mockResolvedValueOnce(makeLabel());
    await expect(service.findOne(labelId)).resolves.toEqual({
      id: labelId,
      name: 'Platform',
      color: '#f4a7bb',
    });

    labelsRepository.findOne.mockResolvedValueOnce(null);
    await expect(service.findOne(labelId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('creates labels and maps duplicate names to conflict errors', async () => {
    const label = makeLabel();
    labelsRepository.create.mockReturnValue(label);
    labelsRepository.save.mockResolvedValue(label);

    await expect(
      service.create({ name: 'Platform', color: '#f4a7bb' }),
    ).resolves.toEqual({ id: labelId, name: 'Platform', color: '#f4a7bb' });
    expect(labelsRepository.create).toHaveBeenCalledWith({
      name: 'Platform',
      color: '#f4a7bb',
    });

    labelsRepository.save.mockRejectedValueOnce(duplicateNameError());
    await expect(
      service.create({ name: 'Platform', color: '#f4a7bb' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('updates only provided label fields and keeps conflict handling', async () => {
    const label = makeLabel();
    labelsRepository.findOne.mockResolvedValue(label);
    labelsRepository.save.mockImplementation(
      async (value: RoadmapLabel) => value,
    );

    await expect(
      service.update(labelId, { color: '#000000' }),
    ).resolves.toEqual({ id: labelId, name: 'Platform', color: '#000000' });
    expect(label.color).toBe('#000000');

    labelsRepository.findOne.mockResolvedValue(makeLabel());
    labelsRepository.save.mockRejectedValueOnce(duplicateNameError());
    await expect(
      service.update(labelId, { name: 'Catalog' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('removes labels and reports missing labels', async () => {
    labelsRepository.delete.mockResolvedValueOnce({ affected: 1 });
    await expect(service.remove(labelId)).resolves.toBeUndefined();
    expect(labelsRepository.delete).toHaveBeenCalledWith({ id: labelId });

    labelsRepository.delete.mockResolvedValueOnce({ affected: 0 });
    await expect(service.remove(labelId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
