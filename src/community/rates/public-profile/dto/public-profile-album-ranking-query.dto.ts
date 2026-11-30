import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  Max,
  Min,
  registerDecorator,
  ValidationOptions,
} from 'class-validator';
import {
  PUBLIC_PROFILE_ALBUM_DEFAULT_LIMIT,
  PUBLIC_PROFILE_BLOCK_MAX_LIMIT,
} from './public-profile-query.dto';
import {
  getPublicProfileCurrentYear,
  PUBLIC_PROFILE_FIRST_RANKING_YEAR,
} from './public-profile-period.constants';

export { getPublicProfileCurrentYear, PUBLIC_PROFILE_FIRST_RANKING_YEAR };

function IsSupportedRankingYear(
  options?: ValidationOptions,
): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: 'isSupportedPublicProfileRankingYear',
      target: target.constructor,
      propertyName: propertyKey.toString(),
      options,
      validator: {
        validate(value: unknown): boolean {
          return (
            typeof value === 'number' &&
            Number.isInteger(value) &&
            value >= PUBLIC_PROFILE_FIRST_RANKING_YEAR &&
            value <= getPublicProfileCurrentYear()
          );
        },
      },
    });
  };
}

export class PublicProfileAlbumRankingQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(PUBLIC_PROFILE_FIRST_RANKING_YEAR)
  @IsSupportedRankingYear({
    message: 'year must be from 2025 through the current year',
  })
  year = getPublicProfileCurrentYear();

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PUBLIC_PROFILE_BLOCK_MAX_LIMIT)
  limit = PUBLIC_PROFILE_ALBUM_DEFAULT_LIMIT;
}
