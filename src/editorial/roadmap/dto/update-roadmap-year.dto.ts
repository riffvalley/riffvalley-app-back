import { Type } from 'class-transformer';
import { IsInt, Max, Min, ValidateIf } from 'class-validator';
import { ROADMAP_MAX_YEAR, ROADMAP_MIN_YEAR } from './create-roadmap-year.dto';

export class UpdateRoadmapYearDto {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(ROADMAP_MIN_YEAR)
  @Max(ROADMAP_MAX_YEAR)
  year?: number;
}
