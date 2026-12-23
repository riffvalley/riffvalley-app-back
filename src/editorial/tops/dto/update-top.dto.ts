import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { IsCalendarDate } from './is-calendar-date';
import { IsEditionYear } from './edition-year.validator';
import { IsArticleTopUrl, IsInstagramTopUrl } from './top-url.validators';

const trimText = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

const normalizeOptionalUrl = ({ value }: { value: unknown }): unknown => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
};

export class UpdateTopDto {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Transform(trimText)
  @IsString()
  @IsNotEmpty()
  title?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsUUID()
  discId?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsEditionYear()
  editionYear?: number;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsCalendarDate()
  date?: string;

  @ValidateIf(
    (_object, value: unknown) => value !== undefined && value !== null,
  )
  @Transform(normalizeOptionalUrl)
  @IsString()
  @MaxLength(500)
  @IsArticleTopUrl()
  articleUrl?: string | null;

  @ValidateIf(
    (_object, value: unknown) => value !== undefined && value !== null,
  )
  @Transform(normalizeOptionalUrl)
  @IsString()
  @MaxLength(500)
  @IsInstagramTopUrl()
  instagramUrl?: string | null;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean()
  isPublished?: boolean;
}
