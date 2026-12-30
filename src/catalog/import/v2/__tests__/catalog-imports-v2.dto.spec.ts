import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateCatalogImportDto } from '../dto/create-import.dto';
import {
  AddCatalogImportRowsDto,
  ImportConcertRowDto,
} from '../dto/import-rows.dto';
import { ListCatalogImportRowsDto } from '../dto/list-rows.dto';

function validRow(overrides: Record<string, unknown> = {}) {
  return {
    clientRowId: '11111111-1111-4111-8111-111111111111',
    type: 'concert',
    lineup: [{ name: 'Band' }],
    startDate: '2026-06-01',
    city: 'Bilbao',
    ...overrides,
  };
}

describe('CreateCatalogImportDto', () => {
  it('accepts documented sources and rejects unknown ones', async () => {
    for (const source of ['manual', 'excel', 'api']) {
      const dto = plainToInstance(CreateCatalogImportDto, { source });
      expect(await validate(dto)).toHaveLength(0);
    }
    const dto = plainToInstance(CreateCatalogImportDto, { source: 'scrape' });
    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]?.property).toBe('source');
  });
});

describe('AddCatalogImportRowsDto', () => {
  it('accepts a valid concert block', async () => {
    const dto = plainToInstance(AddCatalogImportRowsDto, {
      rows: [validRow()],
    });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('rejects empty blocks and blocks over the per-request cap', async () => {
    const empty = plainToInstance(AddCatalogImportRowsDto, { rows: [] });
    expect(await validate(empty)).not.toHaveLength(0);

    const oversized = plainToInstance(AddCatalogImportRowsDto, {
      rows: Array.from({ length: 201 }, (_, index) =>
        validRow({
          clientRowId: `22222222-2222-4222-8222-${String(index).padStart(12, '0')}`,
        }),
      ),
    });
    const errors = await validate(oversized);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]?.property).toBe('rows');
  });

  it('rejects malformed rows without accepting partial payloads', async () => {
    const dto = plainToInstance(AddCatalogImportRowsDto, {
      rows: [
        validRow({
          clientRowId: 'not-a-uuid',
          startDate: '06/01/2026',
          lineup: [{ name: '  ' }],
        }),
      ],
    });
    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('validates provenance when present', async () => {
    const dto = plainToInstance(AddCatalogImportRowsDto, {
      rows: [validRow({ provenance: { url: 'not-a-url' } })],
    });
    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
  });
});

describe('ImportConcertRowDto', () => {
  it('accepts festival rows with names and no lineup', async () => {
    const dto = plainToInstance(ImportConcertRowDto, {
      clientRowId: '11111111-1111-4111-8111-111111111111',
      type: 'festival',
      name: 'BBK Live',
      startDate: '2026-07-09',
      endDate: '2026-07-11',
      city: 'Bilbao',
    });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('accepts an optional textual region and rejects oversized ones', async () => {
    const withRegion = plainToInstance(ImportConcertRowDto, {
      clientRowId: '11111111-1111-4111-8111-111111111111',
      type: 'concert',
      lineup: [{ name: 'Band' }],
      startDate: '2026-06-01',
      city: 'Bilbao',
      region: 'Pais Vasco',
    });
    expect(await validate(withRegion)).toHaveLength(0);

    const withoutRegion = plainToInstance(ImportConcertRowDto, {
      clientRowId: '11111111-1111-4111-8111-111111111111',
      type: 'concert',
      lineup: [{ name: 'Band' }],
      startDate: '2026-06-01',
      city: 'Bilbao',
    });
    expect(await validate(withoutRegion)).toHaveLength(0);

    const oversized = plainToInstance(ImportConcertRowDto, {
      clientRowId: '11111111-1111-4111-8111-111111111111',
      type: 'concert',
      lineup: [{ name: 'Band' }],
      startDate: '2026-06-01',
      city: 'Bilbao',
      region: 'x'.repeat(151),
    });
    const errors = await validate(oversized);
    expect(errors.length).toBeGreaterThan(0);
  });
});

describe('ListCatalogImportRowsDto', () => {
  it('bounds pagination for large imports', async () => {
    const dto = plainToInstance(ListCatalogImportRowsDto, {
      status: 'invalid',
      limit: 200,
      offset: 1000,
    });
    expect(await validate(dto)).toHaveLength(0);

    const bad = plainToInstance(ListCatalogImportRowsDto, {
      status: 'archived',
      limit: 500,
    });
    const errors = await validate(bad);
    expect(errors.map((error) => error.property).sort()).toEqual([
      'limit',
      'status',
    ]);
  });
});
