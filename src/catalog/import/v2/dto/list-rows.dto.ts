import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const ROW_STATUSES = [
  'pending',
  'processing',
  'created',
  'unchanged',
  'updated',
  'conflict',
  'invalid',
  'failed',
  'discarded',
] as const;

export class ListCatalogImportRowsDto {
  @IsOptional()
  @IsIn([...ROW_STATUSES])
  status?: (typeof ROW_STATUSES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(60)
  reasonCode?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}
