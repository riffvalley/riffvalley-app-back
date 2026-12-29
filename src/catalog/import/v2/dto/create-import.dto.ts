import {
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { CATALOG_IMPORT_SOURCE_VALUES } from './catalog-import.constants';

export class CreateCatalogImportDto {
  @IsIn([...CATALOG_IMPORT_SOURCE_VALUES])
  source!: (typeof CATALOG_IMPORT_SOURCE_VALUES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(240)
  title?: string | null;

  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
