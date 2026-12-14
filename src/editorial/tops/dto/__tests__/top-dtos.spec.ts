import { ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateTopDto } from '../create-top.dto';
import { FindTopsQueryDto } from '../find-tops-query.dto';
import { FindPublicTopsQueryDto } from '../find-public-tops-query.dto';
import { UpdateTopDto } from '../update-top.dto';
import { currentMadridYear } from '../edition-year.validator';

const discId = '00000000-0000-4000-8000-000000000001';
const validCreate = {
  title: '  Top de prueba  ',
  discId,
  editionYear: 2025,
  date: '2026-02-28',
};

async function errorsFor<T extends object>(
  dto: new () => T,
  value: object,
): Promise<string[]> {
  const instance = plainToInstance(dto, value);
  const errors = await validate(instance);
  return errors.flatMap((error) => Object.keys(error.constraints ?? {}));
}

describe('Top DTO validation', () => {
  it('trims title and accepts a strict valid calendar date without timezone conversion', async () => {
    const instance = plainToInstance(CreateTopDto, validCreate);
    expect(await validate(instance)).toHaveLength(0);
    expect(instance.title).toBe('Top de prueba');
    expect(instance.date).toBe('2026-02-28');
    expect(instance.editionYear).toBe(2025);
  });

  it('requires an integer edition year from 2020 through the current Madrid year', async () => {
    expect(await errorsFor(CreateTopDto, validCreate)).toHaveLength(0);
    const futureYear = currentMadridYear() + 1;
    for (const editionYear of [
      2019,
      futureYear,
      2026.5,
      '2026',
      null,
      undefined,
    ]) {
      expect(
        await errorsFor(CreateTopDto, { ...validCreate, editionYear }),
      ).toContain('isEditionYear');
    }
    expect(await errorsFor(UpdateTopDto, { editionYear: 2025 })).toHaveLength(
      0,
    );
    expect(await errorsFor(UpdateTopDto, { editionYear: 2019 })).toContain(
      'isEditionYear',
    );
  });

  it.each(['', '   '])('rejects empty titles (%j)', async (title) => {
    const errors = await errorsFor(CreateTopDto, { ...validCreate, title });
    expect(errors).toContain('isNotEmpty');
  });

  it.each(['not-a-uuid', null])(
    'rejects invalid required disc ids (%j)',
    async (value) => {
      const errors = await errorsFor(CreateTopDto, {
        ...validCreate,
        discId: value,
      });
      expect(errors).toContain('isUuid');
    },
  );

  it.each(['2026-2-01', '2026-02-30', '2026-13-01', '2026-02-28T00:00:00Z'])(
    'rejects invalid calendar date %s',
    async (date) => {
      const errors = await errorsFor(CreateTopDto, { ...validCreate, date });
      expect(errors).toContain('isCalendarDate');
    },
  );

  it('normalizes empty optional links to null and accepts omitted links', async () => {
    const instance = plainToInstance(CreateTopDto, {
      ...validCreate,
      articleUrl: '  ',
    });
    expect(await validate(instance)).toHaveLength(0);
    expect(instance.articleUrl).toBeNull();
    expect(await errorsFor(CreateTopDto, validCreate)).toHaveLength(0);
  });

  it.each([
    ['articleUrl', 'https://example.com/story'],
    ['articleUrl', 'https://riffvalley.es.attacker.test/story'],
    ['articleUrl', 'javascript://riffvalley.es/story'],
    ['instagramUrl', 'https://instagram.com.attacker.test/user'],
    ['instagramUrl', 'ftp://instagram.com/user'],
  ])('rejects disallowed link %s=%s', async (field, url) => {
    const errors = await errorsFor(CreateTopDto, {
      ...validCreate,
      [field]: url,
    });
    expect(errors).toContain(
      `is${field === 'articleUrl' ? 'article' : 'instagram'}TopUrl`,
    );
  });

  it('accepts absolute links on the allowed hosts and enforces 500 characters', async () => {
    expect(
      await errorsFor(CreateTopDto, {
        ...validCreate,
        articleUrl: 'https://www.riffvalley.es/entrevistas/top',
        instagramUrl: 'https://www.instagram.com/reel/example',
      }),
    ).toHaveLength(0);
    expect(
      await errorsFor(CreateTopDto, {
        ...validCreate,
        articleUrl: `https://riffvalley.es/${'a'.repeat(500)}`,
      }),
    ).toContain('maxLength');
  });

  it('allows clearing optional links but rejects null required fields and non-boolean publication state', async () => {
    expect(
      await errorsFor(UpdateTopDto, {
        articleUrl: null,
        instagramUrl: null,
      }),
    ).toHaveLength(0);
    expect(await errorsFor(UpdateTopDto, { title: null })).toContain(
      'isString',
    );
    expect(await errorsFor(UpdateTopDto, { date: null })).toContain(
      'isCalendarDate',
    );
    expect(await errorsFor(UpdateTopDto, { discId: null })).toContain('isUuid');
    expect(await errorsFor(UpdateTopDto, { isPublished: 'false' })).toContain(
      'isBoolean',
    );
  });

  it('rejects unknown and protected properties in the HTTP validation pipe', async () => {
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    await expect(
      pipe.transform(
        { ...validCreate, coverKey: 'secret', id: discId },
        { type: 'body', metatype: CreateTopDto, data: '' },
      ),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      pipe.transform(
        { coverKey: null },
        { type: 'body', metatype: UpdateTopDto, data: '' },
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('validates year, publication filter, and nonblank title search query', async () => {
    expect(
      await errorsFor(FindTopsQueryDto, {
        year: '2026',
        isPublished: 'false',
        q: 'top',
      }),
    ).toHaveLength(0);
    expect(await errorsFor(FindTopsQueryDto, { year: '26.5' })).toContain(
      'matches',
    );
    expect(await errorsFor(FindTopsQueryDto, { isPublished: 'yes' })).toContain(
      'isIn',
    );
    expect(await errorsFor(FindTopsQueryDto, { q: '   ' })).toContain(
      'matches',
    );
  });

  it('transforms and validates four-digit public edition years from 2020 through the current Madrid year', async () => {
    const valid = plainToInstance(FindPublicTopsQueryDto, { year: '2026' });
    expect(await validate(valid)).toHaveLength(0);
    expect(valid.year).toBe(2026);

    for (const year of [
      undefined,
      '',
      '202',
      '2026.5',
      '-026',
      '2026-01-01',
      'abcd',
      '2019',
      String(currentMadridYear() + 1),
      ['2026'],
    ]) {
      expect(
        await errorsFor(FindPublicTopsQueryDto, { year }),
      ).not.toHaveLength(0);
    }
  });
});
