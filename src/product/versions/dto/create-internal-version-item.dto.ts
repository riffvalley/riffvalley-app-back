import {
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
} from 'class-validator';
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
  @IsIn([Priority.HIGH, Priority.MEDIUM, Priority.LOW])
  priority?: Priority;

  @IsOptional()
  @IsEnum(InternalArea)
  internalArea?: InternalArea | null;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  branch?: string | null;

  @IsOptional()
  @IsUUID()
  backUserId?: string | null;

  @IsOptional()
  @IsUUID()
  frontUserId?: string | null;

  @IsOptional()
  @IsUUID()
  versionId?: string | null;
}
