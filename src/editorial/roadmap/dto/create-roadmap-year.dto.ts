import { Type } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

export const ROADMAP_MIN_YEAR = 1;
export const ROADMAP_MAX_YEAR = 9999;

export class CreateRoadmapYearDto {
  @Type(() => Number)
  @IsInt()
  @Min(ROADMAP_MIN_YEAR)
  @Max(ROADMAP_MAX_YEAR)
  year: number;
}
