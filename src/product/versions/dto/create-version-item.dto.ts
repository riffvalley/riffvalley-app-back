import {
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
} from 'class-validator';
import {
  ChangeType,
  DevState,
  Priority,
} from '../entities/version-item.entity';

export class CreateVersionItemDto {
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
  priority?: Priority = Priority.MEDIUM;

  @IsOptional()
  @IsEnum(DevState)
  state?: DevState;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  branch?: string | null;

  @IsOptional()
  @IsUUID()
  backUserId?: string;

  @IsOptional()
  @IsUUID()
  frontUserId?: string;
}
