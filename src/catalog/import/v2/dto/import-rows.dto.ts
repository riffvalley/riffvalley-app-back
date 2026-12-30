import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { CATALOG_IMPORT_MAX_ROWS_PER_REQUEST } from './catalog-import.constants';

export class ImportProvenanceDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  source?: string | null;

  @IsOptional()
  @IsUrl()
  @MaxLength(2000)
  url?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  externalId?: string | null;
}

export class ImportLineupArtistDto {
  @IsString()
  @Matches(/\S/u)
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @IsUUID()
  artistId?: string | null;
}

export class ImportConcertRowDto {
  @IsUUID()
  clientRowId!: string;

  @IsIn(['concert', 'festival', 'tour'])
  type!: 'concert' | 'festival' | 'tour';

  @IsOptional()
  @IsString()
  @MaxLength(240)
  name?: string | null;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ImportLineupArtistDto)
  lineup?: ImportLineupArtistDto[];

  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/u)
  startDate!: string;

  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/u)
  endDate?: string | null;

  @IsString()
  @Matches(/\S/u)
  @MaxLength(150)
  city!: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  province?: string | null;

  /**
   * Textual region as written by the operator (provenance evidence, not a
   * reference). It joins the content hash and disambiguates locality
   * matches; it never creates catalog entities. See
   * roadmap/events-import-v2.md.
   */
  @IsOptional()
  @IsString()
  @MaxLength(150)
  region?: string | null;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsUUID()
  localityId?: string;

  @IsOptional()
  @IsUUID()
  administrativeRegionId?: string | null;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsUUID()
  venueId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(180)
  venue?: string | null;

  @IsOptional()
  @IsUUID()
  tourId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  price?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  otherInfo?: string | null;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ImportProvenanceDto)
  provenance?: ImportProvenanceDto | null;
}

export class AddCatalogImportRowsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(CATALOG_IMPORT_MAX_ROWS_PER_REQUEST)
  @ValidateNested({ each: true })
  @Type(() => ImportConcertRowDto)
  rows!: ImportConcertRowDto[];
}
