import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { RoadmapLabel } from '../entities/roadmap-label.entity';
import { RoadmapObjective } from '../entities/roadmap-objective.entity';
import { RoadmapVersion } from '../entities/roadmap-version.entity';
import { RoadmapYear } from '../entities/roadmap-year.entity';
import { RoadmapService } from '../roadmap.service';

const yearId = '00000000-0000-4000-8000-000000000001';
const versionId = '00000000-0000-4000-8000-000000000002';
const targetVersionId = '00000000-0000-4000-8000-000000000003';
const objectiveId = '00000000-0000-4000-8000-000000000004';
const secondObjectiveId = '00000000-0000-4000-8000-000000000005';
const thirdObjectiveId = '00000000-0000-4000-8000-000000000006';
const labelId = '00000000-0000-4000-8000-000000000007';

function makeLabel(overrides: Partial<RoadmapLabel> = {}): RoadmapLabel {
  return {
    id: labelId,
    name: 'Platform',
    color: '#f4a7bb',
    objectives: [],
    ...overrides,
  };
}

function makeObjective(
  overrides: Partial<RoadmapObjective> = {},
): RoadmapObjective {
  return {
    id: objectiveId,
    versionId,
    title: 'Objective',
    description: 'Description',
    labelId: null,
    label: null,
    order: 0,
    completed: false,
    version: undefined,
    ...overrides,
  };
}

function makeVersion(overrides: Partial<RoadmapVersion> = {}): RoadmapVersion {
  return {
    id: versionId,
    yearId,
    name: 'v1.0',
    order: 0,
    targetDate: null,
    objectives: [],
    year: undefined,
    ...overrides,
  };
}

function makeYear(overrides: Partial<RoadmapYear> = {}): RoadmapYear {
  return {
    id: yearId,
    year: 2026,
    versions: [],
    ...overrides,
  };
}

function duplicateError(
  constraint = 'UQ_roadmap_years_year',
): QueryFailedError {
  const driverError = Object.assign(new Error('duplicate key'), {
    code: '23505',
    constraint,
  });
  return new QueryFailedError('INSERT', [], driverError);
}

