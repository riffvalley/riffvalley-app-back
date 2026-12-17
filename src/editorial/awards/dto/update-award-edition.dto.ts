import { Type } from 'class-transformer';
import { IsBoolean, IsInt, Max, Min, ValidateIf } from 'class-validator';

export class UpdateAwardEditionDto {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(9999)
  year?: number;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean()
  isPublished?: boolean;
}
