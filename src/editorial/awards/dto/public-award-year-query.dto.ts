import { Transform } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

export class PublicAwardYearQueryDto {
  @Transform(({ value }) =>
    typeof value === 'string' && /^\d+$/.test(value)
      ? Number(value)
      : Number.NaN,
  )
  @IsInt()
  @Min(1)
  @Max(9999)
  year: number;
}
