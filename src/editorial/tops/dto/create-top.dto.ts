import { Transform } from 'class-transformer';
import {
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

export class CreateTopDto {
  @Transform(trimText)
  @IsString()
  @IsNotEmpty()
  title: string;

  @IsUUID()
  discId: string;

  @IsEditionYear()
  editionYear: number;

  @IsCalendarDate()
  date: string;

  @Transform(normalizeOptionalUrl)
  @ValidateIf(
    (_object, value: unknown) => value !== undefined && value !== null,
  )
  @IsString()
  @MaxLength(500)
  @IsArticleTopUrl()
  articleUrl?: string | null;

  @Transform(normalizeOptionalUrl)
  @ValidateIf(
    (_object, value: unknown) => value !== undefined && value !== null,
  )
  @IsString()
  @MaxLength(500)
  @IsInstagramTopUrl()
  instagramUrl?: string | null;
}
