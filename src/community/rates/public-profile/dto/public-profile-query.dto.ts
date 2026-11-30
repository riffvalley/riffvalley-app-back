import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export const PUBLIC_PROFILE_ALBUM_DEFAULT_LIMIT = 5;
export const PUBLIC_PROFILE_GENRE_DEFAULT_LIMIT = 6;
export const PUBLIC_PROFILE_BLOCK_MAX_LIMIT = 12;

export class PublicProfileQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PUBLIC_PROFILE_BLOCK_MAX_LIMIT)
  allTimeLimit = PUBLIC_PROFILE_ALBUM_DEFAULT_LIMIT;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PUBLIC_PROFILE_BLOCK_MAX_LIMIT)
  genreLimit = PUBLIC_PROFILE_GENRE_DEFAULT_LIMIT;
}
