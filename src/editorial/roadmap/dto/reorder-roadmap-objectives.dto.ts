import { ArrayUnique, IsArray, IsUUID } from 'class-validator';

export class ReorderRoadmapObjectivesDto {
  @IsArray()
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  objectiveIds: string[];
}
