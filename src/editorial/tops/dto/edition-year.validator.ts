import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';

export function currentMadridYear(): number {
  const year = new Intl.DateTimeFormat('en', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
  }).format(new Date());
  return Number(year);
}

export function IsEditionYear(
  validationOptions?: ValidationOptions,
): PropertyDecorator {
  return (object: object, propertyName: string | symbol): void => {
    registerDecorator({
      name: 'isEditionYear',
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return (
            typeof value === 'number' &&
            Number.isInteger(value) &&
            value >= 2020 &&
            value <= currentMadridYear()
          );
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} must be an integer between 2020 and the current year in Europe/Madrid`;
        },
      },
    });
  };
}
