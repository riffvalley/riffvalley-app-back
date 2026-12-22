import { PickType } from '@nestjs/mapped-types';
import {
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';
import { CreateUserDto } from './create-user.dto';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_POLICY_MESSAGE,
  PASSWORD_POLICY_PATTERN,
} from '../passwords/password-policy';

const TURNSTILE_TOKEN_MAX_LENGTH = 2048;

function PasswordsMatch(
  passwordProperty: string,
  options?: ValidationOptions,
): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) => {
    registerDecorator({
      name: 'passwordsMatch',
      target: target.constructor,
      propertyName: propertyKey.toString(),
      options,
      validator: {
        validate(value: unknown, args: ValidationArguments): boolean {
          const expected: unknown = Reflect.get(args.object, passwordProperty);
          return typeof value === 'string' && value === expected;
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} must match ${passwordProperty}`;
        },
      },
    });
  };
}

export class PublicRegisterDto extends PickType(CreateUserDto, [
  'email',
  'password',
  'username',
] as const) {
  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxLength(PASSWORD_MAX_LENGTH)
  @Matches(PASSWORD_POLICY_PATTERN, { message: PASSWORD_POLICY_MESSAGE })
  @PasswordsMatch('password', { message: 'Passwords do not match' })
  confirmPassword: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(TURNSTILE_TOKEN_MAX_LENGTH)
  turnstileToken: string;
}
