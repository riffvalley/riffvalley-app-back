import { IsIn, IsOptional, Matches } from 'class-validator';

export class FindTopsQueryDto {
  @IsOptional()
  @Matches(/^\d{1,4}$/)
  year?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  isPublished?: string;

  @IsOptional()
  @Matches(/\S/)
  q?: string;
}
