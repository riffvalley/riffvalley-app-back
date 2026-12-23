import { Transform } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

export class PublicAwardYearQueryDto {
  @Transform(({ obj, key }) => {
    const rawValue: unknown = obj[key];
    return typeof rawValue === 'string' && /^\d+$/.test(rawValue)
      ? Number(rawValue)
      : Number.NaN;
  })
  @IsInt()
  @Min(1)
  @Max(9999)
  year: number;
}
