import { Type } from 'class-transformer';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  Max,
  Min,
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';
import {
  getPublicProfileCurrentYear,
  PUBLIC_PROFILE_FIRST_RANKING_YEAR,
} from './public-profile-period.constants';

export const PUBLIC_PROFILE_ALBUM_DEFAULT_LIMIT = 5;
export const PUBLIC_PROFILE_GENRE_DEFAULT_LIMIT = 6;
export const PUBLIC_PROFILE_BLOCK_MAX_LIMIT = 12;

export type PublicProfilePeriod = number | 'all';

function IsPublicProfilePeriod(options?: ValidationOptions): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: 'isPublicProfilePeriod',
      target: target.constructor,
      propertyName: propertyKey.toString(),
      options,
      validator: {
        validate(value: unknown): boolean {
          return (
            value === 'all' ||
            (typeof value === 'number' &&
              Number.isInteger(value) &&
              value >= PUBLIC_PROFILE_FIRST_RANKING_YEAR &&
              value <= getPublicProfileCurrentYear())
          );
        },
        defaultMessage(arguments_: ValidationArguments): string {
          return `${arguments_.property} must be 'all' or a year from ${PUBLIC_PROFILE_FIRST_RANKING_YEAR} through the current year`;
        },
      },
    });
  };
}

export class PublicProfileQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PUBLIC_PROFILE_BLOCK_MAX_LIMIT)
  albumLimit = PUBLIC_PROFILE_ALBUM_DEFAULT_LIMIT;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PUBLIC_PROFILE_BLOCK_MAX_LIMIT)
  genreLimit = PUBLIC_PROFILE_GENRE_DEFAULT_LIMIT;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'all' ? 'all' : Number(value),
  )
  @IsPublicProfilePeriod()
  period: PublicProfilePeriod = getPublicProfileCurrentYear();
}
