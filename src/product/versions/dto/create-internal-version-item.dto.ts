import { IsEnum, IsOptional, IsString, Length } from 'class-validator';
import { InternalArea } from '../../audience/internal-area';
import { ChangeType, Priority } from '../entities/version-item.entity';

/** Internal VersionItem creation contract; audience is server-selected. */
export class CreateInternalVersionItemDto {
  @IsEnum(ChangeType)
  type: ChangeType;

  @IsString()
  description: string;

  @IsOptional()
  @IsString()
  @Length(1, 100)
  scope?: string;

  @IsOptional()
  @IsEnum(Priority)
  priority?: Priority;

  @IsOptional()
  @IsEnum(InternalArea)
  internalArea?: InternalArea;
}
