import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';

export function IsRoadmapCalendarDate(options?: ValidationOptions) {
  return (object: object, propertyName: string): void => {
    registerDecorator({
      name: 'isRoadmapCalendarDate',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate(value: unknown): boolean {
          if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
            return false;
          }

          const [yearText, monthText, dayText] = value.split('-');
          const year = Number(yearText);
          const month = Number(monthText);
          const day = Number(dayText);
          const date = new Date(0);
          date.setUTCHours(0, 0, 0, 0);
          date.setUTCFullYear(year, month - 1, day);

          return (
            year >= 1 &&
            date.getUTCFullYear() === year &&
            date.getUTCMonth() === month - 1 &&
            date.getUTCDate() === day
          );
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} must be a valid calendar date in YYYY-MM-DD format`;
        },
      },
    });
  };
}