describe('RoadmapService', () => {
  let yearsRepository: {
    find: jest.Mock;
    findOne: jest.Mock;
    existsBy: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    delete: jest.Mock;
    manager: { transaction: jest.Mock };
  };
  let versionsRepository: {
    find: jest.Mock;
    findOne: jest.Mock;
    existsBy: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
    manager: { transaction: jest.Mock };
  };
  let objectivesRepository: {
    find: jest.Mock;
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
    manager: { transaction: jest.Mock };
  };
  let labelsRepository: {
    findOne: jest.Mock;
  };
  let manager: {
    getRepository: jest.Mock;
  };
  let transaction: jest.Mock;
  let service: RoadmapService;

  beforeEach(() => {
    yearsRepository = {
      find: jest.fn(),
      findOne: jest.fn(),
      existsBy: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
      manager: { transaction: jest.fn() },
    };
    versionsRepository = {
      find: jest.fn(),
      findOne: jest.fn(),
      existsBy: jest.fn(),
      create: jest.fn((value: Partial<RoadmapVersion>) => value),
      save: jest.fn(),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      manager: { transaction: jest.fn() },
    };
    objectivesRepository = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn((value: Partial<RoadmapObjective>) => value),
      save: jest.fn(),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      manager: { transaction: jest.fn() },
    };
    labelsRepository = {
      findOne: jest.fn(),
    };
    manager = {
      getRepository: jest.fn((entity: unknown) => {
        if (entity === RoadmapYear) return yearsRepository;
        if (entity === RoadmapVersion) return versionsRepository;
        if (entity === RoadmapObjective) return objectivesRepository;
        if (entity === RoadmapLabel) return labelsRepository;
        return undefined;
      }),
    };
    transaction = jest.fn(
      async (work: (entityManager: unknown) => Promise<unknown>) =>
        work(manager),
    );
    yearsRepository.manager.transaction = transaction;
    versionsRepository.manager.transaction = transaction;
    objectivesRepository.manager.transaction = transaction;

    service = new RoadmapService(
      yearsRepository as never,
      versionsRepository as never,
      objectivesRepository as never,
    );
  });

  describe('read contracts', () => {
    it('returns the ordered roadmap hierarchy with labels in one tree', async () => {
      const label = makeLabel();
      const objectiveB = makeObjective({
        id: secondObjectiveId,
        order: 1,
        title: 'Second',
        completed: true,
      });
      const objectiveA = makeObjective({
        id: objectiveId,
        order: 0,
        labelId,
        label,
      });
      const versionB = makeVersion({
        id: targetVersionId,
        name: 'v1.1',
        order: 1,
        targetDate: '2027-01-15',
        objectives: [objectiveB, objectiveA],
      });
      const versionA = makeVersion({ order: 0, objectives: [] });
      yearsRepository.find.mockResolvedValue([
        makeYear({ year: 2025, versions: [] }),
        makeYear({
          year: 2026,
          versions: [versionB, versionA],
        }),
      ]);

      const result = await service.findRoadmap();

      expect(yearsRepository.find).toHaveBeenCalledWith({
        relations: {
          versions: { objectives: { label: true } },
        },
        order: { year: 'DESC' },
      });
      expect(result.map((year) => year.year)).toEqual([2026, 2025]);
      expect(result[0].versions.map((version) => version.name)).toEqual([
        'v1.0',
        'v1.1',
      ]);
      expect(result[0].versions.map((version) => version.targetDate)).toEqual([
        null,
        '2027-01-15',
      ]);
      expect(result[0].versions[1].objectives).toEqual([
        {
          id: objectiveId,
          versionId,
          title: 'Objective',
          description: 'Description',
          labelId,
          order: 0,
          completed: false,
          label: { id: labelId, name: 'Platform', color: '#f4a7bb' },
        },
        {
          id: secondObjectiveId,
          versionId,
          title: 'Second',
          description: 'Description',
          labelId: null,
          order: 1,
          completed: true,
          label: null,
        },
      ]);
    });

    it('finds one year and reports missing years', async () => {
      yearsRepository.findOne.mockResolvedValueOnce(makeYear());
      await expect(service.findYear(yearId)).resolves.toMatchObject({
        id: yearId,
        year: 2026,
      });

      yearsRepository.findOne.mockResolvedValueOnce(null);
      await expect(service.findYear(yearId)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('lists versions by year, objectives by version, and single records', async () => {
      yearsRepository.existsBy.mockResolvedValueOnce(true);
      versionsRepository.find.mockResolvedValueOnce([
        makeVersion({ order: 1, id: targetVersionId, name: 'v1.1' }),
        makeVersion({ order: 0 }),
      ]);
      const versions = await service.findVersionsByYear(yearId);
      expect(versions.map((version) => version.name)).toEqual(['v1.0', 'v1.1']);

      yearsRepository.existsBy.mockResolvedValueOnce(false);
      await expect(service.findVersionsByYear(yearId)).rejects.toBeInstanceOf(
        NotFoundException,
      );

      versionsRepository.existsBy.mockResolvedValueOnce(true);
      objectivesRepository.find.mockResolvedValueOnce([
        makeObjective({ order: 1, id: secondObjectiveId }),
        makeObjective({ order: 0 }),
      ]);
      const objectives = await service.findObjectivesByVersion(versionId);
      expect(objectives.map((objective) => objective.order)).toEqual([0, 1]);

      versionsRepository.existsBy.mockResolvedValueOnce(false);
      await expect(
        service.findObjectivesByVersion(versionId),
      ).rejects.toBeInstanceOf(NotFoundException);

      versionsRepository.findOne.mockResolvedValueOnce(makeVersion());
      await expect(service.findVersion(versionId)).resolves.toMatchObject({
        id: versionId,
      });
      versionsRepository.findOne.mockResolvedValueOnce(null);
      await expect(service.findVersion(versionId)).rejects.toBeInstanceOf(
        NotFoundException,
      );

      objectivesRepository.findOne.mockResolvedValueOnce(
        makeObjective({ label: makeLabel(), labelId }),
      );
      await expect(service.findObjective(objectiveId)).resolves.toMatchObject({
        label: { id: labelId },
      });
      objectivesRepository.findOne.mockResolvedValueOnce(null);
      await expect(service.findObjective(objectiveId)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('year mutations', () => {
    it('creates, updates, and deletes years with conflict and missing-record mapping', async () => {
      yearsRepository.create.mockReturnValue({ year: 2026 });
      yearsRepository.save.mockResolvedValueOnce({ id: yearId, year: 2026 });
      yearsRepository.findOne.mockResolvedValueOnce(makeYear());
      await expect(service.createYear({ year: 2026 })).resolves.toMatchObject({
        id: yearId,
        year: 2026,
      });

      yearsRepository.save.mockRejectedValueOnce(duplicateError());
      await expect(service.createYear({ year: 2026 })).rejects.toBeInstanceOf(
        ConflictException,
      );

      const year = makeYear({ year: 2025 });
      yearsRepository.findOne.mockResolvedValueOnce(year);
      yearsRepository.save.mockResolvedValueOnce(year);
      yearsRepository.findOne.mockResolvedValueOnce(makeYear({ year: 2027 }));
      await expect(
        service.updateYear(yearId, { year: 2027 }),
      ).resolves.toMatchObject({ year: 2027 });
      expect(year.year).toBe(2027);

      yearsRepository.findOne.mockResolvedValueOnce(null);
      await expect(
        service.updateYear(yearId, { year: 2027 }),
      ).rejects.toBeInstanceOf(NotFoundException);

      yearsRepository.delete.mockResolvedValueOnce({ affected: 1 });
      await expect(service.removeYear(yearId)).resolves.toBeUndefined();
      yearsRepository.delete.mockResolvedValueOnce({ affected: 0 });
      await expect(service.removeYear(yearId)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('version mutations and ordering', () => {
    it('creates versions at the end or inserts them at a requested order', async () => {
      yearsRepository.findOne.mockResolvedValue(makeYear());
      versionsRepository.find.mockResolvedValue([
        makeVersion({ order: 0 }),
        makeVersion({ id: targetVersionId, order: 1, name: 'v1.1' }),
      ]);
      versionsRepository.save
        .mockResolvedValueOnce(
          makeVersion({
            id: targetVersionId,
            name: 'v1.2',
            order: 2,
            targetDate: null,
          }),
        )
        .mockResolvedValueOnce(
          makeVersion({
            id: targetVersionId,
            name: 'v1.2',
            order: 0,
            targetDate: '2027-06-30',
          }),
        );
      versionsRepository.findOne
        .mockResolvedValueOnce(
          makeVersion({
            id: targetVersionId,
            name: 'v1.2',
            order: 2,
            targetDate: null,
          }),
        )
        .mockResolvedValueOnce(
          makeVersion({
            id: targetVersionId,
            name: 'v1.2',
            order: 0,
            targetDate: '2027-06-30',
          }),
        );

      await service.createVersion(yearId, { name: 'v1.2' });
      expect(versionsRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ order: 2, targetDate: null }),
      );

      await service.createVersion(yearId, {
        name: 'v1.2',
        order: 0,
        targetDate: '2027-06-30',
      });
      expect(versionsRepository.update).toHaveBeenCalledWith(
        { id: versionId },
        { order: 1 },
      );
      expect(versionsRepository.update).toHaveBeenCalledWith(
        { id: targetVersionId },
        { order: 2 },
      );
      expect(versionsRepository.save).toHaveBeenLastCalledWith(
        expect.objectContaining({ order: 0, targetDate: '2027-06-30' }),
      );
    });

    it('updates and clears version targetDate without changing unrelated fields', async () => {
      const version = makeVersion({
        name: 'v1.0',
        targetDate: '2027-03-31',
      });
      versionsRepository.findOne
        .mockResolvedValueOnce(version)
        .mockResolvedValueOnce(version)
        .mockResolvedValueOnce(makeVersion({ targetDate: null }));
      yearsRepository.findOne.mockResolvedValue(makeYear());
      versionsRepository.save.mockImplementation(
        async (value: RoadmapVersion) => value,
      );

      const cleared = await service.updateVersion(versionId, {
        targetDate: null,
      });

      expect(version.targetDate).toBeNull();
      expect(versionsRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'v1.0', targetDate: null }),
      );
      expect(cleared.targetDate).toBeNull();

      const versionWithoutDate = makeVersion({ targetDate: null });
      versionsRepository.findOne
        .mockResolvedValueOnce(versionWithoutDate)
        .mockResolvedValueOnce(versionWithoutDate)
        .mockResolvedValueOnce(makeVersion({ targetDate: '2027-06-30' }));

      const updated = await service.updateVersion(versionId, {
        targetDate: '2027-06-30',
      });

      expect(versionWithoutDate.targetDate).toBe('2027-06-30');
      expect(updated.targetDate).toBe('2027-06-30');
    });

    it('rejects out-of-range version orders, missing years, and duplicate names', async () => {
      yearsRepository.findOne.mockResolvedValue(makeYear());
      versionsRepository.find.mockResolvedValue([makeVersion()]);
      await expect(
        service.createVersion(yearId, { name: 'v2.0', order: 2 }),
      ).rejects.toBeInstanceOf(BadRequestException);

      yearsRepository.findOne.mockResolvedValueOnce(null);
      await expect(
        service.createVersion(yearId, { name: 'v2.0' }),
      ).rejects.toBeInstanceOf(NotFoundException);

      yearsRepository.findOne.mockResolvedValue(makeYear());
      versionsRepository.find.mockResolvedValue([]);
      versionsRepository.save.mockRejectedValueOnce(
        duplicateError('UQ_roadmap_versions_year_name'),
      );
      await expect(
        service.createVersion(yearId, { name: 'v2.0' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('updates version names and reorders versions within the year', async () => {
      const version = makeVersion({ order: 0, targetDate: '2027-01-01' });
      const sibling = makeVersion({
        id: targetVersionId,
        name: 'v1.1',
        order: 1,
      });
      const third = makeVersion({
        id: secondObjectiveId,
        name: 'v1.2',
        order: 2,
      });
      versionsRepository.findOne
        .mockResolvedValueOnce(version)
        .mockResolvedValueOnce(version)
        .mockResolvedValueOnce(makeVersion({ name: 'v2.0', order: 2 }));
      yearsRepository.findOne.mockResolvedValue(makeYear());
      versionsRepository.find.mockResolvedValue([version, sibling, third]);
      versionsRepository.save.mockResolvedValue(version);

      await service.updateVersion(versionId, { name: 'v2.0', order: 2 });

      expect(versionsRepository.update).toHaveBeenCalledWith(
        { id: targetVersionId },
        { order: 0 },
      );
      expect(versionsRepository.update).toHaveBeenCalledWith(
        { id: secondObjectiveId },
        { order: 1 },
      );
      expect(versionsRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'v2.0',
          order: 2,
          targetDate: '2027-01-01',
        }),
      );
    });

    it('rejects invalid version updates and compacts orders on deletion', async () => {
      versionsRepository.findOne.mockResolvedValueOnce(null);
      await expect(
        service.updateVersion(versionId, { name: 'v2.0' }),
      ).rejects.toBeInstanceOf(NotFoundException);

      const version = makeVersion({ order: 0 });
      versionsRepository.findOne.mockResolvedValueOnce(version);
      yearsRepository.findOne.mockResolvedValue(makeYear());
      versionsRepository.findOne.mockResolvedValueOnce(version);
      versionsRepository.find.mockResolvedValue([version]);
      await expect(
        service.updateVersion(versionId, { order: 1 }),
      ).rejects.toBeInstanceOf(BadRequestException);

      const first = makeVersion({ order: 0 });
      const second = makeVersion({ id: targetVersionId, order: 1 });
      const third = makeVersion({ id: secondObjectiveId, order: 2 });
      versionsRepository.findOne
        .mockResolvedValueOnce(second)
        .mockResolvedValueOnce(second);
      versionsRepository.find.mockResolvedValue([first, second, third]);
      versionsRepository.delete.mockResolvedValueOnce({ affected: 1 });

      await service.removeVersion(targetVersionId);

      expect(versionsRepository.delete).toHaveBeenCalledWith({
        id: targetVersionId,
      });
      expect(versionsRepository.update).toHaveBeenCalledWith(
        { id: secondObjectiveId },
        { order: 1 },
      );
    });
  });

  describe('objective mutations, moves, and reordering', () => {
    it('creates objectives with label validation and order insertion', async () => {
      versionsRepository.findOne.mockResolvedValue(makeVersion());
      labelsRepository.findOne.mockResolvedValue(makeLabel());
      objectivesRepository.find.mockResolvedValue([
        makeObjective({ order: 0 }),
        makeObjective({ id: secondObjectiveId, order: 1 }),
      ]);
      objectivesRepository.save.mockResolvedValue(
        makeObjective({ order: 1, labelId }),
      );
      objectivesRepository.findOne.mockResolvedValue(
        makeObjective({ order: 1, labelId, label: makeLabel() }),
      );

      const created = await service.createObjective(versionId, {
        title: 'Objective',
        description: 'Description',
        labelId,
        order: 1,
      });

      expect(objectivesRepository.update).toHaveBeenCalledWith(
        { id: secondObjectiveId },
        { order: 2 },
      );
      expect(objectivesRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          versionId,
          labelId,
          order: 1,
          completed: false,
        }),
      );
      expect(created.completed).toBe(false);
      expect(created.label).toEqual({
        id: labelId,
        name: 'Platform',
        color: '#f4a7bb',
      });
    });

    it('creates an objective with completed true when requested', async () => {
      versionsRepository.findOne.mockResolvedValue(makeVersion());
      objectivesRepository.find.mockResolvedValue([]);
      objectivesRepository.save.mockResolvedValue(
        makeObjective({ completed: true }),
      );
      objectivesRepository.findOne.mockResolvedValue(
        makeObjective({ completed: true }),
      );

      const created = await service.createObjective(versionId, {
        title: 'Objective',
        description: 'Description',
        completed: true,
      });

      expect(objectivesRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ completed: true }),
      );
      expect(created.completed).toBe(true);
    });

    it('rejects missing versions, missing labels, and invalid objective orders', async () => {
      versionsRepository.findOne.mockResolvedValueOnce(null);
      await expect(
        service.createObjective(versionId, {
          title: 'Objective',
          description: 'Description',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);

      versionsRepository.findOne.mockResolvedValue(makeVersion());
      labelsRepository.findOne.mockResolvedValueOnce(null);
      await expect(
        service.createObjective(versionId, {
          title: 'Objective',
          description: 'Description',
          labelId,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);

      objectivesRepository.find.mockResolvedValue([makeObjective()]);
      await expect(
        service.createObjective(versionId, {
          title: 'Objective',
          description: 'Description',
          order: 2,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('updates objective fields, clears labels, and reorders within the version', async () => {
      const initial = makeObjective({ order: 0 });
      const second = makeObjective({ id: secondObjectiveId, order: 1 });
      const third = makeObjective({ id: thirdObjectiveId, order: 2 });
      const locked = makeObjective({ order: 0, labelId });
      objectivesRepository.findOne
        .mockResolvedValueOnce(initial)
        .mockResolvedValueOnce(locked)
        .mockResolvedValueOnce(
          makeObjective({
            order: 2,
            title: 'Updated',
            description: 'Updated description',
            labelId: null,
            completed: true,
          }),
        );
      versionsRepository.findOne.mockResolvedValue(makeVersion());
      objectivesRepository.find.mockResolvedValue([initial, second, third]);
      objectivesRepository.save.mockResolvedValue(locked);

      const updated = await service.updateObjective(objectiveId, {
        title: 'Updated',
        description: 'Updated description',
        labelId: null,
        order: 2,
        completed: true,
      });

      expect(objectivesRepository.update).toHaveBeenCalledWith(
        { id: secondObjectiveId },
        { order: 0 },
      );
      expect(objectivesRepository.update).toHaveBeenCalledWith(
        { id: thirdObjectiveId },
        { order: 1 },
      );
      expect(objectivesRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Updated',
          description: 'Updated description',
          labelId: null,
          order: 2,
          completed: true,
        }),
      );
      expect(updated).toMatchObject({
        order: 2,
        labelId: null,
        completed: true,
      });
    });

    it('updates completed from true to false without changing order or label', async () => {
      const initial = makeObjective({
        order: 1,
        labelId,
        completed: true,
      });
      const locked = makeObjective({
        order: 1,
        labelId,
        completed: true,
      });
      const final = makeObjective({
        order: 1,
        labelId,
        completed: false,
        label: makeLabel(),
      });
      objectivesRepository.findOne
        .mockResolvedValueOnce(initial)
        .mockResolvedValueOnce(locked)
        .mockResolvedValueOnce(final);
      versionsRepository.findOne.mockResolvedValue(makeVersion());
      objectivesRepository.save.mockResolvedValue(locked);

      const updated = await service.updateObjective(objectiveId, {
        completed: false,
      });

      expect(objectivesRepository.update).not.toHaveBeenCalled();
      expect(objectivesRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          order: 1,
          labelId,
          completed: false,
        }),
      );
      expect(updated).toMatchObject({
        order: 1,
        labelId,
        completed: false,
      });
    });

    it('moves objectives within the same version and between different versions', async () => {
      const objective = makeObjective({ order: 0 });
      const second = makeObjective({ id: secondObjectiveId, order: 1 });
      const targetFirst = makeObjective({
        id: thirdObjectiveId,
        versionId: targetVersionId,
        order: 0,
      });
      objectivesRepository.findOne
        .mockResolvedValueOnce(objective)
        .mockResolvedValueOnce(objective)
        .mockResolvedValueOnce(
          makeObjective({ versionId: targetVersionId, order: 0 }),
        );
      versionsRepository.findOne.mockImplementation(
        async (options: { where: { id: string } }) => ({
          ...makeVersion({ id: options.where.id }),
        }),
      );
      objectivesRepository.find
        .mockResolvedValueOnce([objective, second])
        .mockResolvedValueOnce([targetFirst]);

      await service.moveObjective(objectiveId, {
        versionId: targetVersionId,
        order: 0,
      });

      expect(objectivesRepository.update).toHaveBeenCalledWith(
        { id: thirdObjectiveId },
        { order: 1 },
      );
      expect(objectivesRepository.update).toHaveBeenCalledWith(
        { id: objectiveId },
        { versionId: targetVersionId, order: 0 },
      );
      expect(objectivesRepository.update).toHaveBeenCalledWith(
        { id: secondObjectiveId },
        { order: 0 },
      );
    });

    it('reorders objectives using an exact ordered id set and compacts on delete', async () => {
      const first = makeObjective({ order: 0 });
      const second = makeObjective({ id: secondObjectiveId, order: 1 });
      const third = makeObjective({ id: thirdObjectiveId, order: 2 });
      versionsRepository.findOne.mockResolvedValue(makeVersion());
      objectivesRepository.find.mockResolvedValueOnce([first, second, third]);
      objectivesRepository.update
        .mockResolvedValueOnce({ affected: 1 })
        .mockResolvedValueOnce({ affected: 1 })
        .mockResolvedValueOnce({ affected: 1 });
      versionsRepository.existsBy.mockResolvedValue(true);
      objectivesRepository.find.mockResolvedValue([
        { ...third, order: 0 },
        { ...first, order: 1 },
        { ...second, order: 2 },
      ]);

      const reordered = await service.reorderObjectives(versionId, {
        objectiveIds: [thirdObjectiveId, objectiveId, secondObjectiveId],
      });

      expect(objectivesRepository.update).toHaveBeenCalledWith(
        { id: thirdObjectiveId },
        { order: 0 },
      );
      expect(objectivesRepository.update).toHaveBeenCalledWith(
        { id: objectiveId },
        { order: 1 },
      );
      expect(objectivesRepository.update).toHaveBeenCalledWith(
        { id: secondObjectiveId },
        { order: 2 },
      );
      expect(reordered.map((objective) => objective.order)).toEqual([0, 1, 2]);

      await expect(
        service.reorderObjectives(versionId, {
          objectiveIds: [objectiveId],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      objectivesRepository.findOne
        .mockResolvedValueOnce(second)
        .mockResolvedValueOnce(second);
      objectivesRepository.find.mockResolvedValue([first, second, third]);
      await service.removeObjective(secondObjectiveId);
      expect(objectivesRepository.delete).toHaveBeenCalledWith({
        id: secondObjectiveId,
      });
      expect(objectivesRepository.update).toHaveBeenCalledWith(
        { id: thirdObjectiveId },
        { order: 1 },
      );
    });

    it('rejects moves to missing versions and invalid move positions', async () => {
      const objective = makeObjective({ order: 0 });
      objectivesRepository.findOne.mockResolvedValueOnce(objective);
      versionsRepository.findOne.mockResolvedValueOnce(null);
      await expect(
        service.moveObjective(objectiveId, { versionId: targetVersionId }),
      ).rejects.toBeInstanceOf(NotFoundException);

      objectivesRepository.findOne.mockResolvedValueOnce(objective);
      versionsRepository.findOne.mockResolvedValueOnce(makeVersion());
      objectivesRepository.findOne.mockResolvedValueOnce(objective);
      objectivesRepository.find.mockResolvedValueOnce([objective]);
      await expect(
        service.moveObjective(objectiveId, {
          versionId,
          order: 5,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
