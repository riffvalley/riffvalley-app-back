import { ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateRoadmapLabelDto } from '../dto/create-roadmap-label.dto';
import { CreateRoadmapObjectiveDto } from '../dto/create-roadmap-objective.dto';
import { CreateRoadmapVersionDto } from '../dto/create-roadmap-version.dto';
import { CreateRoadmapYearDto } from '../dto/create-roadmap-year.dto';
import { MoveRoadmapObjectiveDto } from '../dto/move-roadmap-objective.dto';
import { ReorderRoadmapObjectivesDto } from '../dto/reorder-roadmap-objectives.dto';
import { UpdateRoadmapLabelDto } from '../dto/update-roadmap-label.dto';
import { UpdateRoadmapObjectiveDto } from '../dto/update-roadmap-objective.dto';
import { UpdateRoadmapVersionDto } from '../dto/update-roadmap-version.dto';
import { UpdateRoadmapYearDto } from '../dto/update-roadmap-year.dto';

const labelId = '00000000-0000-4000-8000-000000000001';
const objectiveId = '00000000-0000-4000-8000-000000000002';
const versionId = '00000000-0000-4000-8000-000000000003';

async function errorsFor<T extends object>(
  dto: new () => T,
  value: object,
): Promise<string[]> {
  const instance = plainToInstance(dto, value);
  const errors = await validate(instance);
  return errors.flatMap((error) => Object.keys(error.constraints ?? {}));
}

