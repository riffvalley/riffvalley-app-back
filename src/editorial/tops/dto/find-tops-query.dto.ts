import { IsIn, IsOptional, Matches } from 'class-validator';

export class FindTopsQueryDto {
  /** Editorial edition year (not the calendar year of the publication date). */
  @IsOptional()
  @Matches(/^\d{4}$/)
  year?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  isPublished?: string;

  @IsOptional()
  @Matches(/\S/)
  q?: string;
}
