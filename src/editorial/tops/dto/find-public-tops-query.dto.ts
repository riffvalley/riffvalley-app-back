import { Transform } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

export class FindPublicTopsQueryDto {
  @Transform(({ value }: { value: unknown }): unknown => {
    if (typeof value !== 'string' || !/^\d{4}$/.test(value)) return value;
    return Number(value);
  })
  @IsInt()
  @Min(1)
  @Max(9999)
  year: number;
}
