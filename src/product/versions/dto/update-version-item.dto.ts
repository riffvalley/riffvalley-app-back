// versions/dto/update-version-item.dto.ts
import { OmitType, PartialType } from '@nestjs/mapped-types';
import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { CreateVersionItemDto } from './create-version-item.dto';
import { Priority } from '../entities/version-item.entity';

export class UpdateVersionItemDto extends PartialType(
  OmitType(CreateVersionItemDto, ['priority'] as const),
) {
  @IsOptional()
  @IsEnum(Priority)
  priority?: Priority;

  @IsOptional()
  @IsUUID()
  version?: string;
}
