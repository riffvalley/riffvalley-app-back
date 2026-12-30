import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export const MAX_MATERIALIZE_BATCH_ITEMS = 100;
export const MAX_MATERIALIZE_BATCH_LOCALITY_NAME_LENGTH = 150;
export const MAX_MATERIALIZE_BATCH_VENUE_NAME_LENGTH = 180;
export const MAX_MATERIALIZE_BATCH_ARTIST_NAME_LENGTH = 100;
export const MAX_MATERIALIZE_BATCH_TOUR_NAME_LENGTH = 180;

export class MaterializeBatchLocalityDto {
  @IsUUID()
  key!: string;

  @IsString()
  @Matches(/\S/u)
  @MaxLength(MAX_MATERIALIZE_BATCH_LOCALITY_NAME_LENGTH)
  name!: string;

  @IsUUID()
  countryId!: string;

  @IsOptional()
  @IsUUID()
  administrativeRegionId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_MATERIALIZE_BATCH_LOCALITY_NAME_LENGTH)
  province?: string;
}

export class MaterializeBatchVenueDto {
  @IsUUID()
  key!: string;

  @IsString()
  @Matches(/\S/u)
  @MaxLength(MAX_MATERIALIZE_BATCH_VENUE_NAME_LENGTH)
  name!: string;

  @IsOptional()
  @IsUUID()
  localityId?: string;

  @IsOptional()
  @IsUUID()
  localityKey?: string;
}

export class MaterializeBatchArtistDto {
  @IsUUID()
  key!: string;

  @IsString()
  @Matches(/\S/u)
  @MaxLength(MAX_MATERIALIZE_BATCH_ARTIST_NAME_LENGTH)
  name!: string;
}

export class MaterializeBatchTourDto {
  @IsUUID()
  key!: string;

  @IsString()
  @Matches(/\S/u)
  @MaxLength(MAX_MATERIALIZE_BATCH_TOUR_NAME_LENGTH)
  name!: string;

  @IsOptional()
  @IsUUID()
  confirmedTourId?: string;
}

export class MaterializeBatchDto {
  @IsUUID()
  batchId!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_MATERIALIZE_BATCH_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => MaterializeBatchLocalityDto)
  localities?: MaterializeBatchLocalityDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_MATERIALIZE_BATCH_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => MaterializeBatchVenueDto)
  venues?: MaterializeBatchVenueDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_MATERIALIZE_BATCH_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => MaterializeBatchArtistDto)
  artists?: MaterializeBatchArtistDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_MATERIALIZE_BATCH_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => MaterializeBatchTourDto)
  tours?: MaterializeBatchTourDto[];
}
