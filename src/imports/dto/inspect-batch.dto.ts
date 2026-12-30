import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export const MAX_INSPECT_BATCH_ITEMS = 100;
export const MAX_INSPECT_BATCH_ARTIST_NAME_LENGTH = 100;
export const MAX_INSPECT_BATCH_LOCALITY_NAME_LENGTH = 150;
export const MAX_INSPECT_BATCH_VENUE_NAME_LENGTH = 180;
export const MAX_INSPECT_BATCH_TOUR_NAME_LENGTH = 180;

export class InspectBatchLocalityDto {
  @IsString()
  @Matches(/\S/u)
  @MaxLength(MAX_INSPECT_BATCH_LOCALITY_NAME_LENGTH)
  name!: string;

  @IsUUID()
  countryId!: string;

  @IsOptional()
  @IsUUID()
  administrativeRegionId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_INSPECT_BATCH_LOCALITY_NAME_LENGTH)
  province?: string;
}

export class InspectBatchArtistDto {
  @IsString()
  @Matches(/\S/u)
  @MaxLength(MAX_INSPECT_BATCH_ARTIST_NAME_LENGTH)
  name!: string;
}

export class InspectBatchVenueDto {
  @IsString()
  @Matches(/\S/u)
  @MaxLength(MAX_INSPECT_BATCH_VENUE_NAME_LENGTH)
  name!: string;

  @IsInt()
  @Min(0)
  localityIndex!: number;
}

export class InspectBatchTourDto {
  @IsString()
  @Matches(/\S/u)
  @MaxLength(MAX_INSPECT_BATCH_TOUR_NAME_LENGTH)
  name!: string;
}

export class InspectBatchDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_INSPECT_BATCH_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => InspectBatchLocalityDto)
  localities?: InspectBatchLocalityDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_INSPECT_BATCH_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => InspectBatchArtistDto)
  artists?: InspectBatchArtistDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_INSPECT_BATCH_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => InspectBatchVenueDto)
  venues?: InspectBatchVenueDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_INSPECT_BATCH_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => InspectBatchTourDto)
  tours?: InspectBatchTourDto[];
}
