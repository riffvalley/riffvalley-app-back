import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { ROADMAP_MAX_ORDER } from '../helpers/roadmap-order';

export class MoveRoadmapObjectiveDto {
  @IsUUID()
  versionId: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(ROADMAP_MAX_ORDER)
  order?: number;
}
