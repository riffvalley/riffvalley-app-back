import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RetryImportRowsDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('4', { each: true })
  clientRowIds?: string[];
}

export class DiscardImportRowDto {
  @Matches(/^[a-f0-9]{64}$/u)
  expectedContentHash!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class ResolveImportRowDto {
  @Matches(/^[a-f0-9]{64}$/u)
  expectedContentHash!: string;

  @IsUUID()
  eventId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  authorizationNote!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}