describe('Roadmap DTO validation', () => {
  it('validates years as integers between 1 and 9999 and accepts numeric strings', async () => {
    expect(await errorsFor(CreateRoadmapYearDto, { year: 2026 })).toHaveLength(
      0,
    );
    const parsed = plainToInstance(CreateRoadmapYearDto, { year: '2026' });
    expect(await validate(parsed)).toHaveLength(0);
    expect(parsed.year).toBe(2026);

    for (const year of [0, 10000, 2026.5, 'abc', null, undefined]) {
      expect(await errorsFor(CreateRoadmapYearDto, { year })).not.toHaveLength(
        0,
      );
    }
    expect(await errorsFor(UpdateRoadmapYearDto, { year: 2027 })).toHaveLength(
      0,
    );
    expect(await errorsFor(UpdateRoadmapYearDto, { year: null })).not.toEqual(
      [],
    );
  });

  it('trims version names and validates optional non-negative orders', async () => {
    const parsed = plainToInstance(CreateRoadmapVersionDto, {
      name: '  v1.0  ',
      order: '1',
    });
    expect(await validate(parsed)).toHaveLength(0);
    expect(parsed).toMatchObject({ name: 'v1.0', order: 1 });

    for (const name of ['', '   ', null, undefined, 'x'.repeat(101)]) {
      expect(
        await errorsFor(CreateRoadmapVersionDto, { name }),
      ).not.toHaveLength(0);
    }
    for (const order of [-1, 1.5, 'abc', null]) {
      expect(
        await errorsFor(UpdateRoadmapVersionDto, { order }),
      ).not.toHaveLength(0);
    }
    expect(
      await errorsFor(UpdateRoadmapVersionDto, { name: 'v1.1', order: 0 }),
    ).toHaveLength(0);
    expect(
      await errorsFor(UpdateRoadmapVersionDto, { name: null }),
    ).not.toHaveLength(0);
  });

  it('validates optional nullable version target dates as real calendar dates', async () => {
    expect(
      await errorsFor(CreateRoadmapVersionDto, {
        name: 'v1.0',
        targetDate: '2026-10-01',
      }),
    ).toHaveLength(0);
    expect(
      await errorsFor(CreateRoadmapVersionDto, {
        name: 'v1.0',
        targetDate: null,
      }),
    ).toHaveLength(0);
    expect(
      await errorsFor(CreateRoadmapVersionDto, { name: 'v1.0' }),
    ).toHaveLength(0);

    for (const targetDate of [
      '',
      '2026-2-1',
      '2026-02-30',
      '2026-13-01',
      '2026-10-01T00:00:00.000Z',
      'not-a-date',
      20261001,
    ]) {
      expect(
        await errorsFor(CreateRoadmapVersionDto, {
          name: 'v1.0',
          targetDate,
        }),
      ).not.toHaveLength(0);
    }

    expect(
      await errorsFor(UpdateRoadmapVersionDto, { targetDate: null }),
    ).toHaveLength(0);
    expect(
      await errorsFor(UpdateRoadmapVersionDto, {
        targetDate: '2026-12-31',
      }),
    ).toHaveLength(0);
    expect(
      await errorsFor(UpdateRoadmapVersionDto, {
        targetDate: '2026-02-30',
      }),
    ).not.toHaveLength(0);
  });

  it('validates objective fields, nullable label ids, and order positions', async () => {
    const valid = {
      title: '  Public roadmap  ',
      description: 'Publish the roadmap in the app',
      labelId,
      order: 0,
      completed: false,
    };
    const parsed = plainToInstance(CreateRoadmapObjectiveDto, valid);
    expect(await validate(parsed)).toHaveLength(0);
    expect(parsed.title).toBe('Public roadmap');

    expect(
      await errorsFor(CreateRoadmapObjectiveDto, {
        ...valid,
        labelId: null,
        completed: true,
        order: undefined,
      }),
    ).toHaveLength(0);
    for (const completed of ['true', 1, null]) {
      expect(
        await errorsFor(CreateRoadmapObjectiveDto, { ...valid, completed }),
      ).not.toHaveLength(0);
    }
    for (const title of ['', '  ', null, undefined, 'x'.repeat(256)]) {
      expect(
        await errorsFor(CreateRoadmapObjectiveDto, { ...valid, title }),
      ).not.toHaveLength(0);
    }
    expect(
      await errorsFor(CreateRoadmapObjectiveDto, {
        ...valid,
        description: null,
      }),
    ).not.toHaveLength(0);
    expect(
      await errorsFor(CreateRoadmapObjectiveDto, {
        ...valid,
        labelId: 'not-a-uuid',
      }),
    ).not.toHaveLength(0);
    expect(
      await errorsFor(CreateRoadmapObjectiveDto, {
        ...valid,
        order: -1,
      }),
    ).not.toHaveLength(0);

    expect(
      await errorsFor(UpdateRoadmapObjectiveDto, { labelId: null }),
    ).toHaveLength(0);
    expect(
      await errorsFor(UpdateRoadmapObjectiveDto, { completed: true }),
    ).toHaveLength(0);
    expect(
      await errorsFor(UpdateRoadmapObjectiveDto, { completed: false }),
    ).toHaveLength(0);
    for (const completed of [null, 'true', 1]) {
      expect(
        await errorsFor(UpdateRoadmapObjectiveDto, { completed }),
      ).not.toHaveLength(0);
    }
    expect(
      await errorsFor(UpdateRoadmapObjectiveDto, { labelId }),
    ).toHaveLength(0);
    expect(
      await errorsFor(UpdateRoadmapObjectiveDto, { labelId: 'bad' }),
    ).not.toHaveLength(0);
    expect(
      await errorsFor(UpdateRoadmapObjectiveDto, { order: null }),
    ).not.toHaveLength(0);
    expect(
      await errorsFor(UpdateRoadmapObjectiveDto, { title: null }),
    ).not.toHaveLength(0);
    expect(
      await errorsFor(UpdateRoadmapObjectiveDto, { description: null }),
    ).not.toHaveLength(0);
  });

  it('validates move and reorder payloads', async () => {
    expect(
      await errorsFor(MoveRoadmapObjectiveDto, { versionId, order: 2 }),
    ).toHaveLength(0);
    expect(
      await errorsFor(MoveRoadmapObjectiveDto, { versionId: 'bad' }),
    ).not.toHaveLength(0);
    expect(
      await errorsFor(MoveRoadmapObjectiveDto, { versionId, order: -1 }),
    ).not.toHaveLength(0);

    expect(
      await errorsFor(ReorderRoadmapObjectivesDto, {
        objectiveIds: [objectiveId, versionId],
      }),
    ).toHaveLength(0);
    expect(
      await errorsFor(ReorderRoadmapObjectivesDto, { objectiveIds: [] }),
    ).toHaveLength(0);
    expect(
      await errorsFor(ReorderRoadmapObjectivesDto, {
        objectiveIds: [objectiveId, objectiveId],
      }),
    ).not.toHaveLength(0);
    expect(
      await errorsFor(ReorderRoadmapObjectivesDto, {
        objectiveIds: ['bad'],
      }),
    ).not.toHaveLength(0);
    expect(
      await errorsFor(ReorderRoadmapObjectivesDto, {
        objectiveIds: objectiveId,
      }),
    ).not.toHaveLength(0);
  });

  it('trims label names and colors and enforces required non-empty fields', async () => {
    const parsed = plainToInstance(CreateRoadmapLabelDto, {
      name: '  Platform  ',
      color: '  #f4a7bb  ',
    });
    expect(await validate(parsed)).toHaveLength(0);
    expect(parsed).toMatchObject({
      name: 'Platform',
      color: '#f4a7bb',
    });

    for (const name of ['', '  ', null, undefined, 'x'.repeat(101)]) {
      expect(
        await errorsFor(CreateRoadmapLabelDto, {
          name,
          color: '#fff',
        }),
      ).not.toHaveLength(0);
    }
    for (const color of ['', '  ', null, undefined, 'x'.repeat(51)]) {
      expect(
        await errorsFor(CreateRoadmapLabelDto, { name: 'Platform', color }),
      ).not.toHaveLength(0);
    }
    expect(
      await errorsFor(UpdateRoadmapLabelDto, { name: null }),
    ).not.toHaveLength(0);
    expect(
      await errorsFor(UpdateRoadmapLabelDto, { color: '  ' }),
    ).not.toHaveLength(0);
  });

  it('rejects unknown properties through the HTTP validation pipe', async () => {
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    await expect(
      pipe.transform(
        { year: 2026, extra: true },
        { type: 'body', metatype: CreateRoadmapYearDto, data: '' },
      ),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      pipe.transform(
        { title: 'Objective', description: 'Description', versionId },
        { type: 'body', metatype: UpdateRoadmapObjectiveDto, data: '' },
      ),
    ).rejects.toMatchObject({ status: 400 });
  });
});
