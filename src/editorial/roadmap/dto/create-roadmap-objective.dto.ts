import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { ROADMAP_MAX_ORDER } from '../helpers/roadmap-order';

const trimText = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CreateRoadmapObjectiveDto {
  @Transform(trimText)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean()
  completed?: boolean;

  @IsString()
  description: string;

  @IsOptional()
  @IsUUID()
  labelId?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(ROADMAP_MAX_ORDER)
  order?: number;
}
