import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ImportLineupArtistDto, ImportProvenanceDto } from './import-rows.dto';

export class EditCatalogImportRowDto {
  @IsOptional()
  @IsIn(['concert', 'festival', 'tour'])
  type?: 'concert' | 'festival' | 'tour';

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

  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/u)
  startDate?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/u)
  endDate?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/\S/u)
  @MaxLength(150)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  province?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  region?: string | null;

  @ValidateIf(
    (_object, value: unknown) => value !== undefined && value !== null,
  )
  @IsUUID()
  localityId?: string | null;

  @IsOptional()
  @IsUUID()
  administrativeRegionId?: string | null;

  @ValidateIf(
    (_object, value: unknown) => value !== undefined && value !== null,
  )
  @IsUUID()
  venueId?: string | null;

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
