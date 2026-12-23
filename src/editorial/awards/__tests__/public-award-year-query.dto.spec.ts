import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { PublicAwardYearQueryDto } from '../dto/public-award-year-query.dto';

describe('PublicAwardYearQueryDto', () => {
  it('accepts a calendar year with the global implicit conversion setting', () => {
    const query = plainToInstance(
      PublicAwardYearQueryDto,
      { year: '2026' },
      { enableImplicitConversion: true },
    );

    expect(query.year).toBe(2026);
    expect(validateSync(query)).toHaveLength(0);
  });

  it('rejects non-decimal year query strings after implicit conversion', () => {
    const query = plainToInstance(
      PublicAwardYearQueryDto,
      { year: '2e3' },
      { enableImplicitConversion: true },
    );

    expect(validateSync(query)).not.toHaveLength(0);
  });
});
