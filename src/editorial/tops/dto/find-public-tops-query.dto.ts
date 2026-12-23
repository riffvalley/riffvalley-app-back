import { Transform } from 'class-transformer';
import { IsEditionYear } from './edition-year.validator';

export class FindPublicTopsQueryDto {
  /** Required editorial edition year in the 2020–current Madrid year range. */
  @Transform(({ value }: { value: unknown }): unknown => {
    if (typeof value !== 'string' || !/^\d{4}$/.test(value)) return value;
    return Number(value);
  })
  @IsEditionYear()
  year: number;
}
